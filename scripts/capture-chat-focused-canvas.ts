/* eslint-disable no-console */

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const {
  assert,
  sleep,
  findFreePort,
  createIsolatedElectronEnv,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');

const rootDir = path.resolve(__dirname, '..', '..');
const outputDir = path.join(rootDir, 'output', 'chat-focused-canvas-qa-2026-08-07');
const sourceVisualPath = path.join(
  rootDir,
  'docs',
  'superpowers',
  'specs',
  'assets',
  '2026-08-07-chat-ui-redesign-option-1.png'
);

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

async function evaluateWithRetry(client, expression, timeoutMs = 30000) {
  const started = Date.now();
  let lastError = null;
  while (Date.now() - started < timeoutMs) {
    try {
      return await client.evaluate(expression);
    } catch (err) {
      lastError = err;
      await sleep(250);
    }
  }
  throw lastError || new Error('evaluate_timeout');
}

function installFixtureExpression(mode = 'conversation') {
  const shouldRenderConversation = mode !== 'empty';
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(predicate, timeoutMs = 30000) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(80);
        }
        throw new Error('fixture_wait_timeout');
      }

      await waitFor(() => window.appApi && window.ChatMarkdownViewer?.renderConversation);
      document.querySelector('[data-view="workspace"]')?.click();
      await waitFor(() => document.getElementById('chatMessages'));
      await wait(1300);

      const text = (selector, value) => {
        const element = document.querySelector(selector);
        if (element) element.textContent = value;
      };
      text('#workspaceSidebarSectionLabel', '대화');
      text('#workspaceSidebarSearchLabel', '대화 검색');
      text('#workspaceSidebarCurrentLabel', '현재 대화');
      text('#workspaceConversationEyebrow', '대화');
      text('#workspaceConversationTitle', '고객 인터뷰 핵심 이슈 요약');
      text('#conversationThreadLabel', '고객 리서치 · 2개 메시지');
      text('#workspaceComposerLabel', '질문');
      text('#workspaceComposerMeta', 'Enter로 전송 · Shift+Enter로 줄바꿈');
      text('#threadCountPill', '7개');
      text('#currentThreadPill', '고객 인터뷰 핵심 이슈 요약');
      text('#newThreadBtn', '+ 새 대화');
      text('#toggleConversationRailBtn', '접기');
      text('#openConversationRailBtn', '대화');
      text('#attachChatImageBtn', '첨부');
      text('#sendChatBtn', '보내기');
      text('#toggleComposerMenuBtn', '더보기');
      const contextLabel = document.querySelector('.workspace-context-label');
      if (contextLabel) contextLabel.textContent = 'Context';
      const contextSummary = document.getElementById('workspaceContextSummary');
      if (contextSummary) contextSummary.textContent = 'Balanced · local-mvp-model · Wiki 20';
      const prompt = document.getElementById('chatPrompt');
      if (prompt) prompt.placeholder = '질문을 입력하세요';
      const search = document.getElementById('threadSearch');
      if (search) search.placeholder = '대화 검색';

      const threadList = document.getElementById('threadList');
      if (threadList) {
        threadList.innerHTML = [
          ['고객 인터뷰 핵심 이슈 요약', '반복 문제 요약 및 우선순위 정리', '오후 6:26'],
          ['온보딩 플로우 개선 아이디어', '첫 실행 이탈 구간과 개선안', '어제'],
          ['지식 검색 정확도 개선 방안', '검색 결과 신뢰도 점검', '어제'],
          ['요금제 페이지 카피 초안', '가격 설명과 CTA 문구', '8월 5일'],
          ['문서 분류 기준 정리', '팀 공통 분류 규칙', '8월 3일'],
          ['6월 릴리즈 회고 정리', '성과와 다음 액션', '8월 1일'],
          ['AI 모델 비교 리서치', '응답 품질 비교', '7월 31일']
        ].map((row, index) => [
          '<button type="button" class="thread-item ' + (index === 0 ? 'active' : '') + '" ' + (index === 0 ? 'aria-current="true"' : '') + '>',
          '<span class="thread-item-title-row">',
          '<span class="thread-item-title">' + row[0] + '</span>',
          '<span class="thread-item-time">' + row[2] + '</span>',
          '</span>',
          '<span class="thread-item-preview">' + row[1] + '</span>',
          '</button>'
        ].join('')).join('');
      }

      const messageBox = document.getElementById('chatMessages');
      if (!${shouldRenderConversation}) {
        window.ChatMarkdownViewer.unmountConversation?.(messageBox);
        messageBox.innerHTML = [
          '<section class="chat-empty-state">',
          '<div class="chat-empty-copy-block">',
          '<h3 class="chat-empty-title">무엇을 함께 정리할까요?</h3>',
          '<p class="chat-empty-copy">Wiki 근거를 찾아 요약하거나, 보강할 내용을 바로 질문해 보세요.</p>',
          '</div>',
          '<div class="chat-empty-actions">',
          '<button type="button" class="chat-empty-action"><strong>Wiki 요약</strong><span>핵심 주제와 빈 부분을 빠르게 정리합니다.</span></button>',
          '<button type="button" class="chat-empty-action"><strong>근거 찾기</strong><span>관련 Wiki와 원문 근거를 먼저 좁힙니다.</span></button>',
          '<button type="button" class="chat-empty-action"><strong>수정 후보</strong><span>보강하면 좋을 문서와 내용을 제안합니다.</span></button>',
          '</div>',
          '</section>'
        ].join('');
      } else {
        window.ChatMarkdownViewer.renderConversation(messageBox, {
          messages: [{
            role: 'user',
            content: '지난 분기 고객 인터뷰에서 반복된 핵심 문제를 요약하고, 우선순위와 다음 행동을 표로 정리해줘.',
            created_at: Date.now() - 60000
          }, {
            role: 'assistant',
            content: [
              '# 핵심 요약',
              '',
              '인터뷰에서는 **검색 결과의 신뢰도**, **반복 작업의 자동화**, **팀 내 근거 공유**가 가장 자주 언급됐습니다.',
              '',
              '## 우선순위 및 다음 행동',
              '',
              '| 순위 | 문제 | 다음 행동 |',
              '| --- | --- | --- |',
              '| 1 | 검색 결과를 믿기 어려움 | 답변마다 출처와 최신성 표시 |',
              '| 2 | 반복 정리 작업이 많음 | 저장 가능한 작업 템플릿 제공 |',
              '| 3 | 결과 공유가 번거로움 | 문서 링크와 요약 내보내기 통합 |',
              '',
              '먼저 검색 근거의 상태를 명확히 보여주고, 이후 자동화와 공유 흐름을 연결하는 순서가 적절합니다. [D1]'
            ].join('\\n'),
            created_at: Date.now(),
            citations: {
              D1: {
                citation_id: 'D1',
                source_uri: 'wiki:research/customer-interviews-2026-q2.md',
                title: '고객 인터뷰 리포트_2026 Q2',
                wiki_path: 'research/customer-interviews-2026-q2.md'
              }
            }
          }]
        });
        await wait(180);
        const assistant = messageBox.querySelector('article.message.assistant');
        if (assistant) {
          let footer = assistant.querySelector('.message-footer');
          if (!footer) {
            footer = document.createElement('div');
            footer.className = 'message-footer';
            assistant.appendChild(footer);
          }
          const wikiButton = document.createElement('button');
          wikiButton.type = 'button';
          wikiButton.className = 'message-action chat-save-wiki-action';
          wikiButton.textContent = 'Wiki에 저장';
          footer.prepend(wikiButton);

          const strip = document.createElement('section');
          strip.className = 'chat-source-strip';
          strip.dataset.chatSourceStrip = '1';
          strip.setAttribute('aria-label', '응답 근거 1개');
          strip.innerHTML = [
            '<button type="button" class="chat-source-strip-toggle" data-chat-source-toggle aria-expanded="false" aria-controls="qaSourceBody">출처 1개</button>',
            '<div id="qaSourceBody" class="chat-source-strip-body" hidden>',
            '<div class="chat-source-strip-list">',
            '<button type="button" class="message-source-chip" data-chat-citation-id="D1" aria-pressed="false">',
            '<span class="message-source-id">D1</span>',
            '<span class="message-source-copy"><strong>고객 인터뷰 리포트_2026 Q2</strong><small>research/customer-interviews-2026-q2.md</small></span>',
            '</button>',
            '</div>',
            '<p class="chat-source-feedback neutral" role="status" hidden></p>',
            '</div>'
          ].join('');
          const sourceToggle = strip.querySelector('[data-chat-source-toggle]');
          const sourceBody = strip.querySelector('.chat-source-strip-body');
          sourceToggle.addEventListener('click', () => {
            const expanded = sourceToggle.getAttribute('aria-expanded') === 'true';
            sourceToggle.setAttribute('aria-expanded', String(!expanded));
            sourceBody.hidden = expanded;
          });
          assistant.insertBefore(strip, footer);
        }
      }

      if (prompt) {
        prompt.value = '';
        prompt.dispatchEvent(new Event('input', { bubbles: true }));
      }
      const scroll = document.querySelector('.workspace-message-stage');
      if (scroll) scroll.scrollTop = 0;
      await wait(220);
      return {
        ok: true,
        viewport: { width: innerWidth, height: innerHeight },
        messageCount: messageBox.querySelectorAll('article.message').length,
        consoleErrors: [...(window.__focusedCanvasQaErrors || [])]
      };
    })();
  `;
}

async function capture(client, fileName) {
  const screenshot: any = await client.send('Page.captureScreenshot', {
    format: 'png',
    fromSurface: true,
    captureBeyondViewport: false
  });
  const filePath = path.join(outputDir, fileName);
  fs.writeFileSync(filePath, Buffer.from(String(screenshot.data || ''), 'base64'));
  return filePath;
}

function imageDataUrl(filePath) {
  return `data:image/png;base64,${fs.readFileSync(filePath).toString('base64')}`;
}

async function renderComparisonBoard(client, fileName, html) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width: 1600,
    height: 920,
    deviceScaleFactor: 1,
    mobile: false
  });
  await client.evaluate(`
    (() => {
      document.open();
      document.write(${JSON.stringify(html)});
      document.close();
      return true;
    })();
  `);
  await client.evaluate(`
    Promise.all(Array.from(document.images).map((image) => image.complete
      ? Promise.resolve()
      : new Promise((resolve) => {
          image.addEventListener('load', resolve, { once: true });
          image.addEventListener('error', resolve, { once: true });
        }))).then(() => true);
  `);
  await sleep(160);
  return capture(client, fileName);
}

async function createComparisonBoards(client, implementationPath) {
  const source = imageDataUrl(sourceVisualPath);
  const implementation = imageDataUrl(implementationPath);
  const baseStyles = `
    * { box-sizing: border-box; }
    html, body { margin: 0; width: 100%; min-height: 100%; color: #17242b; background: #eef2f3; font-family: "Segoe UI", "Malgun Gothic", sans-serif; }
    body { padding: 26px; }
    h1 { margin: 0 0 6px; font-size: 23px; }
    .meta { margin: 0 0 20px; color: #607078; font-size: 13px; }
    .grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; }
    .card { overflow: hidden; border: 1px solid #cbd5d9; border-radius: 12px; background: #fff; box-shadow: 0 10px 24px rgba(28, 43, 51, .08); }
    .label { display: flex; justify-content: space-between; align-items: center; min-height: 42px; padding: 9px 14px; border-bottom: 1px solid #d8e0e3; font-size: 14px; font-weight: 700; }
    .label span { color: #728088; font-size: 12px; font-weight: 500; }
    img { display: block; }
  `;
  const fullHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${baseStyles}
    .full { width: 100%; height: 520px; object-fit: contain; object-position: top center; background: #fff; }
  </style></head><body>
    <h1>Focused Canvas · full-view comparison</h1>
    <p class="meta">Desktop state normalized to equal column width · deviceScaleFactor 1</p>
    <main class="grid">
      <section class="card"><div class="label">Source visual <span>1487 × 1058</span></div><img class="full" src="${source}" /></section>
      <section class="card"><div class="label">Rendered Electron implementation <span>1440 × 900</span></div><img class="full" src="${implementation}" /></section>
    </main>
  </body></html>`;
  const fullPath = await renderComparisonBoard(client, '08-comparison-full.png', fullHtml);

  const focusHtml = `<!doctype html><html><head><meta charset="utf-8"><style>${baseStyles}
    .section-title { grid-column: 1 / -1; margin: 4px 0 -8px; color: #405159; font-size: 14px; font-weight: 700; }
    .crop { position: relative; overflow: hidden; width: 100%; background: #fff; }
    .conversation { height: 500px; }
    .composer { height: 120px; }
    .source-conversation img { position: absolute; width: 1022px; max-width: none; left: -292px; top: -52px; }
    .implementation-conversation img { position: absolute; width: 1021px; max-width: none; left: -291px; top: -45px; }
    .source-composer img { position: absolute; width: 1022px; max-width: none; left: -292px; top: -608px; }
    .implementation-composer img { position: absolute; width: 1021px; max-width: none; left: -291px; top: -532px; }
  </style></head><body>
    <h1>Focused Canvas · focused-region comparison</h1>
    <p class="meta">Main conversation canvas and composer crops normalized to approximately 730 CSS px width</p>
    <main class="grid">
      <div class="section-title">Conversation hierarchy, typography, table, source placement</div>
      <section class="card"><div class="label">Source region</div><div class="crop conversation source-conversation"><img src="${source}" /></div></section>
      <section class="card"><div class="label">Implementation region</div><div class="crop conversation implementation-conversation"><img src="${implementation}" /></div></section>
      <div class="section-title">Composer height, grouping, copy, action placement</div>
      <section class="card"><div class="label">Source composer</div><div class="crop composer source-composer"><img src="${source}" /></div></section>
      <section class="card"><div class="label">Implementation composer</div><div class="crop composer implementation-composer"><img src="${implementation}" /></div></section>
    </main>
  </body></html>`;
  const focusPath = await renderComparisonBoard(client, '09-comparison-focus.png', focusHtml);
  return [fullPath, focusPath];
}

async function setViewport(client, width, height = 900) {
  await client.send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });
  await client.send('Page.reload');
  await evaluateWithRetry(client, "document.readyState === 'complete' && Boolean(document.querySelector('[data-view=\"workspace\"]'))");
}

async function main() {
  fs.mkdirSync(outputDir, { recursive: true });
  const port = await findFreePort();
  const isolated = await createIsolatedElectronEnv('local-rag-chat-focused-qa-');
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '--disable-gpu', '.'], {
    cwd: rootDir,
    env: {
      ...isolated.env,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1'
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let stderr = '';
  child.stderr?.on('data', (chunk) => {
    stderr += String(chunk || '').slice(-4000);
  });

  try {
    await waitForDebugger(port, 45000);
    const page = await pickPageTarget(port, 45000);
    const client = new CdpClient(page.webSocketDebuggerUrl);
    await client.connect();
    try {
      await client.send('Page.enable');
      await client.send('Runtime.enable');
      await client.send('Page.addScriptToEvaluateOnNewDocument', {
        source: `
          window.__focusedCanvasQaErrors = [];
          window.addEventListener('error', (event) => window.__focusedCanvasQaErrors.push(String(event.message || event.error || 'window_error')));
          window.addEventListener('unhandledrejection', (event) => window.__focusedCanvasQaErrors.push(String(event.reason || 'unhandled_rejection')));
          const originalConsoleError = console.error;
          console.error = (...args) => {
            window.__focusedCanvasQaErrors.push(args.map((value) => String(value)).join(' '));
            originalConsoleError.apply(console, args);
          };
        `
      });

      const captures = [];
      await setViewport(client, 1440, 900);
      let fixture: any = await client.evaluate(installFixtureExpression('empty'));
      assert(fixture?.ok === true, 'empty fixture failed');
      captures.push(await capture(client, '01-empty-1440x900.png'));

      await client.evaluate("document.getElementById('toggleWorkspaceChatControlsBtn')?.click(); true;");
      await sleep(220);
      const contextOpen = await client.evaluate("document.querySelector('.workspace-shell')?.dataset.contextOpen === 'true' && !document.getElementById('workspaceChatControlsPanel')?.hidden");
      assert(contextOpen === true, 'Context did not open for QA capture');
      captures.push(await capture(client, '02-context-open-1440x900.png'));

      await client.evaluate("document.getElementById('toggleWorkspaceChatControlsBtn')?.click(); true;");
      fixture = await client.evaluate(installFixtureExpression('conversation'));
      assert(fixture?.ok === true && fixture.messageCount === 2, 'conversation fixture failed');
      await client.evaluate(`
        (() => {
          const style = document.createElement('style');
          style.id = 'focusedCanvasQaBeforeStyle';
          style.textContent = '#view-workspace #chatMessages > .message.user { width: min(72%, 700px); max-width: 700px; }';
          document.head.appendChild(style);
          return true;
        })();
      `);
      captures.push(await capture(client, '00-before-conversation-1440x900.png'));
      await client.evaluate("document.getElementById('focusedCanvasQaBeforeStyle')?.remove(); true;");
      captures.push(await capture(client, '03-conversation-1440x900.png'));
      await client.evaluate("document.getElementById('chatPrompt')?.focus(); true;");
      await sleep(100);
      captures.push(await capture(client, '10-composer-focus-1440x900.png'));
      await client.evaluate("document.getElementById('chatPrompt')?.blur(); true;");

      const longDraft = await client.evaluate(`
        (() => {
          const prompt = document.getElementById('chatPrompt');
          prompt.value = Array.from({ length: 12 }, (_, index) => '고객 인터뷰 후속 분석 항목 ' + (index + 1)).join('\\n');
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
          return {
            height: Math.round(prompt.getBoundingClientRect().height),
            maxHeight: window.getComputedStyle(prompt).maxHeight,
            overflowY: window.getComputedStyle(prompt).overflowY
          };
        })();
      `);
      assert(longDraft.height > 42 && longDraft.height <= 240, `long draft height changed: ${JSON.stringify(longDraft)}`);
      captures.push(await capture(client, '04-long-draft-1440x900.png'));

      await client.evaluate(`
        (() => {
          const prompt = document.getElementById('chatPrompt');
          prompt.value = '';
          prompt.dispatchEvent(new Event('input', { bubbles: true }));
          document.querySelector('[data-chat-source-toggle]')?.click();
          return true;
        })();
      `);
      await sleep(180);
      const sourceOpen = await client.evaluate("document.querySelector('[data-chat-source-toggle]')?.getAttribute('aria-expanded') === 'true' && !document.querySelector('.chat-source-strip-body')?.hidden");
      assert(sourceOpen === true, 'source strip did not open for QA capture');
      captures.push(await capture(client, '05-citation-source-1440x900.png'));

      for (const width of [900, 760]) {
        await setViewport(client, width, 900);
        fixture = await client.evaluate(installFixtureExpression('conversation'));
        assert(fixture?.ok === true, `conversation fixture failed at ${width}px`);
        const compactState: any = await client.evaluate(`
          (() => {
            const shell = document.querySelector('.workspace-shell');
            const rail = document.getElementById('workspaceConversationRail');
            const trigger = document.getElementById('openConversationRailBtn');
            trigger?.click();
            const opened = shell?.dataset.railOpen === 'true';
            document.getElementById('view-workspace')?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
            return {
              overflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
              railPosition: window.getComputedStyle(rail).position,
              opened,
              closed: shell?.dataset.railOpen === 'false',
              focusReturned: document.activeElement === trigger
            };
          })();
        `);
        assert(compactState.overflowX === 0, `horizontal overflow at ${width}px`);
        assert(compactState.railPosition === 'fixed', `rail is not an overlay at ${width}px`);
        assert(compactState.opened && compactState.closed && compactState.focusReturned, `rail interaction failed at ${width}px`);
        await sleep(140);
        if (width === 900) {
          await client.evaluate(`
            (() => {
              const style = document.createElement('style');
              style.id = 'focusedCanvasQaBeforeStyle';
              style.textContent = [
                '#view-workspace .conversation-rail-open-btn { width: 100%; flex: 1 1 auto; border-color: var(--v3-accent); color: #fff; background: var(--v3-accent); }',
                '#view-workspace #chatMessages > .message.user { width: min(72%, 700px); max-width: 700px; }'
              ].join('');
              document.head.appendChild(style);
              return true;
            })();
          `);
          captures.push(await capture(client, '00-before-responsive-900x900.png'));
          await client.evaluate("document.getElementById('focusedCanvasQaBeforeStyle')?.remove(); true;");
          await sleep(80);
        }
        captures.push(await capture(client, width === 900 ? '06-conversation-900x900.png' : '07-conversation-760x900.png'));
      }

      const finalErrors: any = await client.evaluate("[...(window.__focusedCanvasQaErrors || [])]");
      const comparisonBoards = await createComparisonBoards(
        client,
        path.join(outputDir, '03-conversation-1440x900.png')
      );
      console.log(JSON.stringify({
        ok: true,
        outputDir,
        captures,
        comparisonBoards,
        interactions: ['Context toggle', 'citation source toggle', 'compact conversation rail open/Escape close/focus return'],
        consoleErrors: finalErrors,
        viewport: { desktop: '1440x900', compact: ['900x900', '760x900'], deviceScaleFactor: 1 }
      }));
    } finally {
      client.close();
    }
  } catch (err) {
    console.error(`CAPTURE FAIL: ${err.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
  } finally {
    killElectron(child);
  }
}

main();
