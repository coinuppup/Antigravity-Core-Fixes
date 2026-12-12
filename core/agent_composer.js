/* Plugin-owned adapter. Uses the host editor API; never submits a message. */
(() => {
 window.__agcfAgentComposerCleanup?.();
 let active=true,lane=Promise.resolve();
 const visible=element=>!!element&&element.getBoundingClientRect().width>0&&element.getBoundingClientRect().height>0;
 const find=()=>[...document.querySelectorAll('[data-testid="agent-input-box"] [contenteditable="true"],[data-lexical-editor="true"][contenteditable="true"],[id="antigravity.agentSidePanelInputBox"] [contenteditable="true"],textarea[aria-label="Message input"]')].find(visible);
 const getConversation=()=>location.pathname.match(/\/c\/([^/]+)/)?.[1]||'';
 // Keep receipts across adapter reinjection, including uncertain mutations.
 const requests=window.__agcfAgentComposerRequests ||= new Map();
 const textOf=node=>typeof node.text==='string'?node.text:(node.children||[]).map(textOf).join(node.type==='root'?'\n':'');
 const waiters=new Set();
 const waitFrame=()=>new Promise(resolve=>{let first,second;const done=()=>{cancelAnimationFrame(first);cancelAnimationFrame(second);waiters.delete(done);resolve();};waiters.add(done);first=requestAnimationFrame(()=>{second=requestAnimationFrame(done);});});
 const check=(conversationId,element)=>{
  if(!active)throw Error('Agent 连接已卸载，请重试。');
  if(!conversationId||getConversation()!==conversationId)throw Error('当前对话已切换，请重新发送。');
  if(element&&find()!==element)throw Error('Agent 输入框已更换，请重试。');
 };
 const remember=(key,entry)=>{requests.set(key,entry);if(requests.size>256)for(const [id,value] of requests){if(!value.pending){requests.delete(id);break;}}};
 const run=(key,signature,operation)=>{
  const old=requests.get(key);
  if(old){if(old.signature!==signature)return Promise.resolve({ok:false,error:'请求编号对应的内容已变化，请重新操作。'});if(old.pending)return old.pending;if(old.result)return Promise.resolve(old.result);}
  const entry=old||{signature};
  const task=lane.catch(()=>{}).then(()=>operation(entry)).catch(error=>({ok:false,error:error.message||'操作未完成，请重试。'})).then(result=>{if(result.ok)entry.result=result;return result;}).finally(()=>{delete entry.pending;if(!entry.result&&!entry.attempt&&requests.get(key)===entry)requests.delete(key);});
  entry.pending=task;remember(key,entry);lane=task;return task;
 };
 const normalize=value=>value.replace(/\r\n/g,'\n').replace(/\u00a0/g,' ');
 const composer={
  state(){return {conversationId:getConversation(),ready:active&&!!find(),focused:document.hasFocus()};},
  insert({conversationId,text,requestId}){
   if(typeof text!=='string'||!text.trim()||text.length>64000||typeof requestId!=='string'||!requestId)return Promise.resolve({ok:false,error:'引用内容或请求编号无效。'});
   try{check(conversationId);}catch(error){return Promise.resolve({ok:false,error:error.message});}
   return run(JSON.stringify([conversationId,'text',requestId]),text,async entry=>{
    check(conversationId);
    let element=find();
    if(!element){const restore=document.querySelector('[data-testid="toggle-maximize-pane"]');if(restore&&restore.getAttribute('aria-label')!=='Maximize Pane')restore.click();await waitFrame();check(conversationId);element=find();}
    if(!element)throw Error('请先展开主 Agent 输入框，再重试。');
    if(element.getAttribute('aria-disabled')==='true'||element.disabled||element.readOnly)throw Error('Agent 输入框暂不可编辑，请稍后重试。');
    const editor=element.__lexicalEditor;
    const read=()=>editor?.getEditorState?textOf(editor.getEditorState().toJSON().root):(element.value??element.innerText??'');
    const before=read();
    if(entry.attempt){
     if(entry.attempt.element!==element)throw Error('输入框已更换，先前引用结果需要人工确认。');
     if(normalize(before)===normalize(entry.attempt.expected))return {ok:true,mode:'inserted'};
     if(before!==entry.attempt.before)throw Error('输入框已变化，先前引用结果需要人工确认。');
    }
    check(conversationId,element);
    let expected;
    if(editor?.getEditorState&&editor?.parseEditorState&&editor?.setEditorState){
     const state=JSON.parse(JSON.stringify(editor.getEditorState().toJSON()));
     const paragraphs=text.split(/\r?\n/).map(line=>({children:line?[{detail:0,format:0,mode:'normal',style:'',text:line,type:'text',version:1}]:[],direction:null,format:'',indent:0,type:'paragraph',version:1,textFormat:0,textStyle:''}));
     state.root.children.push(...paragraphs);expected=textOf(state.root);
     entry.attempt={element,before,expected};
     editor.setEditorState(editor.parseEditorState(JSON.stringify(state)),{tag:'core-fixes-context'});
    }else if(element instanceof HTMLTextAreaElement){
     expected=before+(before?'\n\n':'')+text;entry.attempt={element,before,expected};
     Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(element,expected);element.dispatchEvent(new Event('input',{bubbles:true}));
    }else if(element.isContentEditable){
     // Let the host editor handle the native input event, preserving its own rich nodes.
     element.focus();
     const range=document.createRange();range.selectNodeContents(element);range.collapse(false);
     const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
     const inserted=document.execCommand('insertText',false,(before?'\n\n':'')+text);
     expected=read();
     if(!inserted||normalize(expected)===normalize(before)||!normalize(expected).includes(normalize(text)))
      throw Error('主 Agent 输入框未接收引用；请重试或复制引用。');
     entry.attempt={element,before,expected};
    }else{
     throw Error('当前编辑器不支持安全追加引用；请复制引用后粘贴到主 Agent 输入框。');
    }
    await waitFrame();check(conversationId,element);
    if(normalize(read())!==normalize(expected))throw Error('引用未通过输入框确认，请重试。');
    element.focus();return {ok:true,mode:'inserted'};
   });
  },
 };
 window.__agcfAgentComposer=composer;
 const hasReference=(node,uri)=>{
  if(!node||typeof node!=='object')return false;
  const contains=(value,depth=0)=>{
   if(value===uri)return true;if(depth>12)return false;
   if(typeof value==='string'&&value.length<=16384&&/^[{[]/.test(value.trim())){try{return contains(JSON.parse(value),depth+1);}catch{return false;}}
   return !!value&&typeof value==='object'&&Object.values(value).some(item=>contains(item,depth+1));
  };
  return node.type==='contextScopeItemMention'&&[node.data,node.file,node.folder,node.contextScopeItem].some(value=>contains(value))||(node.children||[]).some(child=>hasReference(child,uri));
 };
 composer.hostAction=(payload={})=>{
  const {hostAction:action,conversationId,requestId}=payload;
  try{check(conversationId);}catch(error){return Promise.resolve({ok:false,error:error.message});}
  if(!['native','reference','folder','focus'].includes(action)||typeof requestId!=='string'||!requestId)return Promise.resolve({ok:false,error:'宿主操作或请求编号无效。'});
   return run(JSON.stringify([conversationId,action,requestId]),JSON.stringify(payload),async()=>{
   check(conversationId);
   if(action==='focus'){
    let element=find();
    if(!element){const restore=document.querySelector('[data-testid="toggle-maximize-pane"]');if(restore&&restore.getAttribute('aria-label')!=='Maximize Pane')restore.click();await waitFrame();check(conversationId);element=find();}
    if(!element)throw Error('请先展开主 Agent 输入框。');
    element.focus();return {ok:true,mode:'focused'};
   }
   if(action==='native'){
    if(typeof payload.path!=='string')throw Error('请选择文件。');
    const open=window.__agcfOpenNativePath;if(!open)throw Error('原生查看入口尚未就绪，请重载插件。');
    const uri=window.__antigravityToolkitCore?.pathToCanonicalFileUri?.(payload.path);
    if(!uri)throw Error('文件路径无效。');
    await open(payload.path);
    for(let i=0;i<60;i++){
     check(conversationId);
     const path=window.__antigravityActiveFilePath?.();
     if(path&&window.__antigravityToolkitCore.pathToCanonicalFileUri(path)===uri)return {ok:true,mode:'opened'};
     await waitFrame();
    }
    throw Error('宿主尚未确认文件已打开，请检查原生视图后重试。');
   }
   if(action==='folder'){const path=await window.antigravityFS.chooseNavigationFolder();check(conversationId);if(!path)throw Error('已取消选择目录。');return {ok:true,mode:'selected',path};}
   if(action!=='reference')throw Error('未知的宿主操作。');
   check(conversationId);
   const element=find(),editor=element?.__lexicalEditor;
   if(!editor)throw Error('请先打开对话并展开主输入框。');
   if(element.getAttribute('aria-disabled')==='true'||element.disabled||element.readOnly)throw Error('Agent 输入框暂不可编辑，请稍后重试。');
   const uri=window.__antigravityToolkitCore?.pathToCanonicalFileUri?.(payload.path);
   if(!uri)throw Error('文件路径无效。');
   const confirmed=()=>hasReference(editor.getEditorState().toJSON().root,uri);
   if(!confirmed()){
    check(conversationId,element);
    const data=new DataTransfer();data.setData('application/context-scope-item-cider',JSON.stringify({file:{absoluteUri:uri}}));data.setData('ResourceURLs',JSON.stringify([uri]));data.setData('text/uri-list',uri);data.setData('text/plain',uri);
    element.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:data}));await waitFrame();
   }
   check(conversationId,element);
   if(!confirmed())throw Error('原生文件引用尚未确认，请重试。');
   element.focus();return {ok:true,mode:'referenced'};
  });
 };
 const onMessage=async event=>{
  if(!active||event.data?.type!=='agcf-agent-context-request'||typeof event.data.requestId!=='string'||!event.data.requestId)return;
  const frame=[...document.querySelectorAll('iframe')].find(frame=>{
   if(frame.contentWindow!==event.source)return false;
   try{const url=new URL(frame.src);if(url.protocol!=='plugin:'||!url.hostname.startsWith('antigravity-core-fixes-panel--'))return false;return event.origin===(url.origin==='null'?'plugin://'+url.host:url.origin)||url.origin==='null'&&event.origin==='null';}catch{return false;}
  });
  if(!frame)return;
  const payload=event.data.payload||{},action=payload.hostAction,conversationId=getConversation();
  let result;
  if(payload.conversationId&&payload.conversationId!==conversationId){result={ok:false,error:'当前对话已切换，请重新发送。'};}else if(!action){
   try{check(conversationId);result=await window.antigravityFS.sendToAgent({...payload,conversationId,requestId:event.data.requestId});}catch(error){result={ok:false,error:error.message};}
  }else result=await composer.hostAction({...payload,conversationId,requestId:event.data.requestId});
  if(active&&frame.contentWindow===event.source)event.source.postMessage({type:'agcf-agent-context-result',requestId:event.data.requestId,...result},event.origin==='null'?'*':event.origin);
 };
 addEventListener('message',onMessage);
 const cleanup=()=>{active=false;removeEventListener('message',onMessage);removeEventListener('pagehide',cleanup);for(const done of [...waiters])done();if(window.__agcfAgentComposer===composer)delete window.__agcfAgentComposer;if(window.__agcfAgentComposerCleanup===cleanup)delete window.__agcfAgentComposerCleanup;};
 addEventListener('pagehide',cleanup);window.__agcfAgentComposerCleanup=cleanup;
})();
