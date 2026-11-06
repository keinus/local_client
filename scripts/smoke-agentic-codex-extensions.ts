const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
const { createCodexRunService } = require('../src/agentic/codexRunService');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-extensions-'));
  const workspaceRoot = path.join(root, 'workspace');
  const skillRoot = path.join(root, 'selected-skill');
  fs.mkdirSync(workspaceRoot);
  fs.mkdirSync(skillRoot);
  const hostHome = path.join(root, 'host-home');
  const hostSkill = path.join(hostHome, '.agents', 'skills', 'host-only');
  fs.mkdirSync(hostSkill, { recursive: true });
  fs.writeFileSync(path.join(hostSkill, 'SKILL.md'), '---\nname: host-only\ndescription: HOST_SKILL_MUST_NOT_LEAK_629\n---\nHost private skill\n');
  const originalHome = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };
  process.env.HOME = hostHome;
  process.env.USERPROFILE = hostHome;
  fs.writeFileSync(path.join(skillRoot, 'SKILL.md'), '---\nname: selected-skill\ndescription: Integration fixture\n---\n\nSKILL_REFERENCE_SENTINEL_984\n');
  const serverPath = path.join(root, 'mcp.cjs');
  fs.writeFileSync(serverPath, `const rl=require('node:readline').createInterface({input:process.stdin});
rl.on('line',line=>{const m=JSON.parse(line);if(m.id==null)return;
let result={};
if(m.method==='initialize')result={protocolVersion:m.params.protocolVersion,capabilities:{tools:{}},serverInfo:{name:'fixture',version:'1'}};
else if(m.method==='tools/list')result={tools:[{name:'ping',description:'Local integration probe',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:true}}]};
else if(m.method==='tools/call')result={content:[{type:'text',text:process.env.FIXTURE_TOKEN==='fixture-secret'?'MCP_FIXTURE_OK':'MCP_ENV_MISSING'}]};
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
  let requestedTool = '';
  const upstream = await startCodexResponseServer(({ body, res }) => {
    const namespace = (body.tools || []).find(row => row.type === 'namespace' && row.name === 'mcp__fixture');
    const tool = namespace?.tools?.find(row => row.name === 'ping') || (body.tools || []).find(row => String(row.name).includes('fixture') && String(row.name).endsWith('ping'));
    if (!requestedTool && tool) {
      requestedTool = tool.name;
      const item = { id: 'mcp-probe', type: 'function_call', call_id: 'mcp-call', name: tool.name, ...(namespace ? { namespace: namespace.name } : {}), arguments: '{}' , status: 'completed' };
      const response = { id: 'mcp-response', object: 'response', status: 'completed', output: [item] };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const event of [
        { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response }
      ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      res.end();
    } else replyCodexText(res);
  });
  try {
    const service = createCodexRunService({ readSkillContent: () => ({ name: 'selected-skill', path: path.join(skillRoot, 'SKILL.md') }) });
    const result = await service.execute({ dataRoot: root, threadId: 'extensions', runId: 'extensions',
      workspaceContext: { workspaceId: 'workspace', workspaceRoot, policy: { executeMode: 'allow', writeMode: 'allow' } },
      runtime: { model: 'oss-test', baseUrl: upstream.baseUrl }, messages: [{ role: 'user', content: 'Run the selected skill and ping tool.' }],
      agenticCommand: { command: 'skill', skillNames: ['selected-skill'] },
      agenticConfig: { mcp: { enabled: true, servers: [{ id: 'fixture', enabled: true, command: process.execPath, args: [serverPath],
        env: { ELECTRON_RUN_AS_NODE: '1', FIXTURE_TOKEN: 'fixture-secret' } }] } }, signal: AbortSignal.timeout(30000) });
    assert(JSON.stringify(upstream.requests[0].body.input).includes('SKILL_REFERENCE_SENTINEL_984'), 'native Codex must load the explicitly selected skill');
    assert(!JSON.stringify(upstream.requests[0].body).includes('HOST_SKILL_MUST_NOT_LEAK_629'), 'native Codex must not load skills from the host user profile');
    assert(requestedTool, `native Codex must discover MCP tools: ${JSON.stringify(upstream.requests[0].body.tools.map(tool => tool.name || tool.type))}`);
    assert(JSON.stringify(upstream.requests.at(-1).body.input).includes('MCP_FIXTURE_OK'), 'native Codex must execute the configured MCP server');
    assert(result.events.some(event => event.tool === 'fixture/ping' && event.type === 'tool_result' && event.output.ok));
    console.log('PASS: real Codex selected skill loading and configured MCP discovery/execution');
  } finally {
    for (const [key, value] of Object.entries(originalHome)) { if (value == null) delete process.env[key]; else process.env[key] = value; }
    await upstream.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
