import {readFile,mkdir,writeFile,rename,unlink} from 'node:fs/promises';
import {join,dirname} from 'node:path';import {homedir} from 'node:os';import {randomUUID} from 'node:crypto';
export const defaults=Object.freeze({defaultPdfReader:'native',defaultTexEditor:'enhanced',syncTexLayout:'auto',toolbarDensity:'compact',theme:'system',showTranslation:true,showFileLocator:true,autoFollowOutputs:false,multiRowTabs:false,fileTreeSide:'left'});
const path=()=>join(homedir(),'.gemini','config','antigravity-core-fixes-reader.json');
export function validateSettings(input){if(!input||typeof input!=='object'||Array.isArray(input))throw Error('设置格式无效');const result={};for(const [key,value] of Object.entries(input)){if(!Object.hasOwn(defaults,key))throw Error('未知设置');if(key==='syncTexLayout'&&!['auto','current','adjacent'].includes(value)||['defaultPdfReader','defaultTexEditor'].includes(key)&&!['native','enhanced'].includes(value)||key==='toolbarDensity'&&!['compact','comfortable'].includes(value)||key==='theme'&&!['system','light','dark'].includes(value)||['showTranslation','showFileLocator','autoFollowOutputs','multiRowTabs'].includes(key)&&typeof value!=='boolean'||key==='fileTreeSide'&&!['left','right'].includes(value))throw Error('设置值无效');result[key]=value;}return result;}
export async function readReaderSettings(file=path()){try{return {...defaults,...validateSettings(JSON.parse(await readFile(file,'utf8')))};}catch(error){if(error.code==='ENOENT')return {...defaults};throw Error('无法读取阅读器设置。');}}
let writes=Promise.resolve();
export function saveReaderSettings(input,file=path()){const patch=validateSettings(input);const task=writes.catch(()=>{}).then(async()=>{const settings={...await readReaderSettings(file),...patch},temporary=file+'.'+randomUUID()+'.tmp';await mkdir(dirname(file),{recursive:true});try{await writeFile(temporary,JSON.stringify(settings,null,2)+'\n',{mode:0o600});await rename(temporary,file);}finally{await unlink(temporary).catch(()=>{});}return settings;});writes=task;return task;}
const commands=new Map(),activePdfs=new Map();
export function rememberActivePdf(id,path){activePdfs.set(id,path);while(activePdfs.size>64)activePdfs.delete(activePdfs.keys().next().value);}
export function readerCommand(id,request){if(!['native','locate'].includes(request?.action)||typeof request.path!=='string'||request.path.length>8192||request.path.includes('\0')||!(/^(?:[a-z]:[\\/]|\/)/i.test(request.path)))throw Error('阅读器操作无效');commands.set(id,request);while(commands.size>64)commands.delete(commands.keys().next().value);return {queued:true};}
export async function readerIntegrationState(id){const settings=await readReaderSettings(),command=commands.get(id);commands.delete(id);readerHeartbeats.set(id,Date.now());const queue=quoteCommands.get(id)||[];while(queue.length && Date.now()-queue[0].created>5*60*1000)queue.shift();const pending=queue[0];return {settings,command,activePdf:activePdfs.get(id),quote:pending?.text,quoteId:pending?.id};}

const quoteCommands=new Map(),readerHeartbeats=new Map();
export function queueChatQuote(id,text){
 if(typeof text!=='string'||!text.trim()||text.length>64000)throw Error('引用内容无效或过长。');
 if(Date.now()-(readerHeartbeats.get(id)||0)>6000)return {ok:false,mode:'clipboard'};
 const queue=quoteCommands.get(id)||[];if(queue.length>=16)throw Error('待处理引用较多，请先回到对话处理。');const quoteId=randomUUID();queue.push({id:quoteId,text,created:Date.now()});quoteCommands.set(id,queue);while(quoteCommands.size>64)quoteCommands.delete(quoteCommands.keys().next().value);return {ok:true,mode:'queued',quoteId};
}

export function acknowledgeChatQuote(id,quoteId){
 const queue=quoteCommands.get(id)||[];
 if(queue[0]?.id!==quoteId)return {ok:false};
 queue.shift();if(!queue.length)quoteCommands.delete(id);return {ok:true};
}
