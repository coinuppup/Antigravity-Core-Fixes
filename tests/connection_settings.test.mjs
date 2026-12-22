import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,symlink,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const temp=await mkdtemp(join(tmpdir(),'agcf-connections-test-'));
process.env.AGCF_CONNECTION_SETTINGS=join(temp,'connections.json');process.env.AGCF_PLUGIN_ROOT=join(temp,'plugin');
const {validateConnections,saveConnections,readConnections,mcpConfiguration,safeConnectionError}=await import('../plugin/sidecars/panel/connection-settings.mjs');
test('connection fields validate before saving',()=>{
 assert.throws(()=>validateConnections({unknown:true}));assert.throws(()=>validateConnections({mcpEnabled:'true'}));assert.throws(()=>validateConnections({mcpArgs:['bad\0arg']}));assert.equal(validateConnections({mcpEnabled:false}).mcpEnabled,false);
});
test('MCP settings persist through a generated configuration link',async()=>{
 await mkdir(process.env.AGCF_PLUGIN_ROOT);await writeFile(join(process.env.AGCF_PLUGIN_ROOT,'plugin.json'),'{}');const generated=join(temp,'generated.json');await writeFile(generated,'{}');await symlink(generated,join(process.env.AGCF_PLUGIN_ROOT,'mcp_config.json'));
 await saveConnections({mcpEnabled:false});assert.deepEqual(JSON.parse(await readFile(generated,'utf8')),{mcpServers:{}});
 await saveConnections({mcpEnabled:true,nodeExecutable:process.execPath});const config=JSON.parse(await readFile(generated,'utf8')).mcpServers.core_fixes_pdf;assert.equal(config.command,process.execPath);assert.equal(config.args[0],join(process.env.AGCF_PLUGIN_ROOT,'sidecars','panel','research-mcp.mjs'));assert.equal(readConnections().mcpEnabled,true);
});
test('diagnostic errors never display local directories',()=>{
 const error=Object.assign(new Error('/Users/example/private/tool'),{code:'ENOENT'});assert.equal(safeConnectionError(error).includes('/Users/'),false);
});
test.after(()=>rm(temp,{recursive:true,force:true}));
