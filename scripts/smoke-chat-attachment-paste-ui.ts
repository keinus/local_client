/* eslint-disable no-console */
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');
const electronPath = require('electron');
const { replyCodexText, replyIfWorkspaceMemorySummary } = require('./fixtures/codex-responses');
const {
  assert,
  sleep,
  findFreePort,
  configureIsolatedApp,
  waitForDebugger,
  pickPageTarget,
  CdpClient
} = require('./cdp-smoke-utils');
const { resolveDataRoot, ensureDataLayout } = require('../src/paths');
const { ensureAgenticWorkspace } = require('../src/agentic/workspaceRegistry');

const rootDir = path.resolve(__dirname, '..', '..');

function randomPort() {
  return 9700 + Math.floor(Math.random() * 300);
}

function tempPortableDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-chat-paste-ui-'));
}

function killElectron(child) {
  if (!child || child.killed) return;
  if (process.platform === 'win32') {
    spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
    return;
  }
  child.kill('SIGTERM');
}

function createFakeUpstreamServer() {
  const requests = [];
  const waiters = [];
  const heldStreams = [];
  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && String(req.url || '').includes('/v1/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({
        object: 'list',
        data: [
          { id: 'gpt-4o-mini', object: 'model', owned_by: 'smoke' }
        ]
      }));
      return;
    }

    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = null;
      try {
        body = raw ? JSON.parse(raw) : null;
      } catch {
        body = null;
      }

      const responses = String(req.url || '').endsWith('/responses');
      if (req.method === 'POST' && (responses || String(req.url || '').includes('/v1/chat/completions'))) {
        if (responses && replyIfWorkspaceMemorySummary(body, res)) return;
        const request = { url: req.url, headers: req.headers, body, raw };
        requests.push(request);
        for (let index = waiters.length - 1; index >= 0; index -= 1) {
          const waiter = waiters[index];
          const expectedCount = Number(waiter.count || 1);
          if (requests.length < expectedCount) continue;
          waiters.splice(index, 1);
          waiter.resolve(requests[expectedCount - 1] || request);
        }
        if (responses) {
          const probe = JSON.stringify(body.input).includes('Workspace focus probe');
          if (!probe) return replyCodexText(res, 'image smoke ok');
          // Keep the final event pending while checking the next draft and input focus.
          replyCodexText({
            writeHead: (...args) => res.writeHead(...args),
            write: (chunk) => {
              if (chunk.startsWith('event: response.completed')) heldStreams.push({ response: res, finalEvent: chunk });
              else res.write(chunk);
            },
            end() {}
          }, 'workspace focus smoke ok');
          return;
        }
        if (body?.stream === true) {
          const requestText = JSON.stringify(body?.messages || []);
          const focusProbe = requestText.includes('Workspace focus probe');
          const responseText = focusProbe ? 'workspace focus smoke ok' : 'agentic image smoke ok';
          const created = Math.floor(Date.now() / 1000);
          const id = `chatcmpl-smoke-stream-${Date.now()}`;
          res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
          res.write(`data: ${JSON.stringify({
            id,
            object: 'chat.completion.chunk',
            created,
            model: body?.model || 'gpt-4o-mini',
            choices: [{ index: 0, delta: { content: responseText }, finish_reason: null }]
          })}\n\n`);
          if (focusProbe) {
            heldStreams.push({
              response: res,
              id,
              created,
              model: body?.model || 'gpt-4o-mini'
            });
          } else {
            res.write(`data: ${JSON.stringify({
              id,
              object: 'chat.completion.chunk',
              created,
              model: body?.model || 'gpt-4o-mini',
              choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
            })}\n\n`);
            res.write('data: [DONE]\n\n');
            res.end();
          }
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify({
          id: `chatcmpl-smoke-${Date.now()}`,
          object: 'chat.completion',
          created: Math.floor(Date.now() / 1000),
          model: body?.model || 'gpt-4o-mini',
          choices: [
            {
              index: 0,
              message: { role: 'assistant', content: 'paste smoke ok' },
              finish_reason: 'stop'
            }
          ],
          usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 }
        }));
        return;
      }

      res.writeHead(404, { 'Content-Type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: { message: 'not found' } }));
    });
  });

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      resolve({
        server,
        requests,
        waiters,
        heldStreams,
        baseUrl: `http://127.0.0.1:${address.port}`
      });
    });
  });
}

