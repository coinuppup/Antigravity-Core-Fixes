import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,writeFile,readFile,rm,mkdir,realpath} from 'node:fs/promises';
import {join,dirname} from 'node:path';
import {existsSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {execFileSync} from 'node:child_process';
const root=await mkdtemp(join(tmpdir(),'agcf-research-test-'));
process.env.AGCF_RESEARCH_DATA_DIR=join(root,'state');
const {PDFDocument,PDFName,PDFArray,PDFString}=await import('../plugin/sidecars/panel/node_modules/pdf-lib/cjs/index.js');
const {annotationOperation,researchRpc}=await import('../plugin/sidecars/panel/research-api.mjs');
const {readTextDocument,writeTextDocument}=await import('../plugin/sidecars/panel/text-documents.mjs');
const {readPdfDocument,checkPdfDocument}=await import('../plugin/sidecars/panel/pdf-documents.mjs');
const {documentActivity}=await import('../plugin/sidecars/panel/document-activity.mjs');
const {executeResearchTool}=await import('../plugin/sidecars/panel/research-mcp.mjs');
const {findSynctexBinary}=await import('../plugin/sidecars/panel/research/pdf/synctex.mjs');
const synctex=findSynctexBinary();
const pdflatex=synctex?join(dirname(synctex),process.platform==='win32'?'pdflatex.exe':'pdflatex'):'';
const pdf=join(root,'论文 #1.pdf');
const document=await PDFDocument.create();document.addPage([612,792]);await writeFile(pdf,await document.save());

test('MCP and reader use revisioned annotation lifecycle and reject stale revisions',async()=>{
 let current=await executeResearchTool('mcp_pdf_annotations_list',{pdfPath:pdf});
 const stale=current.revision;
 const added=await executeResearchTool('mcp_pdf_annotations_add',{pdfPath:pdf,revision:current.revision,page:1,type:'note',comment:'check value'});
 current=await annotationOperation('list',{pdfPath:pdf});
 assert.equal(current.comments.length,1);
 const id=current.comments[0].id;
 await assert.rejects(annotationOperation('delete',{pdfPath:pdf,commentId:id,revision:stale}),/修改/);
 await annotationOperation('modify',{pdfPath:pdf,commentId:id,revision:current.revision,updates:{comment:'verified',status:'resolved'}});
 current=await annotationOperation('list',{pdfPath:pdf});
 assert.equal(current.comments[0].status,'resolved');assert.equal(current.comments[0].comment,'verified');
 await annotationOperation('delete',{pdfPath:pdf,commentId:id,revision:current.revision});
 assert.equal((await annotationOperation('list',{pdfPath:pdf})).comments.length,0);
});
test('two writers serialize and only one can commit the same document version',async()=>{
 const {revision}=await annotationOperation('list',{pdfPath:pdf});
 const writes=await Promise.allSettled([1,2].map(i=>annotationOperation('add',{pdfPath:pdf,revision,page:1,type:'note',comment:'writer '+i})));
 assert.equal(writes.filter(item=>item.status==='fulfilled').length,1);
 assert.equal(writes.filter(item=>item.status==='rejected').length,1);
});
test('unsaved reader state blocks Agent mutation across the shared document service',async()=>{
 const {id}=await readPdfDocument({path:pdf});await documentActivity(pdf,id,true);
 const {revision}=await annotationOperation('list',{pdfPath:pdf});
 await assert.rejects(annotationOperation('clear',{pdfPath:pdf,revision}),/未保存批注/);
 await documentActivity(pdf,id,false);
 await annotationOperation('clear',{pdfPath:pdf,revision});
});
test('text edits preserve UTF16 BOM and CRLF and reject external modification',async()=>{
 const path=join(root,'源码.tex');await writeFile(path,Buffer.from('\uFEFF第一行\r\nsecond line\r\n','utf16le'));
 let opened=await readTextDocument(path);
 await writeTextDocument({path,revision:opened.revision,content:'更新\nsecond line\n'});
 const bytes=await readFile(path);assert.equal(bytes.toString('utf16le'),'\uFEFF更新\r\nsecond line\r\n');
 opened=await readTextDocument(path);await writeFile(path,'outside change');
 await assert.rejects(writeTextDocument({path,revision:opened.revision,content:'overwrite'}),/修改/);
 assert.equal(await readFile(path,'utf8'),'outside change');
});
test('workbench sessions are scoped by chat and workspace',async()=>{
 const snapshot={layout:{splitMode:'grid-2x2'},panes:{},ui:{}};
 await researchRpc({route:'/api/wf/session',method:'POST',data:snapshot,conversationId:'a',workspaceKey:root});
 assert.equal((await researchRpc({route:'/api/wf/session',conversationId:'a',workspaceKey:root})).json.session.layout.splitMode,'grid-2x2');
 assert.equal((await researchRpc({route:'/api/wf/session',conversationId:'b',workspaceKey:root})).json.exists,false);
});
test('real LaTeX compile, SyncTeX forward/inverse and file change detection',{skip:!pdflatex||!existsSync(pdflatex)},async()=>{
 const tex=join(root,'paper.tex');await writeFile(tex,'\\documentclass{article}\n\\begin{document}\nSyncTeX regression paragraph.\n\\end{document}\n');
 execFileSync(pdflatex,['-interaction=nonstopmode','-synctex=1','-output-directory='+root,tex],{stdio:'pipe'});
 const path=join(root,'paper.pdf');
 const forward=(await researchRpc({route:'/api/synctex/forward',conversationId:'chat-a',data:{pdfPath:path,texFile:tex,line:3}})).json;
 assert.equal(forward.ok,true);assert.equal(forward.page,1);
 const detected=(await researchRpc({route:'/api/synctex/forward-source',conversationId:'chat-a',data:{texFile:tex,line:3}})).json;assert.equal(detected.ok,true,JSON.stringify(detected));assert.equal(detected.pdfPath,await realpath(path));
 const matching=(await researchRpc({route:'/api/synctex/jump_poll',conversationId:'chat-a',data:{pdfPath:path,since:0}})).json;
 assert.equal(matching.event.page,1);
 assert.equal((await researchRpc({route:'/api/synctex/jump_poll',conversationId:'chat-b',data:{pdfPath:path,since:0}})).json.event,null);

 const inverse=(await researchRpc({route:'/api/synctex/inverse',data:{pdfPath:path,page:1,x:forward.x,y:forward.y}})).json;
 assert.equal(inverse.ok,true);assert.equal(inverse.texFile,await realpath(tex));
 const session=await readPdfDocument({path});assert.equal((await checkPdfDocument({id:session.id})).changed,false);
 await writeFile(tex,'\\documentclass{article}\n\\begin{document}\nChanged compiled paragraph.\n\\end{document}\n');
 execFileSync(pdflatex,['-interaction=nonstopmode','-synctex=1','-output-directory='+root,tex],{stdio:'pipe'});
 assert.equal((await checkPdfDocument({id:session.id})).changed,true);
});
test('external Ink annotations keep their subtype and stable IDs when review metadata changes',async()=>{
 const path=join(root,'external-ink.pdf');const pdf=await PDFDocument.create();const page=pdf.addPage();
 const annotations=pdf.context.obj([]);
 for(let i=0;i<2;i++)annotations.push(pdf.context.register(pdf.context.obj({Type:'Annot',Subtype:'Ink',Rect:[10+i*20,10,100+i*20,100],InkList:[[10,10,100,100]]})));
 page.node.set(PDFName.of('Annots'),annotations);await writeFile(path,await pdf.save());
 let current=await annotationOperation('list',{pdfPath:path});assert.equal(current.comments.length,2);
 const stableId=current.comments[1].id;
 await annotationOperation('delete',{pdfPath:path,revision:current.revision,commentId:current.comments[0].id});
 current=await annotationOperation('list',{pdfPath:path});assert.equal(current.comments[0].id,stableId);
 await annotationOperation('modify',{pdfPath:path,revision:current.revision,commentId:stableId,updates:{comment:'checked',status:'resolved'}});
 const reopened=await PDFDocument.load(await readFile(path));const annots=reopened.getPage(0).node.lookup(PDFName.of('Annots'),PDFArray);
 assert.equal(annots.lookup(0).get(PDFName.of('Subtype')).toString(),'/Ink');
});
test('review undo and redo restore the exact saved annotation state',async()=>{
 let current=await annotationOperation('list',{pdfPath:pdf});
 await annotationOperation('add',{pdfPath:pdf,revision:current.revision,page:1,type:'note',comment:'undo this'});
 current=await annotationOperation('list',{pdfPath:pdf});assert.equal(current.comments.length,1);
 await annotationOperation('undo',{pdfPath:pdf,revision:current.revision});
 current=await annotationOperation('list',{pdfPath:pdf});assert.equal(current.comments.length,0);
 await annotationOperation('redo',{pdfPath:pdf,revision:current.revision});
 assert.equal((await annotationOperation('list',{pdfPath:pdf})).comments[0].comment,'undo this');
});
test.after(async()=>rm(root,{recursive:true,force:true}));
