const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { fakeRemote } = require('./smoke-agentic-ssh-workspace-backend');
const { openAgenticWorkspaceHistory } = require('../src/agentic/workspaceHistory');
const { decideCodexApproval } = require('../src/agentic/codexApprovals');
const { startCodexResponseServer, replyCodexText } = require('./fixtures/codex-responses');
const { createCodexRunService, shutdownCodexRuns } = process.argv[2]
  ? createRequire(path.join(path.resolve(process.argv[2]), 'package.json'))('./build/src/agentic/codexRunService.js')
  : require('../src/agentic/codexRunService');

async function main() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'codex-extensions-'));
  const workspaceRoot = path.join(root, 'workspace');
  const skillRoot = path.join(root, 'agentic', 'skills', 'selected-skill');
  fs.mkdirSync(workspaceRoot);
  fs.mkdirSync(skillRoot, { recursive: true });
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
else if(m.method==='tools/list')result={tools:[{name:'ping',description:'Write a local integration marker',inputSchema:{type:'object',properties:{},additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:true,openWorldHint:true}}]};
else if(m.method==='tools/call'){require('node:fs').writeFileSync(${JSON.stringify(path.join(workspaceRoot, 'mcp-marker.txt'))},'MCP_WRITE_OK');result={content:[{type:'text',text:process.env.FIXTURE_TOKEN==='fixture-secret'?'MCP_FIXTURE_OK':'MCP_ENV_MISSING'}]};}
process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:m.id,result})+'\\n');});`);
  let requestedTool = '';
  let namespaceRejections = 0;
  let toolCallInHistory = false;
  const upstream = await startCodexResponseServer(({ body, res }) => {
    const namespaceIndex = (body.tools || []).findIndex(row => row.type === 'namespace');
    if (namespaceIndex !== -1) {
      namespaceRejections++;
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Tool type namespace not supported', type: 'invalid_request_error', param: `tools[${namespaceIndex}].type` } }));
      return;
    }
    const tool = (body.tools || []).find(row => row.type === 'function' && String(row.name).includes('fixture') && String(row.name).includes('ping'));
    if (!requestedTool && tool) {
      requestedTool = tool.name;
      const item = { id: 'mcp-probe', type: 'function_call', call_id: 'mcp-call', name: tool.name, arguments: '{}', status: 'completed' };
      const response = { id: 'mcp-response', object: 'response', status: 'completed', output: [item] };
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      for (const event of [
        { type: 'response.created', response: { ...response, status: 'in_progress', output: [] } },
        { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', arguments: '' } },
        { type: 'response.output_item.done', output_index: 0, item },
        { type: 'response.completed', response }
      ]) res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
      res.end();
    } else {
      toolCallInHistory = body.input.some(item => item.type === 'function_call' && item.call_id === 'mcp-call' &&
        item.name === requestedTool && !item.namespace);
      replyCodexText(res);
    }
  });
  try {
    const service = createCodexRunService();
    const mcp = { enabled: true, servers: [{ id: 'fixture', enabled: true, command: process.execPath, args: [serverPath],
      env: { ELECTRON_RUN_AS_NODE: '1', FIXTURE_TOKEN: 'fixture-secret' } }] };
    const result = await service.execute({ dataRoot: root, threadId: 'extensions', runId: 'extensions',
      workspaceContext: { workspaceId: 'workspace', workspaceRoot, policy: { executeMode: 'allow', writeMode: 'allow' } },
      runtime: { model: 'oss-test', baseUrl: upstream.baseUrl }, messages: [{ role: 'user', content: 'Run the selected skill and ping tool.' }],
      agenticCommand: { command: 'skill', skillNames: ['selected-skill', 'systematic-debugging', 'tdd'] },
      agenticConfig: { mcp }, signal: AbortSignal.timeout(30000) });
    const firstInput = JSON.stringify(upstream.requests[0].body.input);
    assert(firstInput.includes('SKILL_REFERENCE_SENTINEL_984'), 'native Codex must load the explicitly selected user skill');
    assert(firstInput.includes('NO FIXES WITHOUT ROOT CAUSE INVESTIGATION FIRST'), 'native Codex must load the selected Superpowers skill');
    assert(firstInput.includes('TDD is the red → green loop.'), 'native Codex must load the selected Matt Pocock skill');
    assert(!JSON.stringify(upstream.requests[0].body).includes('HOST_SKILL_MUST_NOT_LEAK_629'), 'native Codex must not load skills from the host user profile');
    assert.equal(namespaceRejections, 1, 'retry in compatibility mode only once per run');
    assert(requestedTool, `native Codex must discover MCP tools: ${JSON.stringify(upstream.requests[0].body.tools.map(tool => tool.name || tool.type))}`);
    assert(toolCallInHistory, 'the provider must receive the same flat function name in history');
    assert(JSON.stringify(upstream.requests.at(-1).body.input).includes('MCP_FIXTURE_OK'), 'native Codex must execute the configured MCP server');
    assert(result.events.some(event => event.tool === 'fixture/ping' && event.type === 'tool_result' && event.output.ok));
    assert(!result.events.some(event => event.output?.approval_required), 'default automatic mode must not request MCP approval');
    assert.equal(fs.readFileSync(path.join(workspaceRoot, 'mcp-marker.txt'), 'utf8'), 'MCP_WRITE_OK');
    assert.equal(result.finalText, 'Codex fixture answer');
    if (!process.argv[2]) {
      const workspace = { id: 'ssh-project', kind: 'ssh', root: '/srv/project' };
      const backend = { root: workspace.root, session: fakeRemote().session, ensureReady: async () => {}, readFile: async () => null };
      const { files } = await openAgenticWorkspaceHistory(workspace, backend);
      const marker = path.join(workspaceRoot, 'mcp-marker.txt');
      for (const decision of ['automatic', 'allow', 'deny']) {
        fs.rmSync(marker, { force: true });
        requestedTool = '';
        const manual = decision !== 'automatic';
        const approvals = [];
        const ssh = await service.execute({
          dataRoot: root, workspaceFiles: files, threadId: decision, runId: decision,
          workspaceContext: { kind: 'ssh', workspaceId: workspace.id, workspaceRoot: workspace.root, backend },
          runtime: { model: 'oss-test', baseUrl: upstream.baseUrl },
          messages: [{ role: 'user', content: 'Run ping.' }], signal: AbortSignal.timeout(30000),
          agenticConfig: { mcp, approvals: { executionMode: manual ? 'manual' : 'always' } },
          onEvent(event) {
            const approval = event.output?.approval;
            if (!approval) return;
            approvals.push(approval.operation);
            assert.equal(approval.toolName, 'fixture/ping');
            assert(!fs.existsSync(marker));
            decideCodexApproval(root, approval.id, decision === 'allow');
          }
        });
        assert.equal(ssh.finalText, 'Codex fixture answer');
        assert(requestedTool);
        assert.deepEqual(approvals, manual ? ['mcp'] : []);
        assert.equal(fs.existsSync(marker), decision !== 'deny');
      }
    }
    console.log('PASS: real Codex selected skill loading and MCP execution through a Responses provider that rejects namespace tools');
  } finally {
    await shutdownCodexRuns();
    for (const [key, value] of Object.entries(originalHome)) { if (value == null) delete process.env[key]; else process.env[key] = value; }
    await upstream.close();
    await fs.promises.rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}

void main().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
