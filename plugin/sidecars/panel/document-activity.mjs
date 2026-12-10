import {
  mkdir,
  readdir,
  readFile,
  writeFile,
  unlink,
  realpath,
} from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { contentDigest } from "./document-store.mjs";
const root = () =>
  join(
    process.env.AGCF_RESEARCH_DATA_DIR ||
      join(
        homedir(),
        ".gemini",
        "antigravity",
        "sidecar_data",
        "antigravity-core-fixes-panel",
      ),
    "activity",
  );
export async function documentActivity(path, id, dirty) {
  path = await realpath(path);
  const directory = root();
  await mkdir(directory, { recursive: true });
  const file = join(
    directory,
    contentDigest(path).slice(0, 24) + "-" + id + ".json",
  );
  if (!dirty) {
    await unlink(file).catch(() => {});
    return;
  }
  await writeFile(file, JSON.stringify({ updated: Date.now(), id, path }), {
    mode: 0o600,
  });
}
export async function assertNoUnsavedViews(path, ownId) {
  let names;
  try {
    names = await readdir(root());
  } catch {
    return;
  }
  const prefix = contentDigest(path).slice(0, 24) + "-";
  for (const name of names.filter((name) => name.startsWith(prefix))) {
    try {
      const file = join(root(), name),
        value = JSON.parse(await readFile(file, "utf8"));
      if (Date.now() - value.updated > 20000) {
        await unlink(file).catch(() => {});
        continue;
      }
      if (value.id !== ownId)
        throw Error(
          "该 PDF 在阅读器中有未保存批注，请先保存后再让 Agent 修改。",
        );
    } catch (error) {
      if (error.message.includes("未保存批注")) throw error;
    }
  }
}
