(() => {
  window.__agcfAgentClientCleanup?.();
  let transport=window.sidecar;
  if(!transport)try{transport=parent.sidecar;}catch{}
  if(!transport)throw Error('插件连接尚未就绪，请重试。');
  const original = transport.fetch.bind(transport);
  const scope = new URLSearchParams(location.search);
  const conversationId =
    transport.conversationId || scope.get("conversationId") || "";
  const workspaceKey = (scope.get("workspace") || "")+(scope.has("windowMode")?"|document-window:"+scope.get("source"):"");
  window.__agcfScopedStorage = {
    getItem: (key) =>
      localStorage.getItem(
        ["agcf", conversationId, workspaceKey, key].join(":"),
      ),
    setItem: (key, value) =>
      localStorage.setItem(
        ["agcf", conversationId, workspaceKey, key].join(":"),
        value,
      ),
  };
  // The server always re-discovers the candidates before accepting a choice.
  window.__agcfSyncRequest=async(route,data)=>{
    const response=await window.__agcfResearchFetch(route,{method:'POST',body:JSON.stringify(data)});
    const result=await response.json();
    if(!response.ok||result.error)throw Error(result.error||'同步请求失败。');
    if(!result.choices?.length||data.choice)return result;
    const choice=await new Promise(resolve=>{
      const dialog=document.createElement('dialog');
      dialog.style.cssText='max-width:min(560px,90vw);max-height:75vh;overflow:auto;border:1px solid #8886;border-radius:10px;padding:16px';
      const heading=document.createElement('strong');
      heading.textContent=result.reason;
      dialog.append(heading);
      for(const option of [...result.choices,{label:'取消',id:''}]){
        const button=document.createElement('button');
        button.type='button';
        button.textContent=option.label;
        button.style.cssText='display:block;width:100%;text-align:left;overflow-wrap:anywhere;margin-top:10px;padding:8px;cursor:pointer;color:inherit;background:none;border:1px solid #8886;border-radius:6px';
        button.onclick=()=>dialog.close(option.id);
        dialog.append(button);
      }
      dialog.onclose=()=>{dialog.remove();resolve(dialog.returnValue);};
      document.body.append(dialog);
      dialog.showModal();
    });
    if(!choice)throw Error('已取消定位。');
    return window.__agcfSyncRequest(route,{...data,choice});
  };
  window.__agcfResearchFetch = async (input, options = {}) => {
    const url = new URL(input, location.href);
    if (!url.pathname.startsWith("/api/")) return original(input, options);
    const data = options.body
      ? JSON.parse(options.body)
      : Object.fromEntries(url.searchParams);
    const response = await original("/research/rpc", {
      method: "POST",
      body: JSON.stringify({
        route: url.pathname,
        method: options.method || "GET",
        data,
        conversationId,
        workspaceKey,
      }),
    });
    const out = await response.json();
    if (!response.ok)
      return new Response(JSON.stringify(out), {
        status: response.status,
        headers: { "Content-Type": "application/json" },
      });
    if (out.json !== undefined)
      return new Response(JSON.stringify(out.json), {
        status: out.status || 200,
        headers: { "Content-Type": "application/json" },
      });
    if (
      url.pathname === "/api/wf/html-render" &&
      typeof out.body === "string"
    ) {
      const html = new DOMParser().parseFromString(out.body, "text/html");
      for (const element of html.querySelectorAll("[src],link[href]")) {
        const attribute = element.hasAttribute("src") ? "src" : "href";
        const value = element.getAttribute(attribute);
        if (!value?.startsWith("/api/wf/html-asset?")) continue;
        try {
          const resource = await window.__agcfResearchFetch(value);
          if (!resource.ok) continue;
          const objectUrl = URL.createObjectURL(await resource.blob());
          element.setAttribute(attribute, objectUrl);
          window.addEventListener(
            "pagehide",
            () => URL.revokeObjectURL(objectUrl),
            { once: true },
          );
        } catch {}
      }
      out.body = "<!doctype html>" + html.documentElement.outerHTML;
    }
    return new Response(
      out.base64
        ? Uint8Array.from(atob(out.base64), (c) => c.charCodeAt(0))
        : out.body,
      {
        status: out.status || 200,
        headers: { "Content-Type": out.contentType || "text/plain" },
      },
    );
  };
  const agentPending=new Map(),agentReplies=new Map(),agentRetryIds=new Map();
  let active=true;
  let parentOrigin='';
  try{parentOrigin=location.ancestorOrigins?.[0]||new URL(document.referrer).origin;}catch{}
  if(parentOrigin==='null')parentOrigin='';
  const onAgentMessage=event=>{
    if(!active||event.source!==parent||parentOrigin&&event.origin!==parentOrigin||event.data?.type!=='agcf-agent-context-result')return;
    const pending=agentReplies.get(event.data.requestId);if(!pending)return;
    clearTimeout(pending.timer);agentReplies.delete(event.data.requestId);
    event.data.ok?pending.resolve(event.data):pending.reject(Error(event.data.error||'引用未送达，请重试。'));
  };
  addEventListener('message',onAgentMessage);
  const sendToAgent = (payload={}) => {
    if(!active)return Promise.reject(Error('Agent 连接已卸载，请重试。'));
    let delegate;
    try{if(parent!==window&&parent.location.origin===location.origin)delegate=parent.__agcfSendToAgent;}catch{}
    if(delegate)return delegate(payload);
    payload={...payload,conversationId};
    const signature=JSON.stringify(payload);
    if(agentPending.has(signature))return agentPending.get(signature);
    // Retain IDs after timeout: an acknowledgment may have been lost after insertion.
    const previous=agentRetryIds.get(signature),requestId=previous||crypto.randomUUID();
    agentRetryIds.set(signature,requestId);
    if(agentRetryIds.size>256)for(const key of agentRetryIds.keys()){if(!agentPending.has(key)&&key!==signature){agentRetryIds.delete(key);break;}}
    const task=(async()=>{
      let result;
      if(location.protocol==='plugin:'&&parent!==window){
        result=await new Promise((resolve,reject)=>{
          const timer=setTimeout(()=>{agentReplies.delete(requestId);reject(Error('主 Agent 尚未确认收到引用，请重试。'));},payload.hostAction==='folder'?120000:15000);
          agentReplies.set(requestId,{resolve,reject,timer});
          try{parent.postMessage({type:'agcf-agent-context-request',requestId,payload},parentOrigin||'*');}catch(error){clearTimeout(timer);agentReplies.delete(requestId);reject(error);}
        });
      }else{
        const response=await window.__agcfResearchFetch(payload.hostAction?'/api/host/action':'/api/agent/context',{method:'POST',body:JSON.stringify({...payload,requestId})});
        result=await response.json();if(!response.ok)throw Error(result.error||'主 Agent 未连接，请重试。');
      }
      if(!active)throw Error('Agent 连接已卸载，请重试。');
      const mode=({native:'opened',folder:'selected',reference:'referenced',focus:'focused'})[payload.hostAction]||'inserted';
      if(!result.ok||result.mode!==mode)throw Error(result.error||'内容尚未送入主 Agent，请重试。');
      agentRetryIds.delete(signature);return result;
    })();
    agentPending.set(signature,task);task.finally(()=>agentPending.delete(signature)).catch(()=>{});return task;
  };
  window.__agcfSendToAgent = sendToAgent;
  window.__agcfAddAgentContext=sendToAgent;
  let noticeTimer;
  window.__agcfDeliveryNotice=(message,payload={},failed=false,{transient=false}={})=>{
    clearTimeout(noticeTimer);
    if(!document.body?.append)return;
    let panel=document.getElementById('agcf-delivery-notice');
    if(!panel){
      panel=document.createElement('section');panel.id='agcf-delivery-notice';panel.setAttribute('role','status');panel.setAttribute('aria-live','polite');
      const heading=document.createElement('strong'),detail=document.createElement('p'),buttons=document.createElement('div');
      const retry=document.createElement('button'),copy=document.createElement('button'),focus=document.createElement('button'),close=document.createElement('button');
      retry.type=copy.type=focus.type=close.type='button';retry.textContent='重试';copy.textContent='复制引用';focus.textContent='查看主对话草稿';close.textContent='关闭';
      close.onclick=()=>panel.remove();buttons.append(retry,copy,focus,close);panel.append(heading,detail,buttons);document.body.append(panel);
    }
    panel.toggleAttribute('data-transient',transient);
    if(transient)noticeTimer=setTimeout(()=>{if(!panel.matches(':focus-within'))panel.remove();},6500);
    const [heading,detail,buttons]=panel.children;
    const preview=[payload.path||payload.filePath||'',payload.page?'第 '+payload.page+' 页':'',payload.selectedText||payload.text||''].filter(Boolean).join('\n');
    heading.textContent=failed&&preview?'未确认加入主对话草稿':message;
    detail.textContent=preview?(failed?`${message} 引用内容仍在这里，可重试或复制。`:'请在主 Agent 输入框检查内容，再决定是否发送。'):'';
    buttons.children[0].hidden=!failed||!preview;
    buttons.children[0].onclick=async()=>{buttons.children[0].disabled=true;try{await sendToAgent(payload);window.__agcfDeliveryNotice('已加入主对话草稿，尚未发送',payload);}catch(error){window.__agcfDeliveryNotice(error.message,payload,true);}finally{buttons.children[0].disabled=false;}};
    buttons.children[1].hidden=transient||!preview;
    buttons.children[1].onclick=async()=>{try{await navigator.clipboard.writeText(preview);detail.textContent='引用已复制，可粘贴到主 Agent 输入框。';}catch{detail.textContent='复制失败，请使用重试或手动引用当前文件。';}};
    buttons.children[2].hidden=!preview;
    buttons.children[2].textContent=transient?'查看草稿':'查看主对话草稿';
    buttons.children[2].onclick=async()=>{try{await sendToAgent({hostAction:'focus'});}catch(error){detail.textContent=error.message;}};
  };
  const hostAction=(hostAction,data={})=>sendToAgent({...data,hostAction});
  window.__agcfHostAction=hostAction;
  const referenceMime='application/x-agcf-navigation-reference';
  let activeReferenceDrag;
  function communicateReferenceDrag(reference,text,uri){
    if(parent===window)return;
    try{
      if(parent!==window&&parent.location.origin===location.origin&&parent.__agcfCommunicateReferenceDrag){
        return parent.__agcfCommunicateReferenceDrag(reference,text,uri);
      }
    }catch{}
    if(location.protocol!=='plugin:')return;
    activeReferenceDrag?.finish();
    const id=crypto.randomUUID();
    const origin=parentOrigin||'*';
    function finish(){
      if(activeReferenceDrag?.id!==id)return;
      activeReferenceDrag=null;
      parent.postMessage({type:'agcf-navigation-drag-end',id},origin);
    }
    activeReferenceDrag={id,finish};
    parent.postMessage({type:'agcf-navigation-drag-start',id,reference,text,uri,conversationId},origin);
    return activeReferenceDrag;
  }
  window.__agcfCommunicateReferenceDrag=communicateReferenceDrag;
  function writeReferenceDrag(event,{path,label,line=0,page=0,fragment=''}) {
    if (!event.dataTransfer||!path) return;
    const segments=path.replace(/\\/g,'/').split('/');
    const encoded=segments.map((part,index)=>index===0&&/^[A-Za-z]:$/.test(part)?part:encodeURIComponent(part)).join('/');
    const uri=encoded.startsWith('//')?'file:'+encoded:encoded.startsWith('/')?'file://'+encoded:'file:///'+encoded;
    const destination=page?'#page='+page:line?'#L'+line:fragment;
    const text=label?'['+label.replace(/[\[\]]/g,'')+']('+uri+destination+')':uri;
    event.dataTransfer.effectAllowed='copy';
    event.dataTransfer.setData('application/context-scope-item-cider',JSON.stringify({file:{absoluteUri:uri}}));
    event.dataTransfer.setData('ResourceURLs',JSON.stringify([uri]));
    event.dataTransfer.setData('text/uri-list',uri+destination);
    event.dataTransfer.setData('text/plain',text);
    if(event.isTrusted){
      const drag=communicateReferenceDrag({path,label,line,page},text,uri+destination);
      if(drag){
        event.dataTransfer.setData(referenceMime,drag.id);
        event.currentTarget?.addEventListener('dragend',drag.finish,{once:true});
      }
    }
  }
  function bindNavigationDrag(item,reference) {
    item.draggable=true;
    item.addEventListener('dragstart',event=>writeReferenceDrag(event,reference));
  }
  function bindNavigationReference(row,item,reference) {
    bindNavigationDrag(item,reference);
    const button=document.createElement('button');
    button.type='button';
    button.className='agcf-nav-reference';
    button.textContent='引用';
    button.title='加入主对话草稿';
    button.setAttribute('aria-label','引用 '+(reference.label||reference.path.split(/[\\/]/).at(-1)));
    button.onclick=async event=>{
      event.stopPropagation();
      button.disabled=true;
      let payload;
      try {
        const {path,label,line,page}=reference;
        payload=label?{path,selectedText:label,startLine:line,page}:{path,hostAction:'reference'};
        await window.__agcfSendToAgent(payload);
        window.__agcfDeliveryNotice('已加入主对话草稿，尚未发送',payload,false,{transient:true});
      } catch(error) {
        window.__agcfDeliveryNotice(error.message,payload||{},true);
      } finally {button.disabled=false;}
    };
    row.append(button);
  }
  window.__agcfBindNavigationDrag=bindNavigationDrag;
  window.__agcfBindNavigationReference=bindNavigationReference;
  window.__agcfWriteReferenceDrag=writeReferenceDrag;
  const cleanup=()=>{
    clearTimeout(noticeTimer);
    activeReferenceDrag?.finish();
    delete window.__agcfCommunicateReferenceDrag;
    active=false;removeEventListener('message',onAgentMessage);removeEventListener('pagehide',cleanup);
    for(const pending of agentReplies.values()){clearTimeout(pending.timer);pending.reject(Error('Agent 连接已卸载，请重试。'));}
    agentReplies.clear();agentPending.clear();agentRetryIds.clear();
    if(window.__agcfSendToAgent===sendToAgent)delete window.__agcfSendToAgent;
    if(window.__agcfAddAgentContext===sendToAgent)delete window.__agcfAddAgentContext;
    if(window.__agcfHostAction===hostAction)delete window.__agcfHostAction;
    delete window.__agcfDeliveryNotice;
    delete window.__agcfBindNavigationDrag;
    delete window.__agcfBindNavigationReference;
    delete window.__agcfWriteReferenceDrag;
    if(window.__agcfAgentClientCleanup===cleanup)delete window.__agcfAgentClientCleanup;
  };
  window.__agcfAgentClientCleanup=cleanup;addEventListener('pagehide',cleanup);
  window.__agcfAskComment=text=>new Promise(resolve=>{
    const dialog=document.createElement('dialog');dialog.className='agcf-comment-dialog';
    const title=document.createElement('strong');title.textContent='给引用添加附注';const quote=document.createElement('blockquote');quote.textContent=String(text||'').slice(0,500);
    const input=document.createElement('textarea');input.setAttribute('aria-label','引用附注');input.placeholder='补充你的问题或修改要求…';input.rows=7;
    const footer=document.createElement('footer'),cancel=document.createElement('button'),save=document.createElement('button');cancel.textContent='取消';save.textContent='确认附注';cancel.type=save.type='button';
    let finished=false;const finish=value=>{if(finished)return;finished=true;dialog.close();dialog.remove();resolve(value);};cancel.onclick=()=>finish(null);save.onclick=()=>finish(input.value.trim());dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});
    footer.append(cancel,save);dialog.append(title,quote,input,footer);document.body.append(dialog);dialog.showModal();input.focus();
  });
  // Preserve the original authenticated fetch for the SDK and viewer resources.
  if (!window.sidecar) window.sidecar = transport;
})();
