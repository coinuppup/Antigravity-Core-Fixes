import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import {readFileSync} from 'node:fs';
const root=new URL('../',import.meta.url).pathname;
const hostSource=readFileSync(root+'core/agent_composer.js','utf8');
const clientSource=readFileSync(root+'plugin/sidecars/panel/research-client.js','utf8');
const tick=()=>new Promise(resolve=>setImmediate(resolve));
function host({encoded=false}={}){
 const listeners=new Map(),frames=new Map(),replies=[];let next=0,drops=0,visible=true;
 class Textarea{get value(){return this._value||'';}set value(value){this._value=value;}}
 const location={pathname:'/c/a'};
 let state={root:{type:'root',children:[{type:'paragraph',children:[{type:'text',text:'draft'}]},{type:'contextScopeItemMention',file:{absoluteUri:'file:///old'}}]}};
 const editor={getEditorState:()=>({toJSON:()=>structuredClone(state)}),parseEditorState:JSON.parse,setEditorState:value=>{state=value;}};
 const element={__lexicalEditor:editor,getBoundingClientRect:()=>({width:visible?100:0,height:100}),getAttribute:()=>null,focus(){},dispatchEvent(event){drops++;const uri=JSON.parse(event.dataTransfer.data['application/context-scope-item-cider']).file.absoluteUri;state.root.children.push(encoded?{trigger:'@',value:'contextScopeItemMention',type:'contextScopeItemMention',version:1,data:{data:JSON.stringify({file:{absoluteUri:uri}})}}:{type:'contextScopeItemMention',file:{absoluteUri:uri}});}};
 const source={postMessage:(data,origin)=>replies.push({data,origin})};
 const frame={contentWindow:source,src:'plugin://antigravity-core-fixes-panel--abc/view'};
 const document={querySelectorAll:selector=>selector==='iframe'?[frame]:[element],querySelector:()=>null,hasFocus:()=>true};
 const window={__antigravityToolkitCore:{pathToCanonicalFileUri:path=>'file://'+path}};
 const context={window,document,location,URL,HTMLTextAreaElement:Textarea,Event:class{},DragEvent:class{constructor(type,options){Object.assign(this,{type},options);}},DataTransfer:class{data={};setData(key,value){this.data[key]=value;}},requestAnimationFrame:fn=>{frames.set(++next,fn);return next;},cancelAnimationFrame:id=>frames.delete(id),addEventListener:(name,fn)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener:(name,fn)=>listeners.get(name)?.delete(fn)};
 vm.createContext(context);const load=()=>vm.runInContext(hostSource,context);load();
 const flush=async()=>{for(let i=0;i<12;i++){await tick();const batch=[...frames.values()];frames.clear();for(const fn of batch)fn();}};
 const message=(payload,id='r',origin='plugin://antigravity-core-fixes-panel--abc',sender=source)=>{for(const fn of listeners.get('message')||[])void fn({data:{type:'agcf-agent-context-request',requestId:id,payload},source:sender,origin});};
 return {window,element,location,listeners,replies,source,frame,load,flush,message,get state(){return state;},get drops(){return drops;},textarea(){delete element.__lexicalEditor;Object.setPrototypeOf(element,Textarea.prototype);element.value='existing draft';element.innerText='';element.dispatchEvent=()=>{};return element;},hide(){visible=false;},show(){visible=true;}};
}
test('native references serialize concurrent requests, retain draft and dedupe exact URI',async()=>{
 const h=host();h.message({hostAction:'reference',path:'/new'});h.message({hostAction:'reference',path:'/new'});await h.flush();
 assert.equal(h.drops,1);assert.equal(h.replies.length,2);assert.ok(h.replies.every(x=>x.data.ok));assert.equal(h.state.root.children[0].children[0].text,'draft');assert.equal(h.state.root.children[1].file.absoluteUri,'file:///old');
 h.message({hostAction:'reference',path:'/new'},'other');await h.flush();assert.equal(h.drops,1);
});
test('confirmation requires URI inside the matching mention, rejects wrong origin and supports opaque origin reply',async()=>{
 const h=host();h.element.dispatchEvent=()=>{};h.state.root.children.push({type:'paragraph',children:[{type:'text',text:'file:///new'}]});
 h.message({hostAction:'reference',path:'/new'},'x','https://hostile.test');await h.flush();assert.equal(h.replies.length,0);
 h.message({hostAction:'reference',path:'/new'},'y','null');await h.flush();assert.equal(h.replies[0].data.ok,false);assert.equal(h.replies[0].origin,'*');
});
test('text requests preserve native draft, coalesce and survive adapter reinjection',async()=>{
 const h=host(),request={conversationId:'a',text:'context',requestId:'text'};
 const a=h.window.__agcfAgentComposer.insert(request),b=h.window.__agcfAgentComposer.insert(request);await h.flush();assert.equal((await a).ok,true);assert.equal((await b).ok,true);assert.equal(h.state.root.children.length,3);assert.equal(h.state.root.children[1].type,'contextScopeItemMention');
 h.load();assert.equal((await h.window.__agcfAgentComposer.insert(request)).ok,true);assert.equal(h.state.root.children.length,3);
 h.location.pathname='/c/b';assert.equal((await h.window.__agcfAgentComposer.insert(request)).ok,false);
});
test('switch while restoring or confirming editor fails without writing into new chat',async()=>{
 const h=host();h.hide();const p=h.window.__agcfAgentComposer.insert({conversationId:'a',text:'quote',requestId:'switch'});await tick();h.location.pathname='/c/b';h.show();await h.flush();assert.equal((await p).ok,false);assert.equal(h.state.root.children.length,2);
 const j=host();j.message({hostAction:'reference',path:'/new'});await tick();j.location.pathname='/c/b';await j.flush();assert.equal(j.replies[0].data.ok,false);
});
test('cleanup removes events, settles frame wait and prevents subsequent mutations',async()=>{
 const h=host();h.hide();const p=h.window.__agcfAgentComposer.insert({conversationId:'a',text:'quote',requestId:'unload'});await tick();h.window.__agcfAgentComposerCleanup();await h.flush();assert.equal((await p).ok,false);assert.equal(h.listeners.get('message').size,0);assert.equal(h.window.__agcfAgentComposer,undefined);assert.equal(h.state.root.children.length,2);
});
function client(protocol='plugin:'){
 const listeners=new Map(),timers=new Map(),sent=[];let next=0;
 const parent={postMessage:(data,origin)=>sent.push({data,origin})};Object.defineProperty(parent,'location',{get(){throw Error('cross origin');}});
 const window={sidecar:{fetch:async(input,options)=>{sent.push({input,body:JSON.parse(options.body)});return new Response(JSON.stringify({json:{ok:true,mode:'referenced'}}));},conversationId:'a'}};
 const context={window,parent,location:{search:'',protocol,href:'plugin://antigravity-core-fixes-panel--abc/view',origin:'null'},document:{referrer:'https://127.0.0.1:444/c/a'},URL,URLSearchParams,Response,localStorage:{},crypto:{randomUUID:()=>String(++next)},setTimeout:fn=>{timers.set(++next,fn);return next;},clearTimeout:id=>timers.delete(id),addEventListener:(name,fn)=>{if(!listeners.has(name))listeners.set(name,new Set());listeners.get(name).add(fn);},removeEventListener:(name,fn)=>listeners.get(name)?.delete(fn)};
 vm.runInNewContext(clientSource,context);
 const reply=(data,origin='https://127.0.0.1:444',source=parent)=>{for(const fn of listeners.get('message')||[])fn({data:{type:'agcf-agent-context-result',...data},origin,source});};
 return {window,sent,timers,listeners,reply};
}
test('cross-origin client pins parent origin, coalesces requests and validates result mode',async()=>{
 const c=client();const p=c.window.__agcfSendToAgent({hostAction:'reference',path:'/a'}),q=c.window.__agcfSendToAgent({hostAction:'reference',path:'/a'});assert.equal(p,q);assert.equal(c.sent.length,1);assert.equal(c.sent[0].origin,'https://127.0.0.1:444');
 const id=c.sent[0].data.requestId;c.reply({requestId:id,ok:true,mode:'referenced'},'https://evil');assert.equal(c.timers.size,1);c.reply({requestId:id,ok:true,mode:'inserted'});await assert.rejects(p,/尚未送入/);
 const retry=c.window.__agcfSendToAgent({hostAction:'reference',path:'/a'});assert.equal(c.sent[1].data.requestId,id);c.reply({requestId:id,ok:true,mode:'referenced'});assert.equal((await retry).mode,'referenced');
});
test('client timeout preserves retry identity; cleanup rejects pending requests and clears events/timers',async()=>{
 const c=client(),payload={text:'quote'};const p=c.window.__agcfSendToAgent(payload);const rejected=assert.rejects(p,/尚未确认/);const [timer,fire]=[...c.timers.entries()][0];c.timers.delete(timer);fire();await rejected;
 const q=c.window.__agcfSendToAgent(payload);assert.equal(c.sent[0].data.requestId,c.sent[1].data.requestId);const unloaded=assert.rejects(q,/卸载/);c.window.__agcfAgentClientCleanup();await unloaded;assert.equal(c.listeners.get('message').size,0);assert.equal(c.timers.size,0);
 assert.equal(c.window.__agcfSendToAgent,undefined);
});

