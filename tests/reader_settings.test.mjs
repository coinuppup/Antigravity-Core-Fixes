import test from 'node:test';import assert from 'node:assert/strict';import {mkdtemp,rm,readFile,writeFile} from 'node:fs/promises';import {join} from 'node:path';import {tmpdir} from 'node:os';import {defaults,readReaderSettings,saveReaderSettings,validateSettings,readerCommand,readerIntegrationState} from '../plugin/sidecars/panel/reader-settings.mjs';
test('native TeX is the default for new and legacy settings until the user opts in',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'agcf-tex-settings-')),file=join(dir,'reader.json');
 t.after(()=>rm(dir,{recursive:true,force:true}));
 assert.equal((await readReaderSettings(file)).defaultTexEditor,'native');
 await writeFile(file,JSON.stringify({defaultPdfReader:'enhanced'}));
 assert.equal((await readReaderSettings(file)).defaultTexEditor,'native');
 await saveReaderSettings({theme:'dark'},file);
 assert.equal((await readReaderSettings(file)).defaultTexEditor,'native');
 await saveReaderSettings({defaultTexEditor:'enhanced'},file);
 assert.equal((await readReaderSettings(file)).defaultTexEditor,'enhanced');
 await saveReaderSettings({defaultTexEditor:'native'},file);
 const restored=await readReaderSettings(file);
 assert.equal(restored.defaultTexEditor,'native');
 assert.equal(restored.defaultPdfReader,'enhanced');
});
test('reader settings persist, preserve unrelated fields and serialize concurrent edits',async()=>{const dir=await mkdtemp(join(tmpdir(),'agcf-settings-')),file=join(dir,'reader.json');try{assert.deepEqual(await readReaderSettings(file),defaults);await Promise.all([saveReaderSettings({defaultPdfReader:'enhanced'},file),saveReaderSettings({theme:'dark'},file)]);const state=await readReaderSettings(file);assert.equal(state.defaultPdfReader,'enhanced');assert.equal(state.theme,'dark');assert.equal(state.showTranslation,true);assert.equal(JSON.parse(await readFile(file,'utf8')).toolbarDensity,'compact');}finally{await rm(dir,{recursive:true,force:true});}});
test('reader settings reject unknown keys and invalid choices before writing',()=>{for(const value of [{defaultPdfReader:'other'},{defaultTexEditor:'other'},{syncTexLayout:'other'},{theme:'blue'},{showTranslation:'yes'},{unknown:true},null])assert.throws(()=>validateSettings(value));});
test('Core Fixes exposes one menu view and scoped latest contexts',async()=>{const manifest=JSON.parse(await readFile(new URL('../plugin/sidecars/panel/sidecar.json',import.meta.url),'utf8'));assert.equal(manifest.ui_config.views.length,1);assert.equal(manifest.ui_config.views[0].title,'Core Fixes');const {preparePanel,panelRpc,panelHtml,shellSource}=await import('../plugin/sidecars/panel/web-ui.mjs');preparePanel({mode:'pdf',path:'/tmp/first.pdf',conversationId:'unified-a'});preparePanel({mode:'git',path:'/tmp/project',conversationId:'unified-b'});assert.equal((await panelRpc({method:'latestContext',conversationId:'unified-a'})).mode,'pdf');assert.equal((await panelRpc({method:'latestContext',conversationId:'unified-b'})).mode,'git');assert.ok(panelHtml().includes('/shell.js'));assert.ok(shellSource.includes('defaultPdfReader'));});

test('workbench defaults validate and persist across settings reads',async()=>{const dir=await mkdtemp(join(tmpdir(),'agcf-workbench-defaults-')),file=join(dir,'reader.json');try{await saveReaderSettings({autoFollowOutputs:true,multiRowTabs:true,fileTreeSide:'left'},file);const state=await readReaderSettings(file);assert.equal(state.autoFollowOutputs,true);assert.equal(state.multiRowTabs,true);assert.equal(state.fileTreeSide,'left');for(const value of [{autoFollowOutputs:'yes'},{multiRowTabs:1},{fileTreeSide:'top'}])assert.throws(()=>validateSettings(value),/设置值无效/);}finally{await rm(dir,{recursive:true,force:true});}});
