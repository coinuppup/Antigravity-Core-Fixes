/* Runtime-only native PDF resource adapter. Never writes the host bundle. */
import {readFile} from 'node:fs/promises';
import {resourceURL} from './resources.mjs';
const PREFIX='/workers/agcf-native-wasm/';
const FILES=new Map([['openjpeg.wasm','application/wasm'],['openjpeg_nowasm_fallback.js','application/javascript'],['qcms_bg.wasm','application/wasm']]);
export function repairLoader(source,origin){
 if(!source.includes('resolve(pdfjs);'))return null;
 const factory=`((original)=>({...original,getDocument(input){if(original.version!=='5.3.93')return original.getDocument(input);const options=typeof input==='string'||input instanceof URL?{url:input}:input instanceof ArrayBuffer||ArrayBuffer.isView(input)?{data:input}:{...input};return original.getDocument({...options,wasmUrl:${JSON.stringify(origin+PREFIX)},useWorkerFetch:false});}}))(pdfjs)`;
 return source.replace('resolve(pdfjs);','resolve('+factory+');');
}
export function createNativePdfRepair(renderer,origin,{read=path=>readFile(resourceURL('assets/native-pdfjs-5.3.93/'+path))}={}){
 const metrics={loaderPatched:0,resourcesServed:0,errors:0};let enabled=false;
 async function handle(params){
  const {requestId}=params;try{
   const url=new URL(params.request.url);if(url.origin!==origin){await renderer.send('Fetch.continueRequest',{requestId});return;}
   if(url.pathname==='/workers/pdfjs_loader.mjs'&&params.responseStatusCode===200){
    const result=await renderer.send('Fetch.getResponseBody',{requestId}),source=result.base64Encoded?Buffer.from(result.body,'base64').toString('utf8'):result.body,patched=repairLoader(source,origin);
    if(patched){await renderer.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:'application/javascript'},{name:'Cache-Control',value:'no-store'}],body:Buffer.from(patched).toString('base64')});metrics.loaderPatched++;return;}
   }else if(url.pathname.startsWith(PREFIX)&&FILES.has(url.pathname.slice(PREFIX.length))){const file=url.pathname.slice(PREFIX.length),body=await read(file);await renderer.send('Fetch.fulfillRequest',{requestId,responseCode:200,responseHeaders:[{name:'Content-Type',value:FILES.get(file)},{name:'Cache-Control',value:'no-store'}],body:body.toString('base64')});metrics.resourcesServed++;return;}
  }catch{metrics.errors++;}
  await renderer.send('Fetch.continueRequest',{requestId}).catch(()=>{});
 }
 return {metrics,handle,async enable(){await renderer.send('Fetch.enable',{patterns:[{urlPattern:origin+'/workers/pdfjs_loader.mjs',requestStage:'Response'},{urlPattern:origin+PREFIX+'*',requestStage:'Request'}]});enabled=true;},async dispose(){if(enabled)await renderer.send('Fetch.disable').catch(()=>{});enabled=false;}};
}
