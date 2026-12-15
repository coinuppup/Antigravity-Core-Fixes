import { readFile, realpath, stat } from "node:fs/promises";
import { extname, basename } from "node:path";
import { contentDigest, updateDocument } from "./document-store.mjs";
import { localFilePath } from "./preview-files.mjs";
const limit = 2 * 1024 * 1024;
function decode(bytes) {
  const utf16 = bytes[0] === 255 && bytes[1] === 254;
  const bom =
    utf16 || bytes.subarray(0, 3).equals(Buffer.from([239, 187, 191]));
  const encoding = utf16 ? "utf16le" : "utf8";
  if (!utf16 && bytes.subarray(0, 4096).includes(0))
    throw Object.assign(Error("二进制文件不能作为文本编辑。"), { status: 415 });
  const content = bytes.toString(encoding).replace(/^\uFEFF/, "");
  if (!utf16) {
    try {
      new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw Object.assign(Error("文件编码无法无损解码，请用原生编辑器打开。"), { status: 415 });
    }
  }
  return {
    content,
    encoding,
    bom,
    newline: content.includes("\r\n") ? "\r\n" : "\n",
  };
}
export async function readTextDocument(raw) {
  const path = await realpath(localFilePath(raw));
  const info = await stat(path);
  if (!info.isFile()) throw Error("请选择普通文件。");
  if (info.size > limit)
    throw Object.assign(Error("可编辑文本须为不超过 2 MiB 的普通文件。"), { status: 413 });
  const bytes = await readFile(path);
  return {
    ok: true,
    path,
    name: basename(path),
    ext: extname(path),
    size: bytes.length,
    mtimeMs: info.mtimeMs,
    revision: contentDigest(bytes),
    writable: true,
    ...decode(bytes),
  };
}
export async function writeTextDocument({ path, content, revision } = {}) {
  if (
    typeof content !== "string" ||
    Buffer.byteLength(content) > limit ||
    typeof revision !== "string"
  )
    throw Error("保存需要完整文本和读取时的文档版本。");
  const result = await updateDocument(
    localFilePath(path),
    revision,
    async (before) => {
      const original = decode(before);
      let text = content.replace(/\r\n?/g, "\n");
      if (original.newline === "\r\n") text = text.replace(/\n/g, "\r\n");
      if (original.bom) text = "\uFEFF" + text;
      const bytes = Buffer.from(text, original.encoding);
      if (bytes.length > limit) throw Error("保存内容超过 2 MiB。");
      return { bytes };
    },
  );
  return { ok: true, ...result, mtimeMs: (await stat(result.path)).mtimeMs };
}
