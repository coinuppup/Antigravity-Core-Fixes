import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, mkdir, cp, writeFile, realpath, rename, rm, symlink } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { resolveLatexProject } from '../plugin/sidecars/panel/latex-project.mjs';
import { locateCompiledPdf } from '../plugin/sidecars/panel/source-pdf.mjs';
import { inverseSearch, findSynctexBinary } from '../plugin/sidecars/panel/research/pdf/synctex.mjs';

const cli = findSynctexBinary();
const compiler = cli && join(dirname(cli), process.platform === 'win32' ? 'pdflatex.exe' : 'pdflatex');
async function fixture(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'agcf-latex-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function put(root, name, content = '') {
  const file = join(root, name);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content);
  return file;
}
const index = (...files) => files.map((file, i) => 'Input:' + (i + 1) + ':' + file + '\n').join('');

test(
  'custom job name, source, PDF and recorder in separate folders survive copying an entire project',
  { skip: !compiler || !existsSync(compiler) },
  async (t) => {
    const temp = await fixture(t),
      root = join(temp, '原始 论文'),
      copy = join(temp, '迁移 论文');
    // Keep the engine input ASCII; move a Unicode project directory after compilation.
    const input = 'text/sections/part.tex';
    await put(
      root,
      'book.tex',
      '\\documentclass{article}\n\\begin{document}\n\\input{text/sections/part}\n\\end{document}\n'
    );
    await put(root, input, '% !TeX root = ../../book.tex\n\nSentence for inverse search.\\par\n');
    await mkdir(join(root, 'published'));
    await mkdir(join(root, 'records'));
    execFileSync(
      compiler,
      [
        '-no-shell-escape',
        '-halt-on-error',
        '-interaction=batchmode',
        '-synctex=1',
        '-recorder',
        '-jobname=volume',
        '-output-directory=published',
        'book.tex',
      ],
      { cwd: root, stdio: 'pipe' }
    );
    for (const ext of ['fls', 'synctex.gz'])
      await rename(join(root, 'published/volume.' + ext), join(root, 'records/volume.' + ext));
    await cp(root, copy, { recursive: true });
    for (const dir of [root, copy]) {
      const workspaceUris = [pathToFileURL(dir).href],
        texFile = join(dir, input);
      const result = await locateCompiledPdf({ texFile, line: 3, workspaceUris });
      assert.equal(result.ok, true, JSON.stringify(result));
      assert.equal(result.pdfPath, join(dir, 'published/volume.pdf'));
      const back = await inverseSearch(result.pdfPath, result.page, result.x + 15, result.y - 3, {
        workspaceUris,
      });
      assert.equal(back.ok, true, JSON.stringify(back));
      assert.equal(back.texFile, texFile);
      assert.equal(back.line, 3);
    }
    await rename(join(copy, input), join(copy, 'draft.tex'));
    const miss = await inverseSearch(join(copy, 'published/volume.pdf'), 1, 155, 136, {
      workspaceUris: [copy],
    });
    assert.equal(miss.ok, false, 'a missing chapter must not open an older checkout');
  }
);

test('matching builds require an explicit choice and invalidate stale build metadata', async (t) => {
  const root = await fixture(t),
    main = await put(root, 'src/main.tex'),
    chapter = await put(root, 'src/章 节.tex');
  const paths = { workspaceUris: [root], texFile: chapter };
  for (const folder of ['one', 'two']) {
    await put(root, folder + '/same.pdf');
    await put(root, folder + '/same.synctex.gz', gzipSync(index(main, chapter)));
  }
  const answer = await resolveLatexProject(paths);
  assert.equal(answer.ok, false);
  assert.equal(answer.choices.length, 2);
  const selected = await resolveLatexProject({ ...paths, choice: answer.choices[1].id });
  assert.ok(answer.choices[1].label.startsWith(selected.project.pdf));
  const preferred = await resolveLatexProject({ ...paths, preferredPdfs: [join(root, 'two/same.pdf')] });
  assert.equal(preferred.project.pdf, join('two', 'same.pdf'));
  await put(root, 'two/same.synctex.gz', gzipSync(index(main)));
  assert.equal((await resolveLatexProject(paths)).project.pdf, join('one', 'same.pdf'));
  const foreign = await put(root, 'unrelated/pdf/same.pdf');
  assert.equal((await resolveLatexProject({ pdfPath: foreign, workspaceUris: [root] })).ok, false);
  const stray = await resolveLatexProject({ pdfPath: foreign, workspaceUris: [root] });
  assert.equal(stray.choices, undefined, 'an index next to another PDF must not appear in this export');
});

test('relative records resolve from the compiler working directory, with boundary and symlink checks', async (t) => {
  const root = await fixture(t),
    outside = await fixture(t);
  const main = await put(root, '稿件/main.tex'),
    chapter = await put(root, '稿件/章节/part.tex');
  const pdfPath = await put(root, 'PDF/manuscript.pdf');
  await put(
    root,
    'aux/manuscript.fls',
    'PWD ' + root + '\nINPUT 稿件/main.tex\nINPUT 稿件/章节/part.tex\nOUTPUT PDF/manuscript.pdf\n'
  );
  await put(
    root,
    'aux/manuscript.synctex',
    index('./稿件/main.tex', './稿件/章节/part.tex', '稿件/linked.tex', '../untrusted.tex')
  );
  const { project } = await resolveLatexProject({ pdfPath, workspaceUris: [root] });
  assert.equal(resolve(root, project.main), main);
  assert.equal(await project.resolveInput('./稿件/章节/part.tex'), chapter);
  assert.equal(await project.resolveInput('../untrusted.tex'), null);
  await rename(join(root, 'aux/manuscript.fls'), join(root, 'aux/old.fls'));
  const noRecorder = await resolveLatexProject({ pdfPath, workspaceUris: [root] });
  assert.equal(await noRecorder.project.resolveInput(chapter), chapter);
  if (process.platform !== 'win32') {
    await symlink(await put(outside, 'foreign.tex'), join(root, '稿件/linked.tex'));
    assert.equal(await project.resolveInput('稿件/linked.tex'), null);
  }
});

test('different projects using main.tex and main.pdf never resolve by basename alone', async (t) => {
  const root = await fixture(t);
  for (const folder of ['first', 'second']) {
    const main = await put(root, folder + '/main.tex'),
      chapter = await put(root, folder + '/chapter.tex');
    await put(root, folder + '/out/main.pdf');
    await put(root, folder + '/out/main.synctex', index(main, chapter));
  }
  const result = await resolveLatexProject({
    workspaceUris: [root],
    texFile: join(root, 'second/chapter.tex'),
  });
  assert.equal(result.project.pdf, ['second', 'out', 'main.pdf'].join(sep));
  await rename(join(root, 'second/main.tex'), join(root, 'second/renamed.tex'));
  const missing = await resolveLatexProject({
    workspaceUris: [root],
    pdfPath: join(root, 'second/out/main.pdf'),
  });
  assert.equal(missing.ok, false, 'never rebase a missing local main onto an unrelated project');
  assert.equal(
    (await resolveLatexProject({ workspaceUris: [root], texFile: await put(root, 'draft/chapter.tex') })).ok,
    false
  );
});
