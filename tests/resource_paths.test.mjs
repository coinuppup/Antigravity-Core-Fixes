import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, copyFile, symlink, rename, rm, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const source = new URL('../plugin/sidecars/panel/resources.mjs', import.meta.url);
for (const layout of ['installed', 'moved-symlink']) {
  test(`resource loading: ${layout}`, async () => {
    const temp = await mkdtemp(join(tmpdir(), 'ag-resources-'));
    try {
      let root = join(temp, 'original');
      const panel = layout === 'installed' ? join(root, 'sidecars/panel') : join(root, 'plugin/sidecars/panel');
      await mkdir(panel, { recursive: true });
      await copyFile(source, join(panel, 'resources.mjs'));
      await writeFile(join(root, layout === 'installed' ? 'plugin.json' : 'plugin/panel.json'), '{}');
      for (const [name, body] of [['core/desktop_compat.js', 'core'], ['assets/chart.umd.min.js', 'chart'], [layout === 'installed' ? 'runtime-settings.json' : '.local/antigravity-core-fixes-panel/runtime-settings.json', '{"pythonExecutable":"/test/python"}']]) {
        const file = join(root, name);
        await mkdir(join(file, '..'), { recursive: true });
        await writeFile(file, body);
      }
      if (layout === 'moved-symlink') await writeFile(join(root, 'plugin/plugin.json'), '{"name":"antigravity-core-fixes"}');
      let entry = join(panel, 'resources.mjs');
      if (layout === 'moved-symlink') {
        const moved = join(temp, '搬迁 带空格');
        await rename(root, moved); root = moved;
        await symlink(join(root, 'plugin/sidecars'), join(temp, 'sidecars'));
        entry = join(temp, 'sidecars/panel/resources.mjs');
      }
      const { resourceURL } = await import(pathToFileURL(entry));
      assert.equal(await readFile(resourceURL('core/desktop_compat.js'), 'utf8'), 'core');
      assert.equal(await readFile(resourceURL('assets/chart.umd.min.js'), 'utf8'), 'chart');
      assert.equal(JSON.parse(await readFile(resourceURL('runtime-settings.json'), 'utf8')).pythonExecutable, '/test/python');
    } finally { await rm(temp, { recursive: true, force: true }); }
  });
}
