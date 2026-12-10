// Provider discovery stays on the backend; the UI receives IDs and names only.
export async function listProviderModels(profile,{request=fetch}={}){
 let url;
 try{url=new URL(profile.apiBase);}catch{throw Error('请先填写 API 服务地址。');}
 if(url.username||url.password||!(url.protocol==='https:'||url.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(url.hostname)))throw Error('模型服务须使用 HTTPS 或本机 HTTP。');
 const protocol=profile.protocol||'openai_chat_compat';
 url.hash='';
 url.pathname=url.pathname.replace(/\/+$/,'').replace(/\/(?:chat\/completions|responses|messages|models)$/,'')+'/models';
 const headers={Accept:'application/json'};
 if(protocol==='anthropic_messages')Object.assign(headers,{'x-api-key':profile.apiKey,'anthropic-version':'2023-06-01'});
 else if(protocol==='gemini_native'){if(profile.apiKey)headers['x-goog-api-key']=profile.apiKey;url.searchParams.set('pageSize','1000');}
 else if(profile.apiKey)headers.Authorization='Bearer '+profile.apiKey;
 if(!profile.apiKey&&profile.presetId!=='ollama')throw Error('请先连接 Zotero 配置或填写 API Key。');
 const models=new Map(),seenPages=new Set(),signal=AbortSignal.timeout(30000);
 for(let page=0;page<10;page++){
  if(seenPages.has(url.href))break;seenPages.add(url.href);
  let response;
  try{response=await request(url,{method:'GET',headers,signal,redirect:'error'});}catch{throw Error('模型列表拉取失败或超时，请检查服务连接。');}
  if(!response.ok)throw Error(response.status===404||response.status===405?'该服务未提供模型列表，可手动填写模型名称。':response.status===401||response.status===403?'模型列表认证未通过，请检查当前 API 配置。':'模型列表请求失败（'+response.status+'）。');
  let data;
  try{const text=await response.text();if(text.length>2*1024*1024)throw Error();data=JSON.parse(text);}catch{throw Error('服务返回的模型列表格式无效。');}
  const entries=Array.isArray(data)?data:Array.isArray(data.data)?data.data:data.models;
  if(!Array.isArray(entries))throw Error('服务返回的模型列表格式无效。');
  for(const entry of entries){
   if(typeof entry!=='string'&&(!entry||typeof entry!=='object'))continue;
   if(protocol==='gemini_native'&&entry.supportedGenerationMethods&&!entry.supportedGenerationMethods.includes('generateContent'))continue;
   const value=typeof entry==='string'?entry:entry.id||entry.name||entry.model;
   if(typeof value!=='string')continue;
   const id=protocol==='gemini_native'?value.replace(/^models\//,''):value;
   if(!id.trim()||id.length>512||/[\u0000-\u001f]/.test(id))continue;
   const name=typeof entry==='object'?(entry.display_name||entry.displayName||id):id;
   models.set(id,{id,name:String(name).slice(0,160)});
   if(models.size>=5000)break;
  }
  if(models.size>=5000)break;
  if(protocol==='gemini_native'&&data.nextPageToken)url.searchParams.set('pageToken',data.nextPageToken);
  else if(protocol==='anthropic_messages'&&data.has_more&&data.last_id)url.searchParams.set('after_id',data.last_id);
  else break;
 }
 if(!models.size)throw Error('服务未返回可选模型，可手动填写模型名称。');
 return [...models.values()].sort((a,b)=>a.id.localeCompare(b.id));
}
