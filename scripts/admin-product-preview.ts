/* eslint-disable no-console */
// Isolated Chrome review: production renderer/controllers, deterministic in-memory IPC.
// No credentials, user files, external network, or running processes are touched.
const fs = require('node:fs');
const path = require('node:path');
const http = require('node:http');
const os = require('node:os');
const { defaultConfig } = require('../src/config');
const { buildChatMarkdown } = require('./build-chat-markdown');

function previewFixture(initialConfig) {
  const config = initialConfig;
  config.upstream.baseUrl = 'http://127.0.0.1:8080';
  config.upstream.model = 'review-model';
  config.agentic.mcp = { enabled: true, servers: [{ id: 'local-docs', title: '로컬 문서 검색', command: 'node', args: ['docs-server.js'], enabled: true, ragSearchEnabled: true }] };
  const packs = [];
  const skills = [{ name: 'review-guide', title: '검토 가이드', description: '문서를 검토하고 결과를 확인하는 절차', origin: 'user', editable: true, deletable: true, enabled: true, content: '---\ndescription: 문서 검토 절차\n---\n# 검토 가이드\n\n1. 자료를 확인합니다.\n2. 결과를 검증합니다.' }, { name: 'builtin-search', title: '기본 검색', description: '저장된 자료 검색', origin: 'builtin', enabled: true, content: '# 기본 검색' }];
  const processes = [{ id: 'preview-process', pid: 1234, status: 'running', command: 'python report.py' }];
  const jobs = [];
  const history = [{ role: 'user', content: '검색 설정은 어떻게 바꾸나요?', thread_id: 'review', created_at: Date.now() }, { role: 'assistant', content: '관리 설정의 검색·근거에서 변경하고 저장하세요.', thread_id: 'review', created_at: Date.now() }];
  let token = false;
  let fail = false;
  let failJob = false;
  const snapshot = () => ({ saved: structuredClone(config), applied: structuredClone(config), restartRequired: false });
  const installations = () => ({ enabled: config.agentic.mcp.enabled, servers: config.agentic.mcp.servers });
  const status = () => ({ enabled: config.agentic.mcp.enabled, ok: true, servers: config.agentic.mcp.servers.map(s => ({ ...s, available: true, warm: true, tools: 3, serverVersion: { version: '1.2.0' }, lastDiscoveryMs: 24 })) });
  const mutateMcp = (fn) => { fn(); return { configSnapshot: snapshot(), installations: installations() }; };
  const createJob = (kind = 'wiki_search_rebuild') => {
    const shouldFail = failJob;
    failJob = false;
    const job = { job_id: 'review-' + (jobs.length + 1), kind, status: 'running', phase: 'embedding', history_count: 1, progress: { current: 3, total: 10, unit: '문서' }, created_at: Date.now(), updated_at: Date.now() };
    jobs.unshift(job);
    setTimeout(() => { if (job.status === 'running') Object.assign(job, shouldFail ? { status: 'failed', error: '검증용 색인 처리 실패 · 검색 인덱스 복구를 다시 실행하세요.', updated_at: Date.now() } : { status: 'completed', phase: 'completed', progress: { current: 10, total: 10, unit: '문서' }, updated_at: Date.now() }); }, 10000);
    return { job_id: job.job_id };
  };
  const methods = {
    listHistory: () => structuredClone(history), historyMeta: () => ({mode:'preview'}), listHistoryThreads: () => [],
    getRuntimeConfig: snapshot,
    saveRuntimeConfig: ({ config: next }) => { Object.assign(config, next); return snapshot(); },
    getStatus: () => ({ upstream: { ok: true, latencyMs: 24 }, wiki: { docs: 10 } }),
    upstreamTokenMeta: () => ({ exists: token, profileId: 'default', modifiedAt: token ? Date.now() : null }),
    saveUpstreamToken: ({ token: value }) => { token = Boolean(value); return { ok: true }; },
    listProviderModels: () => ({ models: [{ id: 'review-model', label: '검증용 모델', contextWindow: 32768, maxOutputTokens: 4096 }], sourceUrl: 'http://127.0.0.1:8080/v1/models' }),
    listAgenticSkills: () => ({ skills: structuredClone(skills) }),
    listAgenticSkillPacks: () => ({ packs }),
    installSuperpowersSkillPack: () => { packs.splice(0,packs.length,{ id:'superpowers',installed:true,skillCount:1,version:'1.0' }); return { packs }; },
    getAgenticSkill: ({ name, origin }) => ({ skill: structuredClone(skills.find(s => s.name === name && s.origin === origin)) }),
    saveAgenticSkill: ({ name, content, overwrite }) => {
      if (!/^[a-z0-9][a-z0-9_-]*$/.test(name)) throw new Error('스킬 이름은 영문 소문자, 숫자, - 또는 _로 입력하세요.');
      const existing = skills.find(s => s.name === name && s.origin === 'user');
      if (existing && !overwrite) throw new Error('skill_exists');
      const skill = { name, title: name, content, description: '사용자 스킬', origin: 'user', editable: true, deletable: true, enabled: true };
      if (existing) Object.assign(existing, skill); else skills.push(skill);
      return { skill };
    },
    deleteAgenticSkill: ({ name }) => { const i = skills.findIndex(s => s.name === name); if (i >= 0) skills.splice(i, 1); return {}; },
    setAgenticSkillPinned: ({ name, pinned }) => { Object.assign(skills.find(s => s.name === name), { pinned }); return {}; },
    setBuiltinAgenticSkillEnabled: ({ name, enabled }) => { Object.assign(skills.find(s => s.name === name), { enabled }); return {}; },
    importAgenticSkillFolder: () => ({ skill: skills[0] }),
    selectDirectory: () => ({ path: 'C:/preview/review-guide' }),
    selectFile: () => ({ path: 'C:/preview/mcp.zip' }),
    getAgenticToolConfig: () => ({ agentic: config.agentic, diagnostics: { python: { available: true, executable: 'C:/Python/python.exe' } } }),
    listAgenticProcesses: () => ({ processes: structuredClone(processes) }),
    killAgenticProcess: ({ processId }) => { processes.find(p => p.id === processId).status = 'exited'; return {}; },
    listAgenticMcpInstallations: installations,
    getAgenticMcpStatus: status,
    reloadAgenticMcp: status,
    testAgenticMcpServer: ({ serverId, server }) => ({ ok: true, server: server || config.agentic.mcp.servers.find(s => s.id === serverId), tools: 3, serverVersion: { version: '1.2.0' } }),
    setAgenticMcpEnabled: ({ enabled }) => mutateMcp(() => { config.agentic.mcp.enabled = enabled; }),
    setAgenticMcpServerEnabled: ({ serverId, enabled }) => mutateMcp(() => { config.agentic.mcp.servers.find(s => s.id === serverId).enabled = enabled; }),
    setAgenticMcpServerRagSearchEnabled: ({ serverId, enabled }) => mutateMcp(() => { config.agentic.mcp.servers.find(s => s.id === serverId).ragSearchEnabled = enabled; }),
    removeAgenticMcpServer: ({ serverId }) => mutateMcp(() => { config.agentic.mcp.servers = config.agentic.mcp.servers.filter(s => s.id !== serverId); }),
    saveAgenticMcpServer: ({ server }) => mutateMcp(() => { config.agentic.mcp.servers.push(server); }),
    installAgenticMcpManifest: ({ manifestJson }) => { JSON.parse(manifestJson); return { ...mutateMcp(() => { config.agentic.mcp.servers.push({ id: 'manifest-server', title: 'Manifest 서버', enabled: true, command: 'node', args: [] }); }), test: { ok: true }, server: { id: 'manifest-server' } }; },
    installAgenticMcpZip: () => ({ ...mutateMcp(() => { config.agentic.mcp.servers.push({ id: 'zip-server', title: 'ZIP 서버', enabled: true, command: 'node', args: [] }); }), test: { ok: true }, server: { id: 'zip-server' } }),
    listJobs: () => structuredClone(jobs), getJob: ({ jobId }) => { const job = jobs.find(j => j.job_id === jobId); return { ...job, history: [{ status: 'running', phase: 'embedding' }], result: job.status === 'completed' ? { processed: 10 } : null }; },
    cancelJob: ({ jobId }) => { const job = jobs.find(j => j.job_id === jobId); if (!job) throw new Error('작업을 찾을 수 없습니다.'); Object.assign(job, { status: 'cancelled', updated_at: Date.now() }); },
    startWikiSearchRebuildJob: () => createJob(), startWikiSearchDrainJob: () => createJob('wiki_search_drain'),
    wikiPrewarmEmbedding: () => ({ ok: true, warmed: true, runtimeStatus: { runtimeDevice: 'cpu' } }),
    wikiStats: () => ({ wiki: 10 }), knowledgeListImports: () => ({ sessions: [] })
  };
  (window as any).appApi = Object.fromEntries(Object.entries(methods).map(([name, fn]) => [name, async (arg = {}) => {
    await new Promise(resolve => setTimeout(resolve, 600));
    if (fail && name !== 'listJobs') { fail = false; throw new Error('검증용 연결 실패 · 다시 시도하세요.'); }
    return (fn as any)(arg);
  }]));
  const bar = document.createElement('aside');
  bar.style.cssText = 'position:fixed;bottom:0;right:0;z-index:10000;background:#1e293b;color:#fff;padding:4px 10px;font:12px sans-serif';
  bar.innerHTML = '검증 환경 · 메모리 데이터 <button id="previewFailNext">다음 요청 실패</button><button id="previewFailJob">다음 작업 실패</button>';
  document.body.append(bar);
  document.getElementById('previewFailNext').onclick = () => { fail = true; };
  document.getElementById('previewFailJob').onclick = () => { failJob = true; };
}

