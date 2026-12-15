import { readFile, readdir } from "node:fs/promises";
import { researchRpc } from "./research-api.mjs";
const here = new URL("./", import.meta.url);
const read = (relative) => readFile(new URL(relative, here));
export async function registerResearch(app, Response) {
  app.api("/research/rpc", async (input) => {
    try {
      const result = await researchRpc(input);
      if (result.body instanceof Uint8Array)
        return {
          ...result,
          body: undefined,
          base64: Buffer.from(result.body).toString("base64"),
        };
      return result;
    } catch (error) {
      return new Response(JSON.stringify({ error: error.message }), {
        status: 400,
        contentType: "application/json",
      });
    }
  });
  app.page(
    "/research-client.js",
    async () =>
      new Response(await read("research-client.js"), {
        contentType: "application/javascript",
      }),
  );
  app.page(
    "/research-pdf.js",
    async () =>
      new Response(await read("research-pdf.js"), {
        contentType: "application/javascript",
      }),
  );
  app.page('/model-settings',()=>`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>模型与解析设置</title><link rel="stylesheet" href="/research-ai.css"><style>:root{color-scheme:light dark;--pdf-bg:light-dark(#fff,#202124);--pdf-fg:light-dark(#202124,#eee);--pdf-border:#8884;--pdf-fill:#8881}body{margin:0;background:var(--pdf-bg);color:var(--pdf-fg);font:13px system-ui}header{padding:12px;border-bottom:1px solid var(--pdf-border)}header a{color:inherit}#ai-chat-pane{display:flex;width:100%;max-width:900px;margin:auto;height:calc(100vh - 42px);border:0}#ai-toggle-btn,#ai-chat-splitter,#ai-msg-count{display:none}</style><link rel="stylesheet" href="/settings.css"></head><body class="agcf-model-page"><header><a href="/settings" id="settings-back">返回 Core Fixes 设置</a></header><button id="ai-toggle-btn"></button><span id="ai-msg-count"></span><div id="ai-chat-splitter"></div><aside id="ai-chat-pane" class="ai-chat-pane"></aside><script src="/preload.js"></script><script src="/research-client.js"></script><script src="/research-ai.js"></script><script>document.getElementById('settings-back').href='/settings'+location.search;window.pdfAiChat.openSettings();window.sidecar.fetch('/rpc',{method:'POST',body:JSON.stringify({method:'readerSettings',args:[]})}).then(response=>response.json()).then(result=>{const theme=result.value.theme;document.documentElement.dataset.theme=theme;document.documentElement.style.colorScheme=theme==='system'?'light dark':theme;}).catch(()=>{});</script></body></html>`);
  app.page("/workbench", async () => {
    let html = (await read("research/workspace/index.html")).toString();
    html = html.replace(
      "<title>Workspace Files</title>",
      "<title>Core Fixes 工作台</title>",
    );
    html = html.replace(
      '<script src="/preload.js"></script>',
      '<script src="/preload.js"></script><script src="/research-client.js"></script><script src="/bootstrap.js"></script><script src="/native-window-client.js" defer></script><script src="/core/preview_helpers.js"></script><script src="/core/office_router.js"></script><script src="/workbench-adapter.js?v=20261215_1" defer></script>',
    );
    return html;
  });
  for (const [route, file, type] of [
    ["/wf-theme.js", "theme.js", "application/javascript"],
    ["/wf-file-icons.js", "file-icons.js", "application/javascript"],
    ["/wf-viewers.js", "viewers.js", "application/javascript"],
    ["/wf-app.js", "app.js", "application/javascript"],
    ["/wf-fonts.css", "fonts.css", "text/css"],
    ["/wf-styles.css", "styles.css", "text/css"],
  ])
    app.page(
      route,
      async () =>
        new Response(await read("research/workspace/" + file), {
          contentType: type,
        }),
    );
  app.page(
    "/workbench-adapter.js",
    async () =>
      new Response(await read("workbench-adapter.js"), {
        contentType: "application/javascript",
      }),
  );
  app.page('/native-window-client.js',async()=>new Response(await read('native-window-client.js'),{contentType:'application/javascript'}));
  app.page('/window-docked',()=>`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>Core Fixes</title><style>body{font:14px system-ui;margin:24px;color:#637083}button{font:inherit;padding:7px 12px;cursor:pointer}</style><p id="state">工作台已移到插件窗口</p><button id="dock">放回侧栏</button><script src="/preload.js"></script><script src="/research-client.js"></script><script>const query=new URLSearchParams(location.search),windowId=query.get('windowId');let returning=false;async function poll(){try{const response=await __agcfResearchFetch('/api/window/state',{method:'POST',body:JSON.stringify({windowId})});const result=await response.json();if(result.state==='docking'||result.state==='closed'){const back=new URLSearchParams(location.search);back.delete('windowId');if(result.state==='docking'){const response=await __agcfResearchFetch('/api/window/context',{method:'POST',body:JSON.stringify({windowId})});const context=await response.json();if(context.source)back.set('source',context.source);back.set('returnWindowId',windowId);}returning=true;location.replace('/workbench?'+back);}}catch{document.getElementById('state').textContent='插件连接已更新，请重新打开工作台。';}}document.getElementById('dock').onclick=async()=>{await __agcfResearchFetch('/api/window/request-dock',{method:'POST',body:JSON.stringify({windowId})});poll();};setInterval(()=>{if(!returning)poll();},800);</script></html>`);
  app.page("/research-reader.css", async () => new Response(await read("research-reader.css"), {contentType:"text/css"}));
  app.page(
    "/research-ai.js",
    async () =>
      new Response(await read("research/pdf/ui_ai_chat.js"), {
        contentType: "application/javascript",
      }),
  );
  app.page(
    "/research-ai.css",
    async () =>
      new Response(await read("research/pdf/ai_chat.css"), {
        contentType: "text/css",
      }),
  );
  async function assets(directory, prefix) {
    for (const entry of await readdir(new URL(directory, here), {
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) {
        await assets(directory + "/" + entry.name, prefix + "/" + entry.name);
        continue;
      }
      const ext = entry.name.split(".").pop();
      const type =
        { js: "application/javascript", css: "text/css", woff2: "font/woff2" }[
          ext
        ] || "application/octet-stream";
      app.page(
        prefix + "/" + entry.name,
        async () =>
          new Response(await read(directory + "/" + entry.name), {
            contentType: type,
          }),
      );
    }
  }
  await assets("research/workspace/lib", "/lib");
}
