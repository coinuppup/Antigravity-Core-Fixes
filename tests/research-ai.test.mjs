import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,writeFile,rm,stat} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const temp=await mkdtemp(join(tmpdir(),'agcf-ai-'));
process.env.AGCF_ZOTERO_PROFILE=temp;
process.env.AGCF_RESEARCH_DATA_DIR=join(temp,'state');
const {researchRpc}=await import('../plugin/sidecars/panel/research-api.mjs');
const {runRenderPdfPageTool}=await import('../plugin/sidecars/panel/research/pdf/ai_chat.mjs');
const {PDFDocument,StandardFonts}=await import('../plugin/sidecars/panel/node_modules/pdf-lib/cjs/index.js');
const pdfPath=join(temp,'study.pdf');
const doc=await PDFDocument.create();const page=doc.addPage();const font=await doc.embedFont(StandardFonts.Helvetica);page.drawText('Measured result is 42 MPa.',{x:40,y:700,font});await writeFile(pdfPath,await doc.save());
let received,toolMode=false;
const server=createServer(async(req,res)=>{
 let body='';for await(const part of req)body+=part;received=JSON.parse(body);
 res.writeHead(200,{'Content-Type':'text/event-stream'});
 if(toolMode&&!received.messages.some(message=>message.role==='tool')){
  const code='import os\nimport matplotlib.pyplot as plt\nplt.plot([0,1],[0,4])\nplt.savefig(os.path.join(os.environ["OUTPUT_DIR"],"comparison.png"))\nprint("analysis result 4")';
  res.write('data: '+JSON.stringify({id:'tool-test',choices:[{index:0,delta:{tool_calls:[{index:0,id:'analysis-call',type:'function',function:{name:'run_python_analysis',arguments:JSON.stringify({description:'Verify plot generation',code})}}]},finish_reason:null}]})+'\n\n');
  res.write('data: '+JSON.stringify({id:'tool-test',choices:[{index:0,delta:{},finish_reason:'tool_calls'}]})+'\n\n');res.end('data: [DONE]\n\n');return;
 }

 res.write('data: '+JSON.stringify({id:'test',choices:[{index:0,delta:{role:'assistant',content:'The paper reports 42 MPa [P.1].'},finish_reason:null}]})+'\n\n');
 res.write('data: '+JSON.stringify({id:'test',choices:[{index:0,delta:{},finish_reason:'stop'}],usage:{prompt_tokens:20,completion_tokens:10,total_tokens:30}})+'\n\n');
 res.end('data: [DONE]\n\n');
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
const api=async(action,data={},method='POST')=>(await researchRpc({route:'/api/ai/'+action,method,data})).json;
test('OpenAI-compatible streaming PDF chat, history, edit/regenerate and export',async()=>{
 await api('config',{activeProfileId:'test',profiles:[{id:'test',label:'Local test',presetId:'openai_compat',protocol:'openai_chat_compat',apiBase:'http://127.0.0.1:'+server.address().port+'/v1',apiKey:'test-only',model:'test-model',maxTokens:1000}],mineru:{autoParseOnChat:false},tools:{enableLiteratureSearch:false,enableRenderPage:true,enablePythonAnalysis:false}});
 const first=await api('chat/start',{pdfPath,text:'What result is measured?',pageRange:'1'});assert.equal(first.ok,true);
 let job;for(let i=0;i<200;i++){job=await api('chat/poll',{jobId:first.jobId},'GET');if(!['running','awaiting_approval'].includes(job.status))break;await new Promise(resolve=>setTimeout(resolve,50));}
 assert.equal(job.status,'done',JSON.stringify(job));assert.match(job.text,/42 MPa/);assert.ok(received.messages.length>0);
 const history=await api('history',{pdfPath},'GET');assert.equal(history.store.sessions[0].messages.length,2);
 const exported=await api('session/export',{pdfPath,sessionId:first.sessionId});assert.equal(exported.ok,true);assert.match(JSON.stringify(exported),/42 MPa/);
 const renamed=await api('session/rename',{pdfPath,sessionId:first.sessionId,title:'Verified study'});assert.equal(renamed.store.sessions[0].title,'Verified study');
 const waitJob=async jobId=>{let result;for(let i=0;i<200;i++){result=await api('chat/poll',{jobId},'GET');if(!['running','awaiting_approval'].includes(result.status))break;await new Promise(resolve=>setTimeout(resolve,25));}assert.equal(result.status,'done',JSON.stringify(result));};
 const regenerated=await api('chat/regenerate',{pdfPath,sessionId:first.sessionId});assert.equal(regenerated.ok,true);await waitJob(regenerated.jobId);
 const edited=await api('chat/edit',{pdfPath,sessionId:first.sessionId,messageId:history.store.sessions[0].messages[0].id,text:'Give the measured value with units.'});assert.equal(edited.ok,true);await waitJob(edited.jobId);
 const changedHistory=await api('history',{pdfPath},'GET');assert.equal(changedHistory.store.sessions[0].messages[0].displayText,'Give the measured value with units.');
 const config=await api('config',{},'GET');assert.notEqual(config.config.profiles[0].apiKey,'test-only');
});
test('document Q&A reads a text file and sends an image as image input',async()=>{
 const markdown=join(temp,'notes.md');await writeFile(markdown,'The calibration value is 17 micrometres.');
 const waitJob=async id=>{let result;for(let i=0;i<200;i++){result=await api('chat/poll',{jobId:id},'GET');if(!['running','awaiting_approval'].includes(result.status))break;await new Promise(resolve=>setTimeout(resolve,20));}assert.equal(result.status,'done',JSON.stringify(result));};
 const textRun=await api('chat/start',{pdfPath:markdown,text:'What is the calibration value?'});assert.equal(textRun.ok,true);await waitJob(textRun.jobId);
 assert.match(JSON.stringify(received.messages),/17 micrometres/);
 const image=join(temp,'diagram.png');await writeFile(image,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScL/nwAAAABJRU5ErkJggg==','base64'));
 const imageRun=await api('chat/start',{pdfPath:image,text:'Describe the image.'});assert.equal(imageRun.ok,true);await waitJob(imageRun.jobId);
 assert.match(JSON.stringify(received.messages),/data:image\/png;base64/);
 const history=await api('history',{pdfPath:markdown},'GET');assert.equal(history.totalPages,1);
});
test('selection translation reuses the model configured in the PDF AI pane',async()=>{
 const {translateSelection}=await import('../plugin/sidecars/panel/pdf-translation.mjs');
 let payload;
 const result=await translateSelection({text:'Measured strength'}, {request:async(url,options)=>{payload=JSON.parse(options.body);return {ok:true,json:async()=>({choices:[{message:{content:'测量强度'}}]})};}});
 assert.equal(payload.model,'test-model');assert.equal(result.translation,'测量强度');
});
test('real PyMuPDF page crop produces a readable local image',async()=>{
 const out=await runRenderPdfPageTool({pdfPath,page:1,dpi:120,cropBox:[0,0,1,0.5]},{dataDir:join(temp,'images')});
 assert.equal(out.ok,true);assert.ok(out.width>100&&out.height>100);assert.ok(out.imageBase64.length>100);
});
test('Python graph analysis waits for approval, runs, and returns the generated plot',async()=>{
 toolMode=true;
 await api('config',{tools:{enablePythonAnalysis:true,pythonApprovalMode:'ask'}});
 const session=await api('session/new',{pdfPath,title:'Analysis approval'});
 const started=await api('chat/start',{pdfPath,sessionId:session.store.activeSessionId,text:'Analyze the chart quantitatively.'});
 let job;
 for(let i=0;i<200;i++){job=await api('chat/poll',{jobId:started.jobId},'GET');if(job.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,25));}
 assert.equal(job.status,'awaiting_approval',JSON.stringify(job));assert.match(job.pendingApproval.code,/comparison.png/);
 await api('chat/approve',{jobId:started.jobId,approvalId:job.pendingApproval.id,approved:true});
 for(let i=0;i<600;i++){job=await api('chat/poll',{jobId:started.jobId},'GET');if(job.status!=='running')break;await new Promise(resolve=>setTimeout(resolve,50));}
 assert.equal(job.status,'done',JSON.stringify(job));assert.ok(job.generatedImages.length>0);toolMode=false;
});
test.after(async()=>{await new Promise(resolve=>server.close(resolve));await rm(temp,{recursive:true,force:true});});
