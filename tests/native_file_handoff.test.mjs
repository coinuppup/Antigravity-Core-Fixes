import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';

const source=readFileSync(new URL('../core/cross_project_tree.js',import.meta.url),'utf8');
const start=source.indexOf(' function currentNativeFilePath(){');
const end=source.indexOf('\n const workbenchRow=',start);
assert.ok(start>0&&end>start,'native file handoff is present');
const handoff=source.slice(start,end);

function fixture(){
  const crumb={textContent:'thesis.pdf',getAttribute:()=>null,__reactFiber$test:{memoizedProps:{fileUri:'file:///tmp/thesis.pdf'}}};
  const nav={lastElementChild:crumb,querySelectorAll:()=>[crumb],getAttribute:()=>null};
  const opened=[];
  const window={
    __antigravityActiveFilePath:()=>null,
    __agcfPreviewHelpers:{normalizePath:value=>value.startsWith('file:///')?decodeURIComponent(new URL(value).pathname):null},
    __agcfWorkbench:{openWorkbench:async path=>opened.push(path)},
    __antigravityToolkitCore:{showToast:()=>{}},
  };
  const document={createElement:()=>({}),querySelectorAll:selector=>selector.startsWith('nav[')?[nav]:[]};
  const button={disabled:false,title:'',append(){}};
  vm.runInNewContext(handoff,{window,document,nativeOverrides:new Set(),normalize:p=>p,lastAttempt:'',visible:()=>true,workbenchButton:button,URL,Error});
  return {crumb,opened,button,window};
}

test('native PDF button carries the breadcrumb file into Core Fixes',async()=>{
  const {button,opened}=fixture();
  await button.onclick();
  assert.deepEqual(opened,['/tmp/thesis.pdf']);
  assert.equal(button.disabled,false);
});

test('native PDF button does not open an empty workbench when the file path is unavailable',async()=>{
  const {button,opened,crumb}=fixture();
  crumb.__reactFiber$test.memoizedProps.fileUri='';
  await button.onclick();
  assert.deepEqual(opened,[]);
  assert.match(button.title,/未取得当前文件路径/);
});
