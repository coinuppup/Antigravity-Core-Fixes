import {realpathSync} from "node:fs";
import {fileURLToPath} from "node:url";
import { createInterface } from "node:readline";
import { annotationOperation, researchRpc } from "./research-api.mjs";
const pathProperty = { type: "string", description: "Absolute PDF path" };
const revisionProperty = {
  type: "string",
  description:
    "Revision returned by the latest annotations_list call. Required for writes.",
};
const tools = [
  [
    "mcp_pdf_annotations_list",
    "Read PDF comments, page geometry and current document revision",
    { pdfPath: pathProperty, page: { type: "integer", minimum: 1 } },
    ["pdfPath"],
  ],
  [
    "mcp_pdf_annotations_add",
    "Add a standard PDF annotation",
    {
      pdfPath: pathProperty,
      revision: revisionProperty,
      page: { type: "integer", minimum: 1 },
      type: {
        enum: [
          "highlight",
          "underline",
          "strikethrough",
          "note",
          "area",
          "text",
        ],
      },
      comment: { type: "string" },
      selectedText: { type: "string" },
      rect: { type: "object" },
      textRects: { type: "array", items: { type: "object" } },
    },
    ["pdfPath", "revision", "page", "type"],
  ],
  [
    "mcp_pdf_annotations_modify",
    "Update PDF review text, geometry or open/resolved status",
    {
      pdfPath: pathProperty,
      revision: revisionProperty,
      commentId: { type: "string" },
      updates: { type: "object" },
    },
    ["pdfPath", "revision", "commentId", "updates"],
  ],
  [
    "mcp_pdf_annotations_delete",
    "Delete one PDF annotation",
    {
      pdfPath: pathProperty,
      revision: revisionProperty,
      commentId: { type: "string" },
    },
    ["pdfPath", "revision", "commentId"],
  ],
  [
    "mcp_pdf_annotations_clear",
    "Clear selected PDF annotations",
    {
      pdfPath: pathProperty,
      revision: revisionProperty,
      type: { type: "string" },
    },
    ["pdfPath", "revision"],
  ],
  [
    "mcp_pdf_synctex_locate",
    "Locate source at PDF coordinates",
    {
      pdfPath: pathProperty,
      page: { type: "integer" },
      x: { type: "number" },
      y: { type: "number" },
    },
    ["pdfPath", "page", "x", "y"],
  ],
  [
    "mcp_pdf_synctex_jump",
    "Locate PDF coordinates for a LaTeX source line",
    {
      pdfPath: pathProperty,
      texFile: { type: "string" },
      conversationId: { type: "string" },
      line: { type: "integer" },
      column: { type: "integer" },
    },
    ["pdfPath", "texFile", "line"],
  ],
];
export const toolDefinitions = tools.map(
  ([name, description, properties, required]) => ({
    name,
    description,
    inputSchema: { type: "object", properties, required },
  }),
);
export async function executeResearchTool(name, args = {}) {
  if (name.startsWith("mcp_pdf_annotations_"))
    return annotationOperation(name.slice("mcp_pdf_annotations_".length), args);
  const route =
    name === "mcp_pdf_synctex_locate"
      ? "/api/synctex/inverse"
      : name === "mcp_pdf_synctex_jump"
        ? "/api/synctex/forward"
        : null;
  if (!route) throw Error("Unknown tool");
  return (
    await researchRpc({
      route,
      method: "POST",
      data: args,
      conversationId: args.conversationId || "",
    })
  ).json;
}
async function handle(message) {
  if (message.method === "notifications/initialized") return;
  const modern=message.method==='server/discover'||message.params?._meta?.['io.modelcontextprotocol/protocolVersion']==='2026-07-28';
  const modernMeta={"io.modelcontextprotocol/serverInfo":{name:"core-fixes-research",version:"1.0.0"}};
  const result =
    message.method === "server/discover"
      ? {resultType:"complete",supportedVersions:["2026-07-28","2024-11-05"],capabilities:{tools:{}},_meta:modernMeta,ttlMs:300000,cacheScope:"public"}
      : message.method === "initialize"
      ? {
          protocolVersion: message.params?.protocolVersion || "2024-11-05",
          capabilities: { tools: {} },
          serverInfo: { name: "core-fixes-research", version: "1.0.0" },
        }
      : message.method === "tools/list"
        ? { ...(modern?{resultType:"complete",_meta:modernMeta}:{}),tools: toolDefinitions }
        : message.method === "tools/call"
          ? await executeResearchTool(
              message.params.name,
              message.params.arguments,
            )
              .then((value) => ({
                ...(modern?{resultType:"complete",_meta:modernMeta}:{}),
                content: [{ type: "text", text: JSON.stringify(value) }],
              }))
              .catch((error) => ({
                ...(modern?{resultType:"complete",_meta:modernMeta}:{}),
                isError: true,
                content: [{ type: "text", text: error.message }],
              }))
          : message.method === "ping"
            ? {}
            : undefined;
  if (result === undefined) throw Error("Unknown method");
  return { jsonrpc: "2.0", id: message.id, result };
}
if (process.argv[1] && fileURLToPath(import.meta.url) === realpathSync(process.argv[1])) {
  for await (const line of createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  })) {
    try {
      const response = await handle(JSON.parse(line));
      if (response) process.stdout.write(JSON.stringify(response) + "\n");
    } catch (error) {
      process.stdout.write(
        JSON.stringify({
          jsonrpc: "2.0",
          id: null,
          error: { code: -32603, message: error.message },
        }) + "\n",
      );
    }
  }
}
