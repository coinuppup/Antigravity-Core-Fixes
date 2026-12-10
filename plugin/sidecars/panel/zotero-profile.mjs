import {existsSync,readFileSync,readdirSync} from 'node:fs';
import {homedir} from 'node:os';
import {join,resolve,dirname,basename} from 'node:path';

function sections(source){return source.split(/(?=^\[)/m).map(section=>Object.fromEntries(section.split(/\r?\n/).filter(line=>line.includes('=')).map(line=>{const at=line.indexOf('=');return [line.slice(0,at).trim(),line.slice(at+1).trim()];})));}
export function resolveZoteroProfile({env=process.env,home=homedir(),platform=process.platform,configured='',read=readFileSync,exists=existsSync,list=readdirSync}={}){
 const asProfile=value=>{
  if(!value)return '';
  const folder=basename(value).toLowerCase()==='prefs.js'?dirname(value):value;
  return exists(join(folder,'prefs.js'))?folder:'';
 };
 if(env.AGCF_ZOTERO_PROFILE){const explicit=asProfile(env.AGCF_ZOTERO_PROFILE);if(explicit)return explicit;throw Error('指定的 Zotero 配置不可用，请重新选择。');}
 if(configured){const explicit=asProfile(configured);if(explicit)return explicit;}
 const roots=platform==='darwin'?[join(home,'Library','Application Support','Zotero')]:platform==='win32'?[
  env.APPDATA&&join(env.APPDATA,'Zotero','Zotero'),env.LOCALAPPDATA&&join(env.LOCALAPPDATA,'Zotero','Zotero'),
  join(home,'AppData','Roaming','Zotero','Zotero'),
 ]:[join(home,'.zotero','zotero'),env.XDG_CONFIG_HOME&&join(env.XDG_CONFIG_HOME,'zotero')];
 const candidates=new Set();
 for(const base of [...new Set(roots.filter(Boolean))]){
  try {
   const entries=sections(read(join(base,'profiles.ini'),'utf8'));
   const profiles=entries.filter(item=>item.Path).map(item=>({...item,path:item.IsRelative==='1'?resolve(base,item.Path):item.Path}));
   const selected=profiles.filter(item=>item.Default==='1').map(item=>asProfile(item.path)).filter(Boolean);
   for(const item of entries.filter(item=>item.Default&&item.Default!=='1'&&item.Default!=='0')){const candidate=asProfile(resolve(base,item.Default));if(candidate)selected.push(candidate);}
   const defaults=[...new Set(selected)];if(defaults.length===1)return defaults[0];
   for(const item of profiles){const candidate=asProfile(item.path);if(candidate)candidates.add(candidate);}
  }catch{}
  try{for(const entry of list(join(base,'Profiles'),{withFileTypes:true})){if(!entry.isDirectory())continue;const candidate=asProfile(join(base,'Profiles',entry.name));if(candidate)candidates.add(candidate);}}catch{}
 }
 if(candidates.size===1)return [...candidates][0];
 const error=Error(candidates.size?'检测到多个 Zotero 配置，请选择使用的配置。':'未检测到 Zotero 配置，请选择 prefs.js。');error.code='ZOTERO_PROFILE';throw error;
}
