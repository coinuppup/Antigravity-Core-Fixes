import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {resolveZoteroProfile} from '../plugin/sidecars/panel/zotero-profile.mjs';
import {listProviderModels} from '../plugin/sidecars/panel/provider-models.mjs';
import {handleAiApiRoute,loadAiConfig} from '../plugin/sidecars/panel/research/pdf/ai_chat.mjs';
const temp=await mkdtemp(join(tmpdir(),'agcf-discovery-'));
const reply=data=>({ok:true,status:200,text:async()=>JSON.stringify(data)});

test('Zotero discovery follows profile registry paths on macOS and Windows, including custom locations',async()=>{
 for(const platform of ['darwin','win32']){
  const home=join(temp,platform),appData=join(home,'custom-roaming');
  const base=platform==='darwin'?join(home,'Library','Application Support','Zotero'):join(appData,'Zotero','Zotero');
  const custom=join(temp,platform+'-moved-profile');await mkdir(base,{recursive:true});await mkdir(custom);await writeFile(join(custom,'prefs.js'),'');
  await writeFile(join(base,'profiles.ini'),'[Profile0]\nPath='+custom+'\nIsRelative=0\nDefault=1\n');
  assert.equal(resolveZoteroProfile({env:{APPDATA:appData},home,platform}),custom);
  assert.equal(resolveZoteroProfile({env:{},configured:join(custom,'prefs.js'),home:'/unrelated',platform}),custom);
 }
});
test('ambiguous profiles require selection rather than choosing another account',async()=>{
 const home=join(temp,'ambiguous'),base=join(home,'Library','Application Support','Zotero');await mkdir(join(base,'Profiles','a'),{recursive:true});await mkdir(join(base,'Profiles','b'));for(const name of ['a','b'])await writeFile(join(base,'Profiles',name,'prefs.js'),'');
 await writeFile(join(base,'profiles.ini'),'[Profile0]\nPath=Profiles/a\nIsRelative=1\n[Profile1]\nPath=Profiles/b\nIsRelative=1');
 assert.throws(()=>resolveZoteroProfile({env:{},home,platform:'darwin'}),/多个/);
 assert.equal(resolveZoteroProfile({env:{},home,platform:'darwin',configured:join(base,'Profiles','b')}),join(base,'Profiles','b'));
});
test('model discovery normalizes OpenAI endpoints, authenticates and deduplicates actual model IDs',async()=>{
 const models=await listProviderModels({apiBase:'https://example.invalid/v1/chat/completions',apiKey:'private',protocol:'openai_chat_compat'},{request:async(url,options)=>{assert.equal(url.href,'https://example.invalid/v1/models');assert.equal(options.headers.Authorization,'Bearer private');assert.equal(options.redirect,'error');return reply({data:[{id:'model-b'},{id:'model-a'},{id:'model-b'}]});}});
 assert.deepEqual(models.map(m=>m.id),['model-a','model-b']);
 await assert.rejects(listProviderModels({apiBase:'https://example.invalid/v1',apiKey:'private'},{request:async()=>({ok:false,status:401,text:async()=>'private'})}),error=>!error.message.includes('private')&&/认证/.test(error.message));
});
test('Gemini model discovery follows pages and excludes non-generation models',async()=>{
 let calls=0;const models=await listProviderModels({apiBase:'https://example.invalid/v1beta',apiKey:'private',protocol:'gemini_native'},{request:async(url,options)=>{calls++;assert.equal(options.headers['x-goog-api-key'],'private');assert.equal(url.searchParams.has('key'),false);return calls===1?reply({models:[{name:'models/embed',supportedGenerationMethods:['embedContent']}],nextPageToken:'next'}):reply({models:[{name:'models/chat',displayName:'Chat',supportedGenerationMethods:['generateContent']}]});}});
 assert.equal(calls,2);assert.deepEqual(models,[{id:'chat',name:'Chat'}]);
});
test('Anthropic discovery uses native headers and pagination',async()=>{
 let calls=0;const models=await listProviderModels({apiBase:'https://example.invalid/v1/messages',apiKey:'private',protocol:'anthropic_messages'},{request:async(url,options)=>{calls++;assert.equal(options.headers['x-api-key'],'private');if(calls===2)assert.equal(url.searchParams.get('after_id'),'a');return reply({data:[{id:calls===1?'a':'b',display_name:'Model '+calls}],has_more:calls===1,last_id:'a'});}});
 assert.equal(models.length,2);
});
test('models added from Zotero retain a credential reference and follow configuration changes',async()=>{
 const dataDir=join(temp,'state');let shared={endpoint:'https://example.invalid/v1/chat/completions',model:'original',key:'private-one'};
 const options={dataDir,zoteroTranslationConfig:shared,modelListOptions:{request:async()=>reply({data:[{id:'chosen'}]})}};
 const list=await handleAiApiRoute('/api/ai/models','POST',{profile:{id:'profile_zotero_translation',apiBase:'https://wrong.invalid'}},options);assert.equal(list.json.models[0].id,'chosen');
 const added=await handleAiApiRoute('/api/ai/models/add','POST',{profile:{id:'profile_zotero_translation'},modelId:'chosen'},options);assert.equal(added.json.ok,true);
 let cfg=loadAiConfig(options),profile=cfg.profiles.find(p=>p.id===added.json.profileId);assert.equal(profile.model,'chosen');assert.equal(profile.credentialSource,'zotero_translation');assert.equal(profile.apiKey,'private-one');assert.equal(cfg.activeProfileId,profile.id);
 assert.equal((await readFile(join(dataDir,'ai-config.json'),'utf8')).includes('private-one'),false);
 shared={...shared,key:'private-two',endpoint:'https://new.invalid/v1/chat/completions'};cfg=loadAiConfig({...options,zoteroTranslationConfig:shared});profile=cfg.profiles.find(p=>p.id===added.json.profileId);assert.equal(profile.model,'chosen');assert.equal(profile.apiKey,'private-two');assert.equal(profile.apiBase,'https://new.invalid/v1');
});
test.after(()=>rm(temp,{recursive:true,force:true}));
