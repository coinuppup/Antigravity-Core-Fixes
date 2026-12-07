import {test} from 'node:test';
import assert from 'node:assert/strict';
import {translateSelection} from '../plugin/sidecars/panel/pdf-translation.mjs';
const env={AGCF_TRANSLATE_URL:'http://127.0.0.1:1234/v1/chat/completions',AGCF_TRANSLATE_MODEL:'test',AGCF_TRANSLATE_API_KEY:'secret'};
test('selection translation validates input and configuration before sending',async()=>{
 let called=false;const request=async()=>{called=true;};
 for(const text of ['', 'x'.repeat(16001), null])await assert.rejects(translateSelection({text},{env,request}));
 await assert.rejects(translateSelection({text:'paper'},{env:{},request}));assert.equal(called,false);
});
test('translation sends only the selection and keeps credentials out of results',async()=>{
 const result=await translateSelection({text:'Heat transfer',path:'/private/paper.pdf'},{env,request:async(url,options)=>{
 assert.equal(url.href,env.AGCF_TRANSLATE_URL);assert.equal(options.headers.Authorization,'Bearer secret');assert.equal(options.redirect,'error');
 const body=JSON.parse(options.body);assert.equal(body.messages[1].content,'Heat transfer');assert.ok(!options.body.includes('/private'));return {ok:true,json:async()=>({choices:[{message:{content:'传热'}}]})};
 }});assert.deepEqual(result,{translation:'传热'});
});
test('service failures and malformed output are recoverable',async()=>{
 await assert.rejects(translateSelection({text:'x'},{env,request:async()=>({ok:false,status:401})}),/401/);
 await assert.rejects(translateSelection({text:'x'},{env,request:async()=>({ok:true,json:async()=>({})})}),/未返回/);
});
