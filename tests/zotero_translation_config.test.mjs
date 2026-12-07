import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parsePrefs,configFromPrefs,completionURL,profileFromIni,loadZoteroTranslationConfig} from '../plugin/sidecars/panel/zotero-translation-config.mjs';
import {translateSelection} from '../plugin/sidecars/panel/pdf-translation.mjs';
const prefix='extensions.zotero.pdf2zhpro.';
const prefs=(selected='a')=>new Map([[prefix+'selectionApiKey',selected],[prefix+'llmApis',JSON.stringify([{key:'b',service:'openai',model:'wrong',apiUrl:'https://wrong.invalid',apiKey:'wrong'},{key:'a',service:'openai',model:'chosen',apiUrl:'https://example.invalid',apiKey:'secret',apiProtocol:'auto'}])]]);
test('reads selected Zotero selection profile, normalizes URL, preserves key privately',()=>{
 assert.deepEqual(configFromPrefs(prefs()),{endpoint:'https://example.invalid/v1/chat/completions',model:'chosen',key:'secret'});
 assert.throws(()=>configFromPrefs(prefs('missing')),/未找到/);
 for(const path of ['https://example.invalid','https://example.invalid/v1/','https://example.invalid/v1/chat/completions'])assert.equal(completionURL(path),'https://example.invalid/v1/chat/completions');
});
test('preference parsing never executes code and ignores unrelated secrets',()=>{
 globalThis.agcfInjected=false;const source='user_pref("extensions.zotero.pdfTranslate.openai.model", "模型");\nuser_pref("unrelated.secret", "hidden");\nuser_pref("extensions.zotero.pdfTranslate.bad", (globalThis.agcfInjected=true));';
 const parsed=parsePrefs(source);assert.equal(parsed.size,1);assert.equal(globalThis.agcfInjected,false);delete globalThis.agcfInjected;
});
test('profile discovery uses default and refuses ambiguous profile choices',()=>{
 assert.equal(profileFromIni('[Profile0]\nPath=Profiles/a\nIsRelative=1\nDefault=1','/tmp/zotero'),'/tmp/zotero/Profiles/a');
 assert.throws(()=>profileFromIni('[Profile0]\nPath=a\n[Profile1]\nPath=b','/tmp'),/默认/);
});
test('backend reads Zotero on demand; explicit environment has priority without mixing secrets',async()=>{
 let loads=0;const loadConfig=async()=>{loads++;return configFromPrefs(prefs());};
 const request=async(url,options)=>{assert.equal(JSON.parse(options.body).model,'chosen');return {ok:true,json:async()=>({choices:[{message:{content:'译文'}}]})};};
 assert.deepEqual(await translateSelection({text:'test'},{env:{},loadConfig,request}),{translation:'译文'});assert.equal(loads,1);
 await assert.rejects(translateSelection({text:'test'},{env:{AGCF_TRANSLATE_MODEL:'partial'},loadConfig,request}),/配置/);assert.equal(loads,1);
});
test('network exception containing secrets is never surfaced',async()=>{
 await assert.rejects(translateSelection({text:'test'},{env:{},loadConfig:async()=>configFromPrefs(prefs()),request:async()=>{throw Error('secret');}}),error=>!error.message.includes('secret'));
});
