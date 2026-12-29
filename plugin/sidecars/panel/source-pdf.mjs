import { forwardSearch } from './research/pdf/synctex.mjs';

export async function locateCompiledPdf({
  texFile,
  line = 1,
  column = 0,
  preferredPdfs,
  workspaceUris,
  choice,
}) {
  if (!/\.tex$/i.test(texFile)) throw Error('请先打开 LaTeX 源稿。');
  return forwardSearch(null, texFile, line, column, { preferredPdfs, workspaceUris, choice });
}