test('textarea uses value for both draft append and confirmation',async()=>{
 const h=host(),element=h.textarea();const p=h.window.__agcfAgentComposer.insert({conversationId:'a',text:'quote',requestId:'textarea'});await h.flush();assert.equal((await p).ok,true);assert.equal(element.value,'existing draft\n\nquote');
});
test('typing during confirmation retains the mutation receipt and retry does not duplicate',async()=>{
 const h=host(),request={conversationId:'a',text:'quote',requestId:'typing'};const p=h.window.__agcfAgentComposer.insert(request);await tick();h.state.root.children.push({type:'paragraph',children:[{type:'text',text:'typed later'}]});await h.flush();assert.equal((await p).ok,false);
 const q=h.window.__agcfAgentComposer.insert(request);await h.flush();assert.equal((await q).ok,false);assert.equal(h.state.root.children.filter(x=>x.children?.some(c=>c.text==='quote')).length,1);
});
test('stale panel conversation is rejected for both text and native references',async()=>{
 const h=host();h.message({conversationId:'old',hostAction:'reference',path:'/new'});await h.flush();assert.equal(h.replies[0].data.ok,false);assert.equal(h.drops,0);
 h.message({conversationId:'old',text:'quote'},'stale-text');await h.flush();assert.equal(h.replies[1].data.ok,false);assert.equal(h.state.root.children.length,2);
});
test('native failed drop can recover and request ID cannot be reused for changed content',async()=>{
 const h=host(),drop=h.element.dispatchEvent;h.element.dispatchEvent=()=>{};h.message({hostAction:'reference',path:'/new'});await h.flush();assert.equal(h.replies[0].data.ok,false);
 h.element.dispatchEvent=drop;h.message({hostAction:'reference',path:'/new'});await h.flush();assert.equal(h.replies[1].data.ok,true);assert.equal(h.drops,1);
 h.message({hostAction:'reference',path:'/different'});await h.flush();assert.equal(h.replies[2].data.ok,false);assert.equal(h.drops,1);
});

