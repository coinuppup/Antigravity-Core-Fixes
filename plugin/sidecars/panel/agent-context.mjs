import {pathToFileURL} from 'node:url';
import {randomUUID} from 'node:crypto';
let delivery=null;
const pending=new Map(),completed=new Map(),lanes=new Map();
export function configureAgentDelivery(handler){delivery=handler;}
export function formatAgentContext(input={}){
 if(typeof input==='string')return input;
 if(typeof input.text==='string'&&!input.path&&!input.filePath)return input.text.trim();
 const path=input.path||input.filePath||input.pdfPath;
 if(typeof path!=='string'||!path.trim()||path.includes('\0'))throw Error('请选择要引用的文件。');
 const name=path.split(/[\\/]/).pop();
 const page=Number(input.page)||0,line=Number(input.startLine)||0,endLine=Number(input.endLine)||line;
 const location=page?' · P.'+page:line?' · L'+line+(endLine>line?'-'+endLine:''):'';
 let uri;
 if(/^[A-Za-z]:[\\/]/.test(path))uri='file:///'+path.replace(/\\/g,'/').split('/').map((part,index)=>index===0?part:encodeURIComponent(part)).join('/');
 else if(/^\\\\/.test(path))uri='file:'+path.replace(/\\/g,'/').split('/').map(encodeURIComponent).join('/');
 else uri=pathToFileURL(path).href;
 const selected=String(input.selectedText??input.text??'').trim();
 return `[${name}${location}](${uri}${page?'#page='+page:line?'#L'+line:''})\n文件：${path}${page?'\n页码：'+page:line?'\n行号：'+line+(endLine>line?'-'+endLine:''):''}${selected?'\n'+selected.split(/\r?\n/).map(text=>'> '+text).join('\n'):''}`;
}
export async function sendAgentContext(input,conversationId=''){
 if(input?.conversationId&&input.conversationId!==conversationId)throw Error('当前对话已切换，请重新发送。');
 const text=formatAgentContext(input);
 if(!text||text.length>64000)throw Error('引用内容为空或过长，请缩小选区。');
 if(!conversationId)throw Error('请先在反重力中打开一个对话。');
 const id=typeof input?.requestId==='string'?input.requestId:randomUUID();
 const key=JSON.stringify([conversationId,id]);
 if(completed.has(key)){const saved=completed.get(key);if(saved.text!==text)throw Error('请求编号对应的内容已变化，请重新操作。');return saved.out;}
 if(pending.has(key)){const saved=pending.get(key);if(saved.text!==text)throw Error('请求编号对应的内容已变化，请重新操作。');return saved.task;}
 const task=(lanes.get(conversationId)||Promise.resolve()).catch(()=>{}).then(async()=>{
  if(!delivery)throw Error('主 Agent 连接尚未就绪，请在反重力中打开对话后重试。');
  const result=await delivery({conversationId,text,requestId:id});
  if(!result?.ok||result.mode!=='inserted')throw Error(result?.error||'内容尚未送入 Agent 输入框，请重试。');
  const out={ok:true,mode:'inserted',requestId:id,conversationId};
  completed.set(key,{text,out});while(completed.size>256)completed.delete(completed.keys().next().value);
  return out;
 });
 pending.set(key,{text,task});lanes.set(conversationId,task);
 try{return await task;}finally{pending.delete(key);if(lanes.get(conversationId)===task)lanes.delete(conversationId);}
}

let hostActionDelivery=null;
export function configureHostActionDelivery(handler){hostActionDelivery=handler;}
export async function sendHostAction(input={},conversationId=''){
 if(!conversationId||input.conversationId&&input.conversationId!==conversationId)throw Error('请先打开绑定对话，或检查当前对话是否已切换。');
 const mode=({native:'opened',reference:'referenced',folder:'selected',focus:'focused'})[input.hostAction];
 if(!mode)throw Error('未知的宿主操作。');
 if(!hostActionDelivery)throw Error('原宿主连接尚未就绪，请打开绑定对话后重试。');
 const result=await hostActionDelivery({...input,conversationId,requestId:input.requestId||randomUUID()});
 if(!result?.ok||result.mode!==mode||input.hostAction==='folder'&&!result.path)throw Error(result?.error||'原宿主尚未确认操作成功，请重试。');
 return result;
}
