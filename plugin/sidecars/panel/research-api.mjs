import {globalFolders} from './global-folders.mjs';
import {nativeWindowOperation} from './reader-window.mjs';
import {sendAgentContext,sendHostAction} from './agent-context.mjs';
import {locateCompiledPdf} from './source-pdf.mjs';
import {readConnections} from './connection-settings.mjs';
import {readReaderSettings,saveReaderSettings} from './reader-settings.mjs';
import { readTextDocument } from "./text-documents.mjs";
import { extractCleanPdfPages } from "./research/pdf/mineru_client.mjs";
import {
  assertNoUnsavedViews,
  documentActivity,
} from "./document-activity.mjs";
import { readFile, readdir, realpath, stat } from "node:fs/promises";
import {resolveLatexProject} from './latex-project.mjs';
import { join,extname } from "node:path";
import {supportsDocumentContext} from './research/document-context.mjs';
import { homedir } from "node:os";
import { contentDigest, updateDocument } from "./document-store.mjs";
import { documentSession } from "./pdf-documents.mjs";
import { localFilePath } from "./preview-files.mjs";
import { handleApiRoute as workbenchApi } from "./research/workspace/main.mjs";
import {
  handleAiApiRoute,
  createAiAgentRunner,
} from "./research/pdf/ai_chat.mjs";
import {
  addPdfComment,
  listPdfComments,
  modifyPdfComment,
  deletePdfComment,
  clearPdfComments,
} from "./research/pdf/pdf_annotations.mjs";
import {
  publishJumpEvent,
  readJumpEvent,
  inverseSearch,
  forwardSearch,
  loadSidecarBackup,
  saveSidecarBackup,
  findSynctexBinary,
} from "./research/pdf/synctex.mjs";
import {
  analyzeWordCount,
  computeTextStats,
} from "./research/pdf/wordcount.mjs";
import { PDFDocument } from "pdf-lib";

export const researchDataDir =
  process.env.AGCF_RESEARCH_DATA_DIR ||
  join(
    homedir(),
    ".gemini",
    "antigravity",
    "sidecar_data",
    "antigravity-core-fixes-panel",
  );
const aiOptions = { dataDir: join(researchDataDir, "pdf") };
aiOptions.runner = createAiAgentRunner(aiOptions);
const allowedAi = new Set([
  "config",
  "config/import-zotero",
  "models",
  "models/add",
  "test",
  "history",
  "mineru/status",
  "mineru/parse",
  "mineru/test",
  "session/new",
  "session/switch",
  "session/rename",
  "session/delete",
  "session/clear",
  "session/range",
  "session/export",
  "chat/start",
  "chat/regenerate",
  "chat/edit",
  "chat/poll",
  "chat/approve",
  "chat/cancel",
  "asset",
]);