test('HTTP window host action uses research RPC with bound conversation and server acknowledgment',async()=>{
 const c=client('http:');const out=await c.window.__agcfHostAction('reference',{path:'/paper'});assert.equal(out.mode,'referenced');assert.equal(c.sent.length,1);assert.equal(c.sent[0].input,'/research/rpc');assert.equal(c.sent[0].body.route,'/api/host/action');assert.equal(c.sent[0].body.conversationId,'a');assert.equal(c.sent[0].body.data.conversationId,'a');assert.equal(c.sent[0].body.data.hostAction,'reference');
 c.window.__agcfAgentClientCleanup();
});
test('host actions require actual native open and folder confirmation from the bound host',async()=>{
 const h=host();let activePath='/old',opened=0;h.window.__antigravityActiveFilePath=()=>activePath;h.window.__agcfOpenNativePath=()=>{opened++;activePath='/paper';};
 let p=h.window.__agcfAgentComposer.hostAction({hostAction:'native',path:'/paper',conversationId:'a',requestId:'open'});await h.flush();assert.equal((await p).mode,'opened');assert.equal(opened,1);
 h.window.antigravityFS={chooseNavigationFolder:async()=>null};p=h.window.__agcfAgentComposer.hostAction({hostAction:'folder',conversationId:'a',requestId:'folder'});await h.flush();assert.equal((await p).ok,false);
 h.window.antigravityFS.chooseNavigationFolder=async()=>'/selected';p=h.window.__agcfAgentComposer.hostAction({hostAction:'folder',conversationId:'a',requestId:'folder'});await h.flush();assert.equal((await p).path,'/selected');
 p=h.window.__agcfAgentComposer.hostAction({hostAction:'focus',conversationId:'a',requestId:'focus'});await h.flush();assert.equal((await p).mode,'focused');
 const j=host();j.window.__agcfOpenNativePath=()=>{};p=j.window.__agcfAgentComposer.hostAction({hostAction:'native',path:'/paper',conversationId:'a',requestId:'unconfirmed'});for(let i=0;i<12;i++)await j.flush();assert.equal((await p).ok,false);
});

test('actual host JSON-string context data is matched within the specific mention and not duplicated',async()=>{const h=host({encoded:true});h.message({hostAction:'reference',path:'/new'});await h.flush();assert.equal(h.replies[0].data.ok,true);h.message({hostAction:'reference',path:'/new'},'retry');await h.flush();assert.equal(h.drops,1);assert.equal(h.replies.at(-1).data.mode,'referenced');});