async function main() {
  const root = path.resolve(__dirname, '../..');
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'admin-product-preview-'));
  const markdownBundle = await buildChatMarkdown({ rootDir: root, write: false });
  const fixture = `(${previewFixture.toString()})(${JSON.stringify(defaultConfig())});
    (async()=>{
      shellFeature.mount(); shellFeature.render(); shellFeature.bindNavigationEvents(); shellFeature.bindGlobalEvents(); adminFeature.bindEvents();
      document.querySelector('[data-view="admin"]').click();
      await adminFeature.refreshConfig();
      await Promise.all([adminFeature.refreshStatus(),adminFeature.refreshTokenMeta(),adminFeature.refreshModelCatalog(),adminFeature.refreshSkills(),adminFeature.refreshAgenticTools(),adminFeature.refreshAgenticMcp()]);
      const messages=[{role:'user',content:'검색 설정은 어떻게 바꾸나요?',thread_id:'review',created_at:Date.now()},{role:'assistant',content:'관리 설정의 검색·근거에서 변경하고 저장하세요.',thread_id:'review',created_at:Date.now()}];
      adminFeature.onHistoryChanged({messages,groups:[{threadId:'review',title:'설정 안내',messages,updatedAt:Date.now()}],meta:{mode:'preview'}});
      setInterval(()=>refreshJobs().catch(()=>{}),1500);
    })().catch(e=>adminFeature.showNotice(e.message,'danger'));`;
  const bundle = async () => {
    const current = fs.readFileSync(path.join(root, 'renderer/app.ts'), 'utf8');
    await require('esbuild').build({ stdin: { contents: current.slice(0, current.lastIndexOf('bootstrap().catch')) + fixture, resolveDir: path.join(root, 'renderer'), loader: 'ts' }, outfile: path.join(out, 'app.js'), bundle: true, platform: 'browser', format: 'iife', target: 'chrome130' });
  };
  await bundle();
  const port = Number(process.env.ADMIN_PREVIEW_PORT || 4331);
  http.createServer(async (req, res) => {
    try {
      const pathname = new URL(req.url, 'http://127.0.0.1').pathname;
      if (pathname === '/') {
        await bundle();
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        return res.end(fs.readFileSync(path.join(root, 'renderer/index.html'), 'utf8').replace('</head>', '<link rel="stylesheet" href="/preview.css"></head>').replace('</body>', '<script src="/markdown.js"></script><script src="/app.js"></script></body>'));
      }
      if (pathname === '/markdown.js') {
        res.setHeader('Content-Type', 'application/javascript');
        return res.end(markdownBundle);
      }
      if (pathname === '/preview.css') {
        res.setHeader('Content-Type', 'text/css');
        return res.end(['renderer/styles.css', ...fs.readdirSync(path.join(root, 'renderer/styles-v3')).filter(f=>f.endsWith('.css')).sort().map(f=>'renderer/styles-v3/'+f)].map(f=>fs.readFileSync(path.join(root,f),'utf8')).join('\n'));
      }
      const file = pathname === '/app.js' ? path.join(out, 'app.js') : path.resolve(root, 'renderer', '.' + decodeURIComponent(pathname));
      if (file !== path.join(out, 'app.js') && !file.startsWith(path.join(root, 'renderer') + path.sep)) { res.writeHead(403).end(); return; }
      if (!fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
      res.setHeader('Content-Type', ({ '.js':'application/javascript','.css':'text/css','.svg':'image/svg+xml','.png':'image/png' })[path.extname(file)] || 'application/octet-stream');
      res.end(fs.readFileSync(file));
    } catch (error) { res.writeHead(500).end(String(error.message)); }
  }).listen(port, '127.0.0.1', () => console.log(`Admin preview http://127.0.0.1:${port} (isolated fixtures)`));
}
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
module.exports = { previewFixture };
