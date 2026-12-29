import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {readFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';

const server=fileURLToPath(new URL('../plugin/sidecars/panel/research-mcp.mjs',import.meta.url));
function exchange(messages){
 const out=execFileSync(process.execPath,[server],{encoding:'utf8',input:messages.map(message=>JSON.stringify(message)).join('\n')+'\n'});
 return out.trim().split('\n').map(line=>JSON.parse(line));
}

test('PDF MCP accepts modern discovery followed by tool listing',()=>{
 const meta={'io.modelcontextprotocol/protocolVersion':'2026-07-28','io.modelcontextprotocol/clientCapabilities':{}};
 const responses=exchange([
  {jsonrpc:'2.0',id:1,method:'server/discover',params:{_meta:meta}},
  {jsonrpc:'2.0',id:2,method:'tools/list',params:{_meta:meta}},
 ]);
 assert.equal(responses[0].result.resultType,'complete');
 assert.ok(responses[0].result.supportedVersions.includes('2026-07-28'));
 assert.equal(responses[1].result.resultType,'complete');
 const manifest=JSON.parse(readFileSync(new URL('../plugin/panel.json',import.meta.url),'utf8'));
 const config=JSON.parse(readFileSync(new URL('../plugin/mcp_config.json',import.meta.url),'utf8'));
 const [id]=Object.keys(config.mcpServers);
 for(const tool of responses[1].result.tools){
   const qualified='mcp_'+manifest.name+'_'+id+'_'+tool.name;
   assert.ok(qualified.length<=64,qualified);
 }
 assert.equal(responses[1].result.tools.length,7);
});

test('PDF MCP retains legacy initialize and tool listing',()=>{
 const responses=exchange([
  {jsonrpc:'2.0',id:1,method:'initialize',params:{protocolVersion:'2024-11-05'}},
  {jsonrpc:'2.0',method:'notifications/initialized'},
  {jsonrpc:'2.0',id:2,method:'tools/list'},
 ]);
 assert.equal(responses.length,2);
 assert.equal(responses[0].result.protocolVersion,'2024-11-05');
 assert.equal(responses[1].result.tools.length,7);
});
