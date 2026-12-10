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
      const mode=({native:'opened',folder:'selected',reference:'referenced'})[payload.hostAction]||'inserted';
      if(!result.ok||result.mode!==mode)throw Error(result.error||'内容尚未送入主 Agent，请重试。');
      agentRetryIds.delete(signature);return result;
    })();
    agentPending.set(signature,task);task.finally(()=>agentPending.delete(signature)).catch(()=>{});return task;
  };
  window.__agcfSendToAgent = sendToAgent;
  window.__agcfAddAgentContext=sendToAgent;
  const hostAction=(hostAction,data={})=>sendToAgent({...data,hostAction});
  window.__agcfHostAction=hostAction;
  const cleanup=()=>{
    active=false;removeEventListener('message',onAgentMessage);removeEventListener('pagehide',cleanup);
    for(const pending of agentReplies.values()){clearTimeout(pending.timer);pending.reject(Error('Agent 连接已卸载，请重试。'));}
    agentReplies.clear();agentPending.clear();agentRetryIds.clear();
    if(window.__agcfSendToAgent===sendToAgent)delete window.__agcfSendToAgent;
    if(window.__agcfAddAgentContext===sendToAgent)delete window.__agcfAddAgentContext;
    if(window.__agcfHostAction===hostAction)delete window.__agcfHostAction;
    if(window.__agcfAgentClientCleanup===cleanup)delete window.__agcfAgentClientCleanup;
  };
  window.__agcfAgentClientCleanup=cleanup;addEventListener('pagehide',cleanup);
  window.__agcfAskComment=text=>new Promise(resolve=>{
    const dialog=document.createElement('dialog');dialog.className='agcf-comment-dialog';
    const title=document.createElement('strong');title.textContent='评论引用';const quote=document.createElement('blockquote');quote.textContent=String(text||'').slice(0,500);
    const input=document.createElement('textarea');input.setAttribute('aria-label','评论内容');input.placeholder='补充你的问题或修改要求…';input.rows=4;
    const footer=document.createElement('footer'),cancel=document.createElement('button'),save=document.createElement('button');cancel.textContent='取消';save.textContent='添加评论';cancel.type=save.type='button';
    let finished=false;const finish=value=>{if(finished)return;finished=true;dialog.close();dialog.remove();resolve(value);};cancel.onclick=()=>finish(null);save.onclick=()=>finish(input.value.trim());dialog.addEventListener('cancel',event=>{event.preventDefault();finish(null);});
    footer.append(cancel,save);dialog.append(title,quote,input,footer);document.body.append(dialog);dialog.showModal();input.focus();
  });
  // Preserve the original authenticated fetch for the SDK and viewer resources.
  if (!window.sidecar) window.sidecar = transport;
})();
