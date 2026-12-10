import {resolveZoteroProfile} from './zotero-profile.mjs';
import {readConnections} from './connection-settings.mjs';
/* Read only persisted translation preferences; never evaluate prefs.js. */
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve} from 'node:path';
export function parsePrefs(source){
 const prefs=new Map();
 for(const line of source.split(/\r?\n/)){
  const match=line.match(/^user_pref\(("(?:[^"\\]|\\.)*"),\s*(.*?)\);\s*$/);if(!match)continue;
  try{const key=JSON.parse(match[1]);if(/^extensions\.zotero\.(pdf2zhpro\.|pdfTranslate\.)/.test(key))prefs.set(key,JSON.parse(match[2]));}catch{}
 }return prefs;
}
export function configFromPrefs(prefs){
 const prefix='extensions.zotero.pdf2zhpro.',selected=prefs.get(prefix+'selectionApiKey')||prefs.get(prefix+'selectedApiKey');
 let profiles;try{profiles=JSON.parse(prefs.get(prefix+'llmApis')||'[]');}catch{throw Error('Zotero 翻译配置格式无效。');}
 const profile=Array.isArray(profiles)?profiles.find(item=>item.key===selected):null;
 if(profile){
  if(!['openai','deepseek'].includes(profile.service))throw Error('Zotero 当前翻译配置不是受支持的 OpenAI 兼容服务。');
  if(!profile.apiUrl||!profile.model)throw Error('Zotero 当前翻译配置缺少地址或模型。');
  if(profile.apiProtocol&&!['auto','chat_completions','chat-completions','openai'].includes(profile.apiProtocol))throw Error('Zotero 当前翻译配置不是 Chat Completions 协议。');
  return {endpoint:completionURL(profile.apiUrl),model:profile.model,key:profile.apiKey||''};
 }
 const p='extensions.zotero.pdfTranslate.';
 if(prefs.get(p+'openai.baseURL')&&prefs.get(p+'openai.model'))return {endpoint:completionURL(prefs.get(p+'openai.baseURL')),model:prefs.get(p+'openai.model'),key:prefs.get(p+'openai.apiKey')||''};
 throw Error('未找到 Zotero 已选用的 OpenAI 兼容翻译配置；请先在 Zotero 中保存配置。');
}
export function completionURL(value){
 const url=new URL(value);if(url.username||url.password||url.search||url.hash)throw Error('Zotero 翻译服务地址格式不受支持。');
 const path=url.pathname.replace(/\/+$/,'');url.pathname=path.endsWith('/chat/completions')?path:(path||'/v1')+'/chat/completions';return url.href;
}
export function profileFromIni(source,base){
 const profiles=source.split(/(?=^\[)/m).map(section=>Object.fromEntries(section.split(/\r?\n/).filter(line=>line.includes('=')).map(line=>{const at=line.indexOf('=');return [line.slice(0,at).trim(),line.slice(at+1).trim()];}))).filter(p=>p.Path);
 const profile=profiles.find(p=>p.Default==='1')||(profiles.length===1?profiles[0]:null);
 if(!profile)throw Error('无法确定 Zotero 默认配置目录。');return profile.IsRelative==='1'?resolve(base,profile.Path):profile.Path;
}
export async function loadZoteroTranslationConfig(options={}) {
 try {return loadZoteroTranslationConfigSync(options);}catch(error){if(error.code && error.code!=='ZOTERO_PROFILE')throw Error('无法读取 Zotero 翻译配置，请重新选择配置。');throw error;}
}

// Discovery uses Zotero's profile registry; custom choices stay machine-local.
export function loadZoteroTranslationConfigSync({env=process.env,read=readFileSync,home=homedir(),platform=process.platform,configuredProfile}={}) {
 const configured=configuredProfile===undefined?readConnections().zoteroProfile:configuredProfile;
 const profile=resolveZoteroProfile({env,home,platform,configured});
 return configFromPrefs(parsePrefs(read(join(profile,'prefs.js'),'utf8')));
}
