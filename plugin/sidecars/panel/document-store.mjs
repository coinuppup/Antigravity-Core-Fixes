import {
  open,
  readFile,
  realpath,
  rename,
  unlink,
  stat,
} from "node:fs/promises";
import { randomUUID, createHash } from "node:crypto";
import { basename, dirname, join } from "node:path";
import { localFilePath } from "./preview-files.mjs";

export const contentDigest = (data) =>
  createHash("sha256").update(data).digest("hex");
const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

// All document writers, including the MCP process, serialize on the same path.
export async function updateDocument(rawPath, expectedDigest, transform) {
  const path = await realpath(localFilePath(rawPath));
  const lockPath = join(
    dirname(path),
    ".corefixes-" + contentDigest(path).slice(0, 16) + ".lock",
  );
  let lock;
  for (let attempt = 0; attempt < 100; attempt++) {
    try {
      lock = await open(lockPath, "wx", 0o600);
      await lock.writeFile(
        JSON.stringify({ pid: process.pid, created: Date.now() }),
      );
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const owner = JSON.parse(await readFile(lockPath, "utf8"));
        try {
          process.kill(owner.pid, 0);
        } catch (probe) {
          if (probe.code === "ESRCH") await unlink(lockPath);
        }
      } catch {}
      await pause(50);
    }
  }
  if (!lock) throw Error("文件正在由其他操作保存，请稍后重试。");
  let temporary;
  try {
    const before = await readFile(path);
    const revision = contentDigest(before);
    if (expectedDigest && expectedDigest !== revision)
      throw Error("文件已被 NAS 或其他应用修改，请重新加载或导出当前修改。");
    const info = await stat(path);
    const result = await transform(before);
    const bytes = Buffer.from(result.bytes);
    if (
      (await realpath(rawPath)) !== path ||
      contentDigest(await readFile(path)) !== revision
    )
      throw Error("保存期间文件已被其他应用修改，请重新加载。");
    temporary = join(dirname(path), ".corefixes-" + randomUUID() + ".tmp");
    const output = await open(temporary, "wx", info.mode & 0o777);
    try {
      await output.writeFile(bytes);
      await output.sync();
    } finally {
      await output.close();
    }
    if (
      (await realpath(rawPath)) !== path ||
      contentDigest(await readFile(path)) !== revision
    )
      throw Error("保存期间文件已被其他应用修改，请重新加载。");
    await rename(temporary, path);
    temporary = null;
    return {
      ...result,
      bytes: undefined,
      revision: contentDigest(bytes),
      size: bytes.length,
      path,
      name: basename(path),
    };
  } finally {
    if (temporary) await unlink(temporary).catch(() => {});
    await lock.close();
    await unlink(lockPath).catch(() => {});
  }
}
