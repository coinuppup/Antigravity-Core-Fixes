import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,readdir,symlink} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {readPdfDocument,savePdfDocument} from '../plugin/sidecars/panel/pdf-documents.mjs';
import {startWebUi} from '../plugin/sidecars/panel/web-ui.mjs';
const fixture=async fn=>{const dir=await mkdtemp(join(tmpdir(),'agcf-pdf-test-'));try{await fn(dir);}finally{await rm(dir,{recursive:true,force:true});}};
const pdf=Buffer.from('%PDF-1.7\noriginal\n%%EOF');
test('PDF read and save require a document session, preserve special paths and retain no copies',()=>fixture(async dir=>{
 const path=join(dir,'论文 #1%?.pdf');await writeFile(path,pdf);const opened=await readPdfDocument({path});assert.deepEqual(opened.data,pdf);
 const update=Buffer.from('%PDF-1.7\nannotated\n%%EOF');await savePdfDocument({id:opened.id,base64:update.toString('base64')});assert.deepEqual(await readFile(path),update);assert.deepEqual(await readdir(dir),['论文 #1%?.pdf']);
 await savePdfDocument({id:opened.id,base64:pdf.toString('base64')});assert.deepEqual(await readFile(path),pdf);
 await assert.rejects(savePdfDocument({id:'invented',base64:pdf.toString('base64')}),/失效/);
 await assert.rejects(savePdfDocument({id:opened.id,base64:'bm90IGEgcGRm'}),/有效的 PDF/);
}));
test('PDF save refuses external modifications and changed symlink paths without losing annotations',()=>fixture(async dir=>{
 const path=join(dir,'paper.pdf');await writeFile(path,pdf);const opened=await readPdfDocument({path});const external=Buffer.from('%PDF-1.7\nNAS update\n%%EOF');await writeFile(path,external);
 await assert.rejects(savePdfDocument({id:opened.id,base64:pdf.toString('base64')}),/其他应用修改/);assert.deepEqual(await readFile(path),external);assert.deepEqual(await readdir(dir),['paper.pdf']);
 await rm(path);const other=join(dir,'other.pdf');await writeFile(other,pdf);await symlink(other,path);await assert.rejects(savePdfDocument({id:opened.id,base64:pdf.toString('base64')}),/路径已改变/);
}));
test('PDF routes use authenticated POST, fixed distribution assets and isolated annotations UI',async()=>{
 const pages=new Map(),apis=new Map();class Response{constructor(body,options){Object.assign(this,{body},options);}}class SidecarApp{page(p,h){pages.set(p,h);}api(p,h){apis.set(p,h);}async run(){}}
 await startWebUi({sdk:{SidecarApp,Response}});assert.ok(apis.has('/pdf/document'));assert.ok(apis.has('/pdf/save'));assert.ok(!pages.has('/pdf/document'));
 const html=(await pages.get('/pdfjs/web/viewer.html')()).body.toString();assert.ok(html.includes('保存标注'));assert.ok(html.includes('/pdf/bridge.js'));assert.ok(!html.includes('src="viewer.mjs"'));assert.ok(html.includes('/pdf/bridge.js'));
 assert.ok(!pages.has('/pdfjs/../../runtime-settings.json'));assert.equal((await pages.get('/pdfjs/web/wasm/openjpeg.wasm')()).contentType,'application/wasm');
 const worker=(await pages.get('/pdfjs/build/pdf.worker.mjs')()).body.toString();assert.ok(worker.includes('6.5.438'));
});