function releaseHeldStreams(fakeUpstream) {
  const streams = Array.isArray(fakeUpstream?.heldStreams) ? fakeUpstream.heldStreams.splice(0) : [];
  streams.forEach((held) => {
    const response = held?.response || held;
    if (!response.writableEnded && held?.finalEvent) response.write(held.finalEvent);
    if (!response.writableEnded && held?.id) {
      response.write(`data: ${JSON.stringify({
        id: held.id,
        object: 'chat.completion.chunk',
        created: held.created,
        model: held.model,
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }]
      })}\n\n`);
      response.write('data: [DONE]\n\n');
    }
    if (!response.writableEnded) response.end();
  });
}

function waitForUpstreamRequest(fakeUpstream, timeoutMs = 30000) {
  if (fakeUpstream.requests.length) return Promise.resolve(fakeUpstream.requests[0]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error('upstream_request_timeout'));
    }, timeoutMs);
    fakeUpstream.waiters.push({
      count: 1,
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      }
    });
  });
}

function waitForUpstreamRequestCount(fakeUpstream, count, timeoutMs = 30000) {
  if (fakeUpstream.requests.length >= count) return Promise.resolve(fakeUpstream.requests[count - 1]);
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`upstream_request_timeout:${count}`));
    }, timeoutMs);
    fakeUpstream.waiters.push({
      count,
      resolve: (value) => {
        clearTimeout(timer);
        resolve(value);
      }
    });
  });
}

function closeFakeUpstreamServer(fakeUpstream) {
  return new Promise((resolve) => {
    releaseHeldStreams(fakeUpstream);
    if (!fakeUpstream?.server?.listening) {
      resolve(null);
      return;
    }
    fakeUpstream.server.close(() => resolve(null));
  });
}

function summarizeUpstreamRequest(request) {
  const payload = request?.body || {};
  const messages = Array.isArray(payload.input) ? payload.input : payload.messages || [];
  const isImage = (part) => part?.type === 'image_url' || part?.type === 'input_image';
  const isText = (part) => part?.type === 'text' || part?.type === 'input_text';
  const userMessages = messages.filter((message) => message && message.role === 'user');
  const user = [...userMessages].reverse().find((message) => {
    const content = message?.content;
    return Array.isArray(content) && content.some(isImage);
  }) || userMessages[userMessages.length - 1] || {};
  const content = user.content;
  const parts = Array.isArray(content) ? content : [{ type: 'text', text: String(content || '') }];
  const text = parts
    .filter(isText)
    .map((part) => String(part.text || ''))
    .join('\n');
  const imageUrls = parts
    .filter(isImage)
    .map((part) => String(part.image_url?.url || part.image_url || ''));
  return {
    url: String(request?.url || ''),
    model: String(payload.model || ''),
    stream: Boolean(payload.stream),
    toolCount: Array.isArray(payload.tools) ? payload.tools.length : 0,
    userContentIsArray: Array.isArray(content),
    textPartCount: parts.filter(isText).length,
    imagePartCount: imageUrls.length,
    hasPrompt: text.includes('Please inspect attachments'),
    hasFocusPrompt: text.includes('Workspace focus probe'),
    hasAgenticPrompt: text.includes('Please inspect agentic screenshot'),
    hasAttachedBlock: text.includes('<attached_file'),
    hasTextFileName: text.includes('name="paste-smoke.txt"'),
    hasTextMime: text.includes('mime="text/plain"'),
    hasTextBody: text.includes('hello from pasted text attachment'),
    textIncludesImageUrl: text.includes('data:image/'),
    imageUrlStartsWithJpeg: imageUrls.some((url) => url.startsWith('data:image/jpeg;base64,'))
  };
}

function buildPasteExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 100) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      function pasteClipboardFiles(target, files) {
        const event = new Event('paste', { bubbles: true, cancelable: true });
        const clipboardData = {
          files,
          items: files.map((file) => ({
            kind: 'file',
            type: file.type,
            getAsFile: () => new File([file], file.type.startsWith('image/') ? '' : file.name, {
              type: file.type,
              lastModified: Number(file.lastModified || Date.now()) + 1
            })
          }))
        };
        Object.defineProperty(event, 'clipboardData', {
          configurable: true,
          enumerable: true,
          value: clipboardData
        });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      }

      async function pngFile() {
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#1c7b6f';
        ctx.fillRect(0, 0, 2, 2);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('png_blob_failed');
        return new File([blob], 'paste-smoke.png', { type: 'image/png', lastModified: Date.now() });
      }

      await waitFor('app_api', () => window.appApi && typeof window.appApi.saveChatAttachment === 'function');
      document.querySelector('[data-view="workspace"]')?.click();
      const prompt = await waitFor('chat_prompt', () => document.getElementById('chatPrompt'));
      const streamToggle = document.getElementById('sessionStream');
      if (streamToggle && streamToggle.checked) {
        streamToggle.checked = false;
        streamToggle.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.getElementById('clearChatPromptBtn')?.click();
      await waitFor('preview_empty', () => document.querySelectorAll('#chatAttachmentPreview .chat-attachment-chip').length === 0);

      const image = await pngFile();
      const text = new File(['hello from pasted text attachment\\n'], 'paste-smoke.txt', { type: 'text/plain', lastModified: Date.now() });
      const prevented = pasteClipboardFiles(prompt, [image, text]);

      const started = Date.now();
      while (Date.now() - started < 10000) {
        const chipCount = document.querySelectorAll('#chatAttachmentPreview .chat-attachment-chip').length;
        const imageReady = Boolean(document.querySelector('#chatAttachmentPreview .chat-attachment-chip img'));
        const textReady = [...document.querySelectorAll('#chatAttachmentPreview .chat-attachment-chip')].some((row) => row.classList.contains('text-attachment'));
        if (chipCount === 2 && imageReady && textReady) break;
        await wait(100);
      }

      const chips = [...document.querySelectorAll('#chatAttachmentPreview .chat-attachment-chip')].map((row) => ({
        text: row.textContent || '',
        image: Boolean(row.querySelector('img')),
        textAttachment: row.classList.contains('text-attachment')
      }));
      const sourcePolicyUi = { label: document.getElementById('chatSourceModeLabel')?.textContent, checked: document.getElementById('sessionRagEnabled')?.checked, disabled: document.getElementById('sessionRagEnabled')?.disabled, hidden: document.getElementById('sessionRagEnabled')?.hidden };
      const streamToggleAfterPaste = document.getElementById('sessionStream');
      if (streamToggleAfterPaste && streamToggleAfterPaste.checked) {
        streamToggleAfterPaste.click();
        await waitFor('stream_toggle_off', () => {
          const toggle = document.getElementById('sessionStream');
          return toggle && !toggle.checked;
        });
      }
      prompt.value = 'Please inspect attachments';
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      document.getElementById('sendChatBtn')?.click();
      return {
        ok: true,
        prevented,
        sourcePolicyUi,
        chipCount: chips.length,
        imageChips: chips.filter((row) => row.image).length,
        textChips: chips.filter((row) => row.textAttachment).length,
        chipText: chips.map((row) => row.text).join('\\n'),
        notice: document.getElementById('chatSystemMessage')?.textContent || ''
      };
    })();
  `;
}

function buildWorkspaceFocusExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 50) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      await waitFor('workspace_ready', () => {
        const prompt = document.getElementById('chatPrompt');
        const send = document.getElementById('sendChatBtn');
        return prompt && send && send.textContent?.trim() === '보내기';
      });
      document.querySelector('[data-view="workspace"]')?.click();
      const streamToggle = document.getElementById('sessionStream');
      if (streamToggle && !streamToggle.checked) {
        streamToggle.checked = true;
        streamToggle.dispatchEvent(new Event('change', { bubbles: true }));
      }
      document.getElementById('clearChatPromptBtn')?.click();
      const prompt = await waitFor('focus_prompt', () => document.getElementById('chatPrompt'));
      const composingEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true
      });
      prompt.dispatchEvent(composingEnter);
      prompt.focus();
      prompt.value = 'Workspace focus probe';
      prompt.dispatchEvent(new Event('input', { bubbles: true }));
      const sendButton = document.getElementById('sendChatBtn');
      sendButton.focus();
      sendButton.click();

      await waitFor('stream_visible_before_eof', () => (
        document.getElementById('chatMessages')?.textContent || ''
      ).includes('workspace focus smoke ok'));
      const duringPrompt = document.getElementById('chatPrompt');
      duringPrompt.focus();
      const during = {
        sameNode: duringPrompt === prompt,
        connected: Boolean(duringPrompt?.isConnected),
        activeId: document.activeElement?.id || '',
        disabled: Boolean(duringPrompt?.disabled),
        readOnly: Boolean(duringPrompt?.readOnly),
        sendLabel: document.getElementById('sendChatBtn')?.textContent?.trim() || ''
      };

      duringPrompt.value = 'draft while response finishes';
      duringPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      sendButton.focus();
      return {
        ok: true,
        composingDefaultPrevented: composingEnter.defaultPrevented,
        during
      };
    })();
  `;
}

function buildWorkspaceFocusAfterExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      while (Date.now() - started < 30000) {
        if (document.getElementById('sendChatBtn')?.textContent?.trim() === '보내기') break;
        await wait(50);
      }
      await wait(100);
      const prompt = document.getElementById('chatPrompt');
      const focusProbe = document.createElement('div');
      focusProbe.style.outline = '2px solid var(--v3-accent-strong)';
      focusProbe.style.position = 'fixed';
      focusProbe.style.visibility = 'hidden';
      document.body.appendChild(focusProbe);
      const expectedFocusRing = window.getComputedStyle(focusProbe).outline;
      focusProbe.remove();
      return {
        ok: document.getElementById('sendChatBtn')?.textContent?.trim() === '보내기',
        connected: Boolean(prompt?.isConnected),
        activeId: document.activeElement?.id || '',
        disabled: Boolean(prompt?.disabled),
        readOnly: Boolean(prompt?.readOnly),
        value: prompt?.value || '',
        boxShadow: prompt ? window.getComputedStyle(prompt).boxShadow : '',
        focusVisible: Boolean((prompt?.shadowRoot?.activeElement || prompt)?.matches(':focus-visible')),
        composerFocusWithin: Boolean(prompt?.closest?.('.composer-shell')?.matches?.(':focus-within')),
        composerOutline: prompt?.closest?.('.composer-shell')
          ? window.getComputedStyle(prompt.closest('.composer-shell')).outline
          : '',
        expectedFocusRing
      };
    })();
  `;
}

function buildResponsiveScrimSetupExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      document.querySelector('[data-view="workspace"]')?.click();
      document.querySelector('[data-workspace-mode="chat"]')?.click();
      while (Date.now() - started < 30000 && !document.getElementById('chatPrompt')) await wait(50);
      document.body.classList.remove('nav-open');
      document.getElementById('openNavBtn')?.click();
      while (Date.now() - started < 30000 && !document.body.classList.contains('nav-open')) await wait(50);
      const prompt = document.getElementById('chatPrompt');
      const rect = prompt?.getBoundingClientRect();
      if (!rect) return { ok: false, reason: 'missing_chat_prompt' };
      const x = Math.round(rect.left + (rect.width / 2));
      const y = Math.round(rect.top + (rect.height / 2));
      const scrim = document.getElementById('navScrim');
      return {
        ok: document.body.classList.contains('nav-open'),
        x,
        y,
        hitId: document.elementFromPoint(x, y)?.id || '',
        scrimTabIndex: Number(scrim?.tabIndex)
      };
    })();
  `;
}

function buildResponsiveScrimAfterExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      const started = Date.now();
      while (Date.now() - started < 5000 && document.body.classList.contains('nav-open')) await wait(25);
      await wait(50);
      return {
        navClosed: !document.body.classList.contains('nav-open'),
        activeId: document.activeElement?.id || ''
      };
    })();
  `;
}

function buildAgenticPasteExpression() {
  return `
    (async () => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
      async function waitFor(label, predicate, timeoutMs = 30000, stepMs = 100) {
        const started = Date.now();
        while (Date.now() - started < timeoutMs) {
          const value = await predicate();
          if (value) return value;
          await wait(stepMs);
        }
        throw new Error('wait_timeout:' + label);
      }

      function pasteClipboardFiles(target, files) {
        const event = new Event('paste', { bubbles: true, cancelable: true });
        const clipboardData = {
          files,
          items: files.map((file) => ({
            kind: 'file',
            type: file.type,
            getAsFile: () => new File([file], file.type.startsWith('image/') ? '' : file.name, {
              type: file.type,
              lastModified: Number(file.lastModified || Date.now()) + 1
            })
          }))
        };
        Object.defineProperty(event, 'clipboardData', {
          configurable: true,
          enumerable: true,
          value: clipboardData
        });
        target.dispatchEvent(event);
        return event.defaultPrevented;
      }

      async function pngFile() {
        const canvas = document.createElement('canvas');
        canvas.width = 2;
        canvas.height = 2;
        const ctx = canvas.getContext('2d');
        ctx.fillStyle = '#8a4bd1';
        ctx.fillRect(0, 0, 2, 2);
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
        if (!blob) throw new Error('agentic_png_blob_failed');
        return new File([blob], 'agentic-paste-smoke.png', { type: 'image/png', lastModified: Date.now() });
      }

      await waitFor('app_api', () => window.appApi && typeof window.appApi.saveChatAttachment === 'function' && typeof window.appApi.startAgenticRun === 'function');
      const agenticNav = await waitFor('agentic_nav', () => [...document.querySelectorAll('[data-view]')].find((button) => button.dataset.view === 'agentic'));
      agenticNav.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      await waitFor('agentic_view_active', () => {
        const view = document.getElementById('view-agentic');
        return view && !view.classList.contains('hidden');
      });
      const prompt = await waitFor('agentic_prompt', () => document.getElementById('agenticTaskPrompt'));
      await waitFor('agentic_workspace_ready', () => {
        const currentPrompt = document.getElementById('agenticTaskPrompt');
        const start = document.getElementById('startAgenticRunBtn');
        return currentPrompt && !currentPrompt.disabled && start;
      });
      const debug = { bubbleCount: 0, targetId: '', fileCount: 0, itemCount: 0, defaultPrevented: false, errors: [] };
      const errorHandler = (event) => {
        debug.errors.push(event?.message || String(event?.error || 'window_error'));
      };
      window.addEventListener('error', errorHandler);
      document.getElementById('view-agentic')?.addEventListener('paste', (event) => {
        debug.bubbleCount += 1;
        debug.targetId = event.target?.id || '';
        debug.fileCount = event.clipboardData?.files?.length || 0;
        debug.itemCount = event.clipboardData?.items?.length || 0;
        debug.defaultPrevented = event.defaultPrevented;
      });
      const nextPrompt = await waitFor('agentic_prompt_connected', () => {
        const currentPrompt = document.getElementById('agenticTaskPrompt');
        return currentPrompt && currentPrompt.isConnected && currentPrompt.closest('#view-agentic') ? currentPrompt : null;
      });
      nextPrompt.value = '';
      nextPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      const composingEnter = new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        isComposing: true
      });
      nextPrompt.dispatchEvent(composingEnter);
      nextPrompt.value = 'menu focus draft';
      nextPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      nextPrompt.focus();
      nextPrompt.setSelectionRange(2, 8, 'forward');
      document.getElementById('attachAgenticFileBtn')?.click();
      await waitFor('agentic_command_menu_open', () => document.getElementById('agenticCommandMenu'));
      const menuPrompt = await waitFor('agentic_prompt_after_menu_open', () => document.getElementById('agenticTaskPrompt'));
      const menuOpenFocus = {
        oldConnected: nextPrompt.isConnected,
        active: document.activeElement === menuPrompt,
        value: menuPrompt.value || '',
        start: Number(menuPrompt.selectionStart || 0),
        end: Number(menuPrompt.selectionEnd || 0)
      };
      menuPrompt.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
      const menuClosedPrompt = await waitFor('agentic_prompt_after_menu_close', () => {
        const currentPrompt = document.getElementById('agenticTaskPrompt');
        return !document.getElementById('agenticCommandMenu') && currentPrompt?.isConnected
          ? currentPrompt
          : null;
      });
      const menuCloseFocus = {
        oldConnected: menuPrompt.isConnected,
        active: document.activeElement === menuClosedPrompt,
        value: menuClosedPrompt.value || '',
        start: Number(menuClosedPrompt.selectionStart || 0),
        end: Number(menuClosedPrompt.selectionEnd || 0)
      };
      const image = await pngFile();
      const prevented = pasteClipboardFiles(menuClosedPrompt, [image]);
      try {
        await waitFor('agentic_image_chip', () => {
          const chips = document.querySelectorAll('#agenticAttachmentPreview .chat-attachment-chip');
          const imageChips = document.querySelectorAll('#agenticAttachmentPreview .chat-attachment-chip img');
          return chips.length === 1 && imageChips.length === 1;
        });
      } catch (err) {
        return {
          ok: false,
          prevented,
          debug,
          error: err?.message || String(err || 'agentic_chip_timeout'),
          previewHtml: document.getElementById('agenticAttachmentPreview')?.innerHTML || '',
          previewHidden: document.getElementById('agenticAttachmentPreview')?.classList.contains('hidden') || false,
          runEventsText: document.getElementById('agenticTodoPanelMount')?.textContent || '',
          bodyText: String(document.body?.textContent || '').slice(0, 1200)
        };
      }
      const chips = [...document.querySelectorAll('#agenticAttachmentPreview .chat-attachment-chip')].map((row) => ({
        text: row.textContent || '',
        image: Boolean(row.querySelector('img'))
      }));
      const runPrompt = await waitFor('agentic_prompt_after_attachment', () => document.getElementById('agenticTaskPrompt'));
      const attachmentFocus = {
        oldConnected: menuClosedPrompt.isConnected,
        active: document.activeElement === runPrompt,
        value: runPrompt.value || '',
        start: Number(runPrompt.selectionStart || 0),
        end: Number(runPrompt.selectionEnd || 0)
      };
      runPrompt.value = 'Please inspect agentic screenshot';
      runPrompt.dispatchEvent(new Event('input', { bubbles: true }));
      await waitFor('agentic_start_enabled', () => {
        const button = document.getElementById('startAgenticRunBtn');
        return button && !button.disabled;
      });
      document.getElementById('startAgenticRunBtn')?.click();
      return {
        ok: true,
        prevented,
        composingDefaultPrevented: composingEnter.defaultPrevented,
        menuOpenFocus,
        menuCloseFocus,
        attachmentFocus,
        chipCount: chips.length,
        imageChips: chips.filter((row) => row.image).length,
        chipText: chips.map((row) => row.text).join('\\n')
      };
    })();
  `;
}

async function main() {
  const port = await findFreePort();
  const portableDir = tempPortableDir();
  const smokeEnv = {
    ...process.env,
    PORTABLE_EXECUTABLE_DIR: portableDir,
    PERSONAL_ARCHIVE_ALLOW_MULTIPLE_INSTANCES_FOR_SMOKE: '1'
  };
  const dataRoot = resolveDataRoot({ env: smokeEnv });
  ensureDataLayout(dataRoot);
  const fakeUpstream: any = await createFakeUpstreamServer();
  await configureIsolatedApp(dataRoot, {
    upstreamBaseUrl: fakeUpstream.baseUrl,
    upstreamModel: 'gpt-4o-mini'
  });
  const workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'local-rag-agentic-paste-workspace-'));
  ensureAgenticWorkspace(dataRoot, workspaceRoot);
  const child = spawn(electronPath, [`--remote-debugging-port=${port}`, '.'], {
    cwd: rootDir,
    env: {
      ...smokeEnv,
      ELECTRON_DISABLE_SECURITY_WARNINGS: '1',
      UPSTREAM_BASE_URL: fakeUpstream.baseUrl,
      UPSTREAM_MODEL: 'gpt-4o-mini'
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
      const result: any = await client.evaluate(buildPasteExpression());
      assert(result?.ok === true, 'expected paste result');
      assert(result.sourcePolicyUi?.label === '사용 자료: 첨부 2개' && result.sourcePolicyUi?.checked === false && result.sourcePolicyUi?.disabled === true && result.sourcePolicyUi?.hidden === true, 'attachment source label and hidden knowledge toggle must match backend policy: ' + JSON.stringify(result));
      assert(result.prevented === true, 'paste handler should prevent default when files are attached');
      assert(result.chipCount === 2, `expected 2 attachment chips, got ${result.chipCount}: ${result.chipText}; notice=${result.notice}`);
      assert(result.imageChips === 1, `expected 1 pasted image chip, got ${result.imageChips}: ${result.chipText}; notice=${result.notice}`);
      assert(result.textChips === 1, `expected 1 pasted text chip, got ${result.textChips}: ${result.chipText}; notice=${result.notice}`);
      assert(String(result.chipText || '').includes('paste-smoke.txt'), `pasted text filename should be visible: ${result.chipText}`);
      const upstreamRequest = await waitForUpstreamRequest(fakeUpstream, 30000);
      const upstreamSummary = summarizeUpstreamRequest(upstreamRequest);
      assert(['/responses', '/v1/chat/completions'].some((suffix) => upstreamSummary.url.endsWith(suffix)), `expected upstream generation request: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.model === 'gpt-4o-mini', `expected smoke model in upstream payload: ${JSON.stringify(upstreamSummary)}`);
      // The provider collects upstream SSE even when the renderer requests a non-stream reply.
      assert(upstreamSummary.stream === true, `expected streaming upstream transport: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.userContentIsArray === true, `mixed text/image attachments should send multi-part user content: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.textPartCount === 1, `expected one text content part: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.imagePartCount === 1, `expected one image_url content part: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.hasPrompt === true, `prompt text missing from upstream payload: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.hasAttachedBlock === true, `text attachment block missing from upstream payload: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.hasTextFileName === true, `text attachment filename missing from upstream payload: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.hasTextMime === true, `text attachment MIME missing from upstream payload: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.hasTextBody === true, `text attachment body missing from upstream payload: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.textIncludesImageUrl === false, `image data URL leaked into upstream text payload: ${JSON.stringify(upstreamSummary)}`);
      assert(upstreamSummary.imageUrlStartsWithJpeg === true, `image_url part should contain normalized JPEG data URL: ${JSON.stringify(upstreamSummary)}`);
      const focusDuring: any = await client.evaluate(buildWorkspaceFocusExpression());
      assert(focusDuring?.ok === true, `expected workspace focus result: ${JSON.stringify(focusDuring)}`);
      assert(focusDuring.composingDefaultPrevented === false, 'composing Enter should not submit or prevent default in Workspace Chat');
      assert(focusDuring.during?.sameNode === true && focusDuring.during?.connected === true, `workspace prompt should remain connected during streaming: ${JSON.stringify(focusDuring)}`);
      assert(focusDuring.during?.activeId === 'chatPrompt', `workspace prompt should stay focused before the terminal stream event: ${JSON.stringify(focusDuring)}`);
      assert(focusDuring.during?.disabled === false && focusDuring.during?.readOnly === false, `workspace prompt should stay editable before the terminal stream event: ${JSON.stringify(focusDuring)}`);
      assert(focusDuring.during?.sendLabel === '중지', `request should still be active before the terminal stream event: ${JSON.stringify(focusDuring)}`);
      const focusRequest = await waitForUpstreamRequestCount(fakeUpstream, 2, 30000);
      const focusSummary = summarizeUpstreamRequest(focusRequest);
      assert(focusSummary.stream === true && focusSummary.hasFocusPrompt === true, `expected focus probe stream request: ${JSON.stringify(focusSummary)}`);
      releaseHeldStreams(fakeUpstream);
      const focusAfter: any = await client.evaluate(buildWorkspaceFocusAfterExpression());
      const focusResult = { ...focusDuring, after: focusAfter };
      assert(focusAfter?.ok === true && focusAfter.connected === true, `workspace prompt should remain connected after request release: ${JSON.stringify(focusResult)}`);
      assert(focusAfter.activeId === 'chatPrompt', `workspace prompt focus should survive request release: ${JSON.stringify(focusResult)}`);
      assert(focusAfter.disabled === false && focusAfter.readOnly === false, `workspace prompt should be editable after request release: ${JSON.stringify(focusResult)}`);
      assert(focusAfter.value === 'draft while response finishes', `workspace draft should survive history refresh: ${JSON.stringify(focusResult)}`);
      assert(focusAfter.focusVisible === true && focusAfter.composerFocusWithin === true, `focused workspace prompt should own the composer focus state: ${JSON.stringify(focusResult)}`);
      assert(focusAfter.composerOutline === focusAfter.expectedFocusRing, `focused workspace composer should expose the design-token focus ring: ${JSON.stringify(focusResult)}`);
      await client.send('Emulation.setDeviceMetricsOverride', {
        width: 760,
        height: 800,
        deviceScaleFactor: 1,
        mobile: false
      });
      const responsiveBefore: any = await client.evaluate(buildResponsiveScrimSetupExpression());
      assert(responsiveBefore?.ok === true, `responsive nav should open over Workspace Chat: ${JSON.stringify(responsiveBefore)}`);
      assert(responsiveBefore.hitId === 'navScrim', `responsive prompt click point should be covered by navScrim: ${JSON.stringify(responsiveBefore)}`);
      assert(responsiveBefore.scrimTabIndex === -1, `navScrim should stay outside keyboard tab order: ${JSON.stringify(responsiveBefore)}`);
      await client.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: responsiveBefore.x, y: responsiveBefore.y });
      await client.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: responsiveBefore.x, y: responsiveBefore.y, button: 'left', clickCount: 1 });
      await client.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: responsiveBefore.x, y: responsiveBefore.y, button: 'left', clickCount: 1 });
      const responsiveAfter: any = await client.evaluate(buildResponsiveScrimAfterExpression());
      await client.send('Emulation.clearDeviceMetricsOverride');
      const responsiveResult = { before: responsiveBefore, after: responsiveAfter };
      assert(responsiveAfter?.navClosed === true, `first physical scrim click should close responsive nav: ${JSON.stringify(responsiveResult)}`);
      assert(responsiveAfter.activeId === 'chatPrompt', `first physical scrim click over the composer should focus chatPrompt: ${JSON.stringify(responsiveResult)}`);
      const agenticResult: any = await client.evaluate(buildAgenticPasteExpression());
      assert(agenticResult?.ok === true, `expected agentic paste result: ${JSON.stringify(agenticResult)}`);
      assert(agenticResult.prevented === true, 'agentic paste handler should prevent default when image is attached');
      assert(agenticResult.composingDefaultPrevented === false, 'composing Enter should not submit or prevent default in Agentic Chat');
      assert(agenticResult.menuCloseFocus?.active === true, `Agentic prompt should preserve focus when the command menu closes: ${JSON.stringify(agenticResult)}`);
      assert(agenticResult.menuCloseFocus?.value === 'menu focus draft' && agenticResult.menuCloseFocus?.start === 2 && agenticResult.menuCloseFocus?.end === 8, `Agentic prompt should preserve draft selection after menu dismissal: ${JSON.stringify(agenticResult)}`);
      assert(agenticResult.attachmentFocus?.active === true, `Agentic attachment rerender should restore the live prompt focus: ${JSON.stringify(agenticResult)}`);
      assert(agenticResult.attachmentFocus?.value === 'menu focus draft' && agenticResult.attachmentFocus?.start === 2 && agenticResult.attachmentFocus?.end === 8, `Agentic attachment rerender should preserve draft selection: ${JSON.stringify(agenticResult)}`);
      assert(agenticResult.chipCount === 1, `expected 1 agentic attachment chip, got ${agenticResult.chipCount}: ${agenticResult.chipText}`);
      assert(agenticResult.imageChips === 1, `expected 1 agentic pasted image chip, got ${agenticResult.imageChips}: ${agenticResult.chipText}`);
      const agenticRequest = await waitForUpstreamRequestCount(fakeUpstream, 3, 45000);
      const agenticSummary = summarizeUpstreamRequest(agenticRequest);
      assert(['/responses', '/v1/chat/completions'].some((suffix) => agenticSummary.url.endsWith(suffix)), `expected agentic upstream generation request: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.model === 'gpt-4o-mini', `expected agentic smoke model in upstream payload: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.stream === true, `expected agentic stream upstream payload: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.userContentIsArray === true, `agentic image attachment should send multi-part user content: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.textPartCount === 1, `expected one agentic text content part: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.imagePartCount === 1, `expected one agentic image_url content part: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.hasAgenticPrompt === true, `agentic prompt text missing from upstream payload: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.textIncludesImageUrl === false, `agentic image data URL leaked into text payload: ${JSON.stringify(agenticSummary)}`);
      assert(agenticSummary.imageUrlStartsWithJpeg === true, `agentic image_url part should contain normalized JPEG data URL: ${JSON.stringify(agenticSummary)}`);
      console.log(JSON.stringify({ ok: true, result, upstreamSummary, focusResult, focusSummary, responsiveResult, agenticResult, agenticSummary }));
    } finally {
      client.close();
    }
  } catch (err) {
    console.error(`SMOKE FAIL: ${err.message}`);
    if (stderr) console.error(stderr);
    process.exitCode = 1;
  } finally {
    killElectron(child);
    await closeFakeUpstreamServer(fakeUpstream);
  }
}

main();