export async function resolvePdf(data) {
  const path = await realpath(
    localFilePath(
      data.id ? documentSession(data.id).path : data.pdfPath || data.path,
    ),
  );
  if (!/\.pdf$/i.test(path) || (await stat(path)).size > 100 * 1024 * 1024)
    throw Error("请选择不超过 100 MiB 的 PDF。");
  return path;
}
const reviewHistory = new Map();
let historyBytes = 0;
export async function annotationOperation(action, data) {
  const path = await resolvePdf(data);
  if (action === "list") {
    const bytes = await readFile(path);
    const comments = await listPdfComments(
      path,
      data.page,
      data.type ? { type: data.type } : {},
    );
    const history = reviewHistory.get(path);
    return {
      ok: true,
      comments,
      revision: contentDigest(bytes),
      backup: loadSidecarBackup(path),
      canUndo: Boolean(history?.undo.length),
      canRedo: Boolean(history?.redo.length),
    };
  }
  await assertNoUnsavedViews(path, data.id);
  const revision =
    data.revision || (data.id ? documentSession(data.id).digest : null);
  if (!revision) throw Error("修改批注前请读取批注及文档版本。");
  let result;
  if (action === "undo" || action === "redo") {
    const history = reviewHistory.get(path),
      from = history?.[action === "undo" ? "undo" : "redo"];
    if (!from?.length) throw Error("没有可撤销或重做的审阅操作。");
    const entry = from[from.length - 1];
    if (
      revision !==
      (action === "undo" ? entry.afterRevision : entry.beforeRevision)
    )
      throw Error("PDF 已更新，请重新读取批注。");
    result = await updateDocument(path, revision, async () => ({
      bytes: action === "undo" ? entry.before : entry.after,
    }));
    from.pop();
    history[action === "undo" ? "redo" : "undo"].push(entry);
    saveSidecarBackup(path, await listPdfComments(path));
    return { ok: true, ...result };
  }
  const before = await readFile(path);
  if (action === "add")
    result = await addPdfComment(path, data.annotation || data, revision);
  else if (action === "modify")
    result = await modifyPdfComment(
      path,
      data.commentId,
      data.updates || {},
      revision,
    );
  else if (action === "delete")
    result = await deletePdfComment(path, data.commentId, revision);
  else if (action === "clear")
    result = await clearPdfComments(
      path,
      data.type ? { type: data.type } : {},
      revision,
    );
  else throw Error("未知批注操作。");
  const after = await readFile(path);
  if (
    contentDigest(after) === result.revision &&
    before.length + after.length <= 64 * 1024 * 1024
  ) {
    while (
      historyBytes + before.length + after.length > 64 * 1024 * 1024 &&
      reviewHistory.size
    ) {
      const oldest = reviewHistory.keys().next().value;
      const old = reviewHistory.get(oldest);
      for (const entry of [...old.undo, ...old.redo])
        historyBytes -= entry.before.length + entry.after.length;
      reviewHistory.delete(oldest);
    }
    const history = reviewHistory.get(path) || { undo: [], redo: [] };
    for (const entry of history.redo)
      historyBytes -= entry.before.length + entry.after.length;
    history.redo = [];
    history.undo.push({
      before,
      after,
      beforeRevision: contentDigest(before),
      afterRevision: result.revision,
    });
    historyBytes += before.length + after.length;
    reviewHistory.set(path, history);
  }
  saveSidecarBackup(path, await listPdfComments(path));
  return { ok: true, ...result };
}
export async function researchRpc(input = {}) {
  const {
    route,
    method = "GET",
    data = {},
    conversationId = "",
    workspaceKey = "",
  } = input;
  if (typeof route !== "string" || !route.startsWith("/api/"))
    throw Error("未知研究工具请求。");
  if(route.startsWith('/api/window/'))return {json:nativeWindowOperation(route.slice('/api/window/'.length),data,conversationId)};
  if(route==='/api/wf/global-roots')return {json:await globalFolders(data)};
  if(route==='/api/wf/defaults')return {json:method==='POST'?await saveReaderSettings(data):await readReaderSettings()};
  if(route==='/api/host/action'){if(method!=='POST')throw Error('宿主操作需要 POST 请求。');return {json:await sendHostAction(data,conversationId)};}
  if(route==='/api/agent/context')return {json:await sendAgentContext(data,conversationId)};
  if (route === "/api/review/activity") {
    const session = documentSession(data.id);
    await documentActivity(session.path, data.id, Boolean(data.dirty));
    return { json: { ok: true } };
  }
  if (route === "/api/zotero_recent") {
    const roots = [...new Set([readConnections().zoteroAttachments,
      process.env.ZOTERO_STORAGE_DIR,
      join(homedir(), "Zotero", "storage"),
    ].filter(Boolean))];
    const pdfs = [];
    async function scan(dir, depth) {
      try {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory() && depth < 1) await scan(path, depth + 1);
          else if (
            entry.isFile() &&
            /\.pdf$/i.test(entry.name) &&
            (!data.q ||
              entry.name.toLowerCase().includes(String(data.q).toLowerCase()))
          ) {
            const info = await stat(path);
            pdfs.push({
              path,
              name: entry.name,
              size: info.size,
              mtime: info.mtimeMs,
            });
          }
        }
      } catch {}
    }
    for (const root of roots) await scan(root, 0);
    pdfs.sort((a, b) => b.mtime - a.mtime);
    return {
      json: {
        available: pdfs.length > 0,
        pdfs: pdfs.slice(0, Math.min(200, Number(data.limit) || 50)),
      },
    };
  }
  if (route.startsWith("/api/ai/")) {
    if (!allowedAi.has(route.slice(8))) throw Error("未知 AI 操作。");
    if (data.pdfPath){
      const candidate=await realpath(localFilePath(data.pdfPath));
      if(extname(candidate).toLowerCase()==='.pdf')data.pdfPath=await resolvePdf({pdfPath:candidate});
      else if(supportsDocumentContext(candidate)&&(await stat(candidate)).size<=50*1024*1024)data.pdfPath=candidate;
      else throw Error('当前文件类型或大小不支持独立问答；可加入主对话草稿。');
    }
    // Models are configured on the local backend, never sent to PDF rendering code.
    return handleAiApiRoute(route, method, data, aiOptions);
  }
  if (route.startsWith("/api/comments/"))
    return { json: await annotationOperation(route.split("/").pop(), data) };
  if (route === "/api/synctex/info") {
    const path = await resolvePdf(data);
    const hasCli=Boolean(findSynctexBinary());
    const match=await resolveLatexProject({pdfPath:path,workspaceUris:data.workspaceUris});
    return {json:{available:match.ok||Boolean(match.choices?.length),hasCli,
      reason:hasCli ? match.reason : '找不到 SyncTeX，请检查 LaTeX 连接设置。'}};
  }
  if (route === "/api/synctex/inverse") {
    const path = await resolvePdf(data);
    return {
      json: await inverseSearch(
        path,
        Number(data.page),
        Number(data.x),
        Number(data.y),
        data,
      ),
    };
  }
  if (route === '/api/synctex/forward-source') {
    const target=await locateCompiledPdf({...data,texFile:localFilePath(data.texFile)});
    if(target.ok){target.pdfPath=await realpath(target.pdfPath);publishJumpEvent({...target,conversationId});}
    return {json:target};
  }
  if (route === "/api/synctex/forward") {
    const target = await forwardSearch(
      await resolvePdf(data),
      data.texFile,
      Number(data.line),
      Number(data.column) || 0,
      data,
    );
    if (target.ok) publishJumpEvent({ ...target, conversationId });
    return { json: target };
  }
  if (route === "/api/synctex/jump_poll") {
    const event = readJumpEvent(
      await resolvePdf(data),
      Number(data.since) || 0,
    );
    return {
      json: {
        event:
          event?.conversationId && event.conversationId !== conversationId
            ? null
            : event,
      },
    };
  }
  if (route === "/api/wordcount") {
    const path = localFilePath(data.path || data.pdfPath);
    if (/\.(tex|pdf)$/i.test(path)) {
      const match=/\.pdf$/i.test(path) && await resolveLatexProject({pdfPath:path,workspaceUris:data.workspaceUris});
      const result = analyzeWordCount(path,match?.ok?join(match.project.root,match.project.main):undefined);
      if (result.stats || !result.ok) return { json: result };
      const extracted = await extractCleanPdfPages(path, aiOptions);
      return {
        json: {
          ok: true,
          mode: "pdf_text",
          stats: computeTextStats(
            extracted.pages.map((page) => page.text || "").join("\n"),
          ),
        },
      };
    }
    return {
      json: {
        ok: true,
        mode: "text",
        stats: computeTextStats((await readTextDocument(path)).content),
      },
    };
  }
  if (route === "/api/review/backup")
    return {
      json: { ok: true, comments: loadSidecarBackup(await resolvePdf(data)) },
    };
  if (route === "/api/review/page-size") {
    const doc = await PDFDocument.load(await readFile(await resolvePdf(data)));
    const page = doc.getPage(Number(data.page) - 1);
    return { json: { ...page.getSize(), rotation: page.getRotation().angle } };
  }
  if (route === "/api/wf/quote/paste")
    return { json: await sendAgentContext({text:data.text,requestId:data.requestId},conversationId) };
  if (
    route.startsWith("/api/wf/") ||
    ["/api/host-theme", "/api/roots", "/api/dir", "/api/search"].includes(route)
  ) {
    const scope = contentDigest(
      JSON.stringify([conversationId, workspaceKey]),
    ).slice(0, 24);
    const sessionFile = join(
      researchDataDir,
      "workspace",
      "sessions",
      scope + ".json",
    );
    const out = await workbenchApi(route, method, data, { sessionFile, conversationId });
    if (
      route === "/api/wf/chat-links" &&
      conversationId &&
      Array.isArray(out.json?.links)
    )
      out.json.links = out.json.links.filter(
        (item) => item.conversationId === conversationId,
      );
    return out;
  }
  throw Error("未知研究工具操作。");
}
