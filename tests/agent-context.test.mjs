import test from 'node:test';
import assert from 'node:assert/strict';
import {configureAgentDelivery,sendAgentContext,formatAgentContext} from '../plugin/sidecars/panel/agent-context.mjs';
test('Agent quotes preserve Windows and macOS paths, pages and source selection',()=>{
 const mac=formatAgentContext({path:'/tmp/论文 #1.pdf',page:4,selectedText:'chosen text'});assert.match(mac,/页码：4/);assert.ok(mac.includes('file:///tmp/'));assert.ok(mac.includes('%23'));assert.ok(mac.includes('> chosen text'));
 const win=formatAgentContext({path:'C:\\papers\\source.tex',startLine:12,endLine:14,selectedText:'source'});assert.ok(win.includes('file:///C:/papers/source.tex#L12'));assert.match(win,/行号：12-14/);
});
test('Agent delivery requires acknowledgment, retries failure and deduplicates per conversation',async()=>{
 let calls=0;configureAgentDelivery(async()=>{calls++;return {ok:false,error:'editor unavailable'};});
 const input={text:'selected context',requestId:'same-request'};
 await assert.rejects(sendAgentContext(input,'chat-a'),/editor unavailable/);
 configureAgentDelivery(async()=>{calls++;await new Promise(resolve=>setTimeout(resolve,5));return {ok:true,mode:'inserted'};});
 const results=await Promise.all([sendAgentContext(input,'chat-a'),sendAgentContext(input,'chat-a')]);assert.equal(calls,2);assert.equal(results[0].mode,'inserted');
 await sendAgentContext(input,'chat-a');assert.equal(calls,2);
 await sendAgentContext(input,'chat-b');assert.equal(calls,3);
 await assert.rejects(sendAgentContext(input,''),/打开一个对话/);
 configureAgentDelivery(null);
});

test('Agent rejects stale conversation and conflicting request contents',async()=>{
 let calls=0,release;configureAgentDelivery(()=>{calls++;return new Promise(resolve=>{release=resolve;});});
 await assert.rejects(sendAgentContext({text:'quote',conversationId:'old',requestId:'stale'},'new'),/对话已切换/);assert.equal(calls,0);
 const p=sendAgentContext({text:'quote',requestId:'collision'},'identity');await new Promise(resolve=>setImmediate(resolve));
 await assert.rejects(sendAgentContext({text:'different',requestId:'collision'},'identity'),/内容已变化/);assert.equal(calls,1);
 release({ok:true,mode:'inserted'});await p;
 await assert.rejects(sendAgentContext({text:'different',requestId:'collision'},'identity'),/内容已变化/);configureAgentDelivery(null);
});
test('Agent serializes distinct requests after a delivery failure',async()=>{
 let active=0,max=0,calls=0;configureAgentDelivery(async()=>{active++;max=Math.max(active,max);await new Promise(resolve=>setImmediate(resolve));active--;return ++calls===1?{ok:false,error:'retryable'}:{ok:true,mode:'inserted'};});
 const first=sendAgentContext({text:'one',requestId:'first'},'lane-test'),second=sendAgentContext({text:'two',requestId:'second'},'lane-test');
 await assert.rejects(first,/retryable/);assert.equal((await second).ok,true);assert.equal(max,1);assert.equal(calls,2);configureAgentDelivery(null);
});
