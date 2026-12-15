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
 const renderedText=value=>normalize(value).replace(/[ \t]*\n(?:[ \t]*\n)*/g,'\n').replace(/^\n|\n$/g,'');
 const matchesAttempt=(value,attempt)=>attempt.native
  ?renderedText(value)===renderedText(attempt.expected)
  :normalize(value)===normalize(attempt.expected);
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
     if(matchesAttempt(before,entry.attempt))return {ok:true,mode:'inserted'};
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
     const appended=(before?'\n\n':'')+text;
     expected=before+appended;
     entry.attempt={element,before,expected,native:true};
     document.execCommand('insertText',false,appended);
    }else{
     throw Error('当前编辑器不支持安全追加引用；请复制引用后粘贴到主 Agent 输入框。');
    }
    // Native input can be reflected after the host reconciles its editable nodes.
    const frames=entry.attempt.native?6:1;
    for(let i=0;i<frames;i++){
     await waitFrame();check(conversationId,element);
     if(matchesAttempt(read(),entry.attempt)){
      element.focus();return {ok:true,mode:'inserted'};
     }
    }
    throw Error('主 Agent 输入框尚未确认收到引用。请检查草稿后再重试。');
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
 function pluginFrameForMessage(event){
  return [...document.querySelectorAll('iframe')].find(frame=>{
   if(frame.contentWindow!==event.source)return false;
   try{
    const url=new URL(frame.src);
    if(url.protocol!=='plugin:'||!url.hostname.startsWith('antigravity-core-fixes-panel--'))return false;
    return event.origin===(url.origin==='null'?'plugin://'+url.host:url.origin)||url.origin==='null'&&event.origin==='null';
   }catch{return false;}
  });
 }

 const referenceMime='application/x-agcf-navigation-reference';
 let navigationDrag;
 const clearNavigationDrag=()=>{navigationDrag=null;};
 function receiveDrag(event,frame){
  const data=event.data;
  if(data.type==='agcf-navigation-drag-end'){
   if(navigationDrag?.source===event.source&&navigationDrag.id===data.id)clearNavigationDrag();
   return;
  }
  const {reference,text,uri,id,conversationId}=data;
  const current=getConversation();
  if(!current||conversationId&&conversationId!==current||!/^[-a-f0-9]{36}$/i.test(id||''))return;
  const path=reference?.path;
  if(typeof path!=='string'||path.length>4096||!/^(?:\/|[a-z]:[\\/]|\\\\)/i.test(path)||path.includes('\0'))return;
  if(typeof text!=='string'||text.length>8192||typeof uri!=='string'||!uri.startsWith('file:')||uri.length>8192)return;
  const label=typeof reference.label==='string'?reference.label.slice(0,2048):'';
  const line=Number.isSafeInteger(reference.line)&&reference.line>0?reference.line:0;
  const page=Number.isSafeInteger(reference.page)&&reference.page>0?reference.page:0;
  navigationDrag={source:event.source,frame,id,path,label,line,page,text,uri,conversationId:current,expires:Date.now()+60000};
 }
 function activeNavigationDrag(event){
  const drag=navigationDrag;
  if(!event.isTrusted||!drag)return null;
  if(!drag.frame.isConnected||drag.frame.contentWindow!==drag.source||Date.now()>drag.expires||getConversation()!==drag.conversationId){
   clearNavigationDrag();
   return null;
  }
  return drag;
 }
 function dropEditor(event){
  const editor=find();
  const target=editor?.closest('[data-testid="agent-input-box"],[id="antigravity.agentSidePanelInputBox"]')||editor;
  return target&&event.composedPath().includes(target)?editor:null;
 }
 function onReferenceDragOver(event){
  const drag=activeNavigationDrag(event);
  if(!drag||!dropEditor(event)||!event.dataTransfer)return;
  const types=Array.from(event.dataTransfer.types);
  if(types.length&&!types.some(type=>[referenceMime,'text/plain','text/uri-list'].includes(type)))return;
  drag.hoveredAt=Date.now();
  event.preventDefault();
  event.dataTransfer.dropEffect='copy';
 }
 async function onReferenceDrop(event){
  const drag=activeNavigationDrag(event);
  if(!drag)return;
  clearNavigationDrag();
  const transfer=event.dataTransfer;
  if(!dropEditor(event)||!transfer)return;
  // Chromium can remove custom data when moving from a plugin frame to its host.
  const id=transfer.getData(referenceMime);
  const text=transfer.getData('text/plain').trim();
  const uri=transfer.getData('text/uri-list').trim();
  if(id&&id!==drag.id)return;
  if(!id&&(text||uri)&&text!==drag.text.trim()&&uri!==drag.uri)return;
  if(!id&&!text&&!uri&&(transfer.files.length||!drag.hoveredAt||Date.now()-drag.hoveredAt>1200))return;
  event.preventDefault();
  event.stopImmediatePropagation();
  const {path,label,line,page,conversationId}=drag;
  try{
   const payload={path,conversationId,requestId:drag.id};
   const result=label||line||page
     ? await window.antigravityFS.sendToAgent({...payload,selectedText:label,startLine:line,page})
     : await composer.hostAction({...payload,hostAction:'reference'});
   if(!result.ok)throw Error(result.error||'文件未加入主对话草稿。');
  }catch(error){window.__antigravityToolkitCore?.showToast?.(error.message);}
 }
 addEventListener('dragover',onReferenceDragOver,true);
 addEventListener('drop',onReferenceDrop,true);
 addEventListener('pointerdown',clearNavigationDrag,true);
 const onMessage=async event=>{
  if(!active)return;
  const kind=event.data?.type;
  if(kind==='agcf-navigation-drag-start'||kind==='agcf-navigation-drag-end'){
   const frame=pluginFrameForMessage(event);
   if(frame)receiveDrag(event,frame);
   return;
  }
  if(kind!=='agcf-agent-context-request'||typeof event.data.requestId!=='string'||!event.data.requestId)return;
  const frame=pluginFrameForMessage(event);
  if(!frame)return;
  const payload=event.data.payload||{},action=payload.hostAction,conversationId=getConversation();
  let result;
  if(payload.conversationId&&payload.conversationId!==conversationId){result={ok:false,error:'当前对话已切换，请重新发送。'};}else if(!action){
   try{check(conversationId);result=await window.antigravityFS.sendToAgent({...payload,conversationId,requestId:event.data.requestId});}catch(error){result={ok:false,error:error.message};}
  }else result=await composer.hostAction({...payload,conversationId,requestId:event.data.requestId});
  if(active&&frame.contentWindow===event.source)event.source.postMessage({type:'agcf-agent-context-result',requestId:event.data.requestId,...result},event.origin==='null'?'*':event.origin);
 };
 addEventListener('message',onMessage);
 const cleanup=()=>{active=false;clearNavigationDrag();removeEventListener('dragover',onReferenceDragOver,true);removeEventListener('drop',onReferenceDrop,true);removeEventListener('pointerdown',clearNavigationDrag,true);removeEventListener('message',onMessage);removeEventListener('pagehide',cleanup);for(const done of [...waiters])done();if(window.__agcfAgentComposer===composer)delete window.__agcfAgentComposer;if(window.__agcfAgentComposerCleanup===cleanup)delete window.__agcfAgentComposerCleanup;};
 addEventListener('pagehide',cleanup);window.__agcfAgentComposerCleanup=cleanup;
})();
