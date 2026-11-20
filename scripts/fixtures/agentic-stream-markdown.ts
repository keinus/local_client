const assert = require('node:assert/strict');

async function checkAgenticStreamMarkdown(page) {
  const sample = await page.evaluate(async () => {
    const hook = (window as any).__agenticSmokeRender;
    const frame = () => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    const assistant = () => document.querySelector<HTMLElement>('#agenticMessages [data-agentic-segment-markdown="assistant"]');
    const reasoning = () => document.querySelector<HTMLElement>('#agenticMessages [data-agentic-segment-markdown="reasoning"]');
    const send = (event) => hook.streamEvent({ agentic: event });
    const textDelta = (text) => send({ type: 'text_delta', step: 1, callId: 'answer', text });
    const finishItem = (text) => send({ type: 'final_text', step: 1, callId: 'answer', text, output: { phase: 'final_answer' } });
    const seed = (runId, text) => hook.renderRun({ runId, status: 'running', agenticEvents: [
      { type: 'text_delta', step: 1, callId: 'answer', text }
    ] });

    const prefix = '\r\n \n```python\r\ndef check():';
    seed('markdown-chunk-boundaries', prefix);
    await frame();
    const firstHost = assistant();
    const originalNode = firstHost.firstChild;
    const range = document.createRange();
    range.setStart(originalNode, 3);
    range.setEnd(originalNode, 9);
    const selection = getSelection();
    selection.removeAllRanges();
    selection.addRange(range);
    const chunks = ['\r', '\n    ', 'return 1\n```', '\n\n\n\n'];
    for (const chunk of chunks) {
      textDelta(chunk);
      await frame();
    }
    const capped = firstHost.textContent;
    const selected = selection.toString();
    const retainedNode = assistant()?.firstChild === originalNode;
    selection.removeAllRanges();
    hook.refreshView({ preserveMessages: true, refreshRunId: 'markdown-chunk-boundaries' });
    await frame();
    const suffix = '\tend  \r\n';
    textDelta(suffix);
    await frame();
    const live = assistant()?.textContent;
    const source = prefix + chunks.join('') + suffix;
    hook.completeRun({ runId: 'markdown-chunk-boundaries', finalText: source });
    await frame();
    const code = assistant()?.querySelector('pre code')?.textContent;
    let copied = '';
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async value => { copied = value; } } });
    try {
      assistant()?.querySelector<HTMLButtonElement>('.message-copy-footer')?.click();
      await frame();
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard);
      else Reflect.deleteProperty(navigator, 'clipboard');
    }

    seed('initial-code-indent', '    ');
    await frame();
    textDelta('indented code');
    await frame();
    const initialIndent = assistant()?.textContent;

    seed('reasoning-markdown-boundaries', 'Working');
    for (const [callId, chunk] of [['reason-1', '**'], ['reason-1', '중요'], ['reason-1', '**'], ['reason-2', '다음']]) {
      send({ type: 'reasoning_delta', callId, reasoning: chunk });
      await frame();
    }
    const reasoningSource = reasoning()?.textContent;
    hook.completeRun({ runId: 'reasoning-markdown-boundaries', finalText: 'Working' });
    await frame();
    reasoning()?.closest('details')?.querySelector('summary')?.click();
    await frame();
    const emphasis = reasoning()?.querySelector('strong')?.textContent;
    const paragraphs = Array.from(reasoning()?.querySelectorAll('p') || [], paragraph => paragraph.textContent);

    const unchanged = '\r\n**unchanged**  \r\n\r\n';
    seed('explicit-completed-markdown', unchanged);
    await frame();
    const answerId = assistant()?.dataset.agenticSegmentId;
    finishItem(unchanged);
    await frame();
    const settled = assistant()?.querySelector('strong');
    const completionPromoted = settled?.textContent === 'unchanged' && assistant()?.dataset.agenticSegmentId === answerId;
    send({ type: 'text_delta', step: 1, callId: 'more', text: 'Next item' });
    hook.refreshView({ preserveMessages: true, refreshRunId: 'explicit-completed-markdown' });
    await frame();
    const settledKept = Boolean(settled) && assistant()?.querySelector('strong') === settled;

    seed('canonical-completed-markdown', '**partial**');
    await frame();
    finishItem('**updated**');
    await frame();
    const canonical = assistant()?.querySelector('strong')?.textContent;

    seed('ordinary-progress-markdown', '**earlier**');
    await frame();
    const progressHost = assistant();
    send({ type: 'tool_start', step: 1, callId: 'read', tool: 'read_file', input: { path: 'README.md' } });
    await frame();
    const progressKept = assistant() === progressHost && progressHost.textContent === '**earlier**';
    hook.completeRun({ runId: 'ordinary-progress-markdown', finalText: 'Done.' });
    await frame();
    const progressCompleted = assistant()?.querySelector('strong')?.textContent;

    hook.renderRun({ runId: 'markdown-placeholder', status: 'running', agenticEvents: [
      { type: 'text_delta', step: 1, text: '\n\n첫 문단\n\n\n\n' },
      { type: 'text_delta', step: 2, text: '다음 문단' }
    ] });
    const placeholder = assistant()?.textContent;
    await frame();
    const paragraph = assistant()?.querySelector('p')?.textContent;

    hook.renderRun({ runId: 'markdown-attempt-rollback', status: 'running' });
    const attemptDelta = (attemptId, text) => send({ type: 'text_delta', step: 1, callId: 'answer', attemptId, text });
    attemptDelta('discard', 'Discarded\n\n\n\n\t');
    await frame();
    attemptDelta('discard', 'queued');
    send({ type: 'model_attempt_superseded', step: 1, attemptId: 'discard', output: { liveOutputChars: 0, liveThinkingChars: 0 } });
    attemptDelta('keep', '    ');
    await frame();
    attemptDelta('keep', 'replacement');
    await frame();
    const replacement = assistant()?.textContent;
    return { capped, selected, retainedNode, live, source, code, copied, initialIndent, reasoningSource, emphasis, paragraphs,
      completionPromoted, settledKept, canonical, progressKept, progressCompleted, replacement, placeholder, paragraph };
  });

  const visibleCode = '```python\ndef check():\n    return 1\n```';
  assert.equal(sample.capped, visibleCode + '\n\n', 'Separate frames must retain Python indentation and cap visible trailing blank lines');
  assert.equal(sample.live, visibleCode + '\n\n\n\n\tend  \n', 'A later delta must recover previously hidden whitespace after a view refresh');
  assert.equal(sample.selected, 'python', 'Streaming must keep selected text');
  assert.ok(sample.retainedNode, 'Streaming must continue appending to the same DOM text node');
  assert.equal(sample.code?.replace(/\r\n/g, '\n').trimEnd(), 'def check():\n    return 1', 'Completed Markdown changed the code block');
  assert.equal(sample.copied, sample.source, 'Copy must preserve raw line endings, surrounding blank lines and hard breaks');
  assert.equal(sample.initialIndent, '    indented code', 'An initial whitespace-only delta can indent a Markdown code block');
  assert.equal(sample.reasoningSource, '**중요**\n\n다음', 'Reasoning must keep inline delimiters and the paragraph between separate items');
  assert.equal(sample.emphasis, '중요', 'Completed reasoning must render the streamed emphasis');
  assert.deepEqual(sample.paragraphs, ['중요', '다음']);
  assert.ok(sample.completionPromoted, 'An unchanged completed item must render Markdown immediately in the running turn');
  assert.ok(sample.settledKept, 'Another event must preserve the settled Markdown DOM');
  assert.equal(sample.canonical, 'updated', 'The completed Codex item must replace its partial Markdown immediately');
  assert.ok(sample.progressKept, 'A tool event must retain the live DOM of an ordinary in-progress message');
  assert.ok(sample.placeholder?.startsWith('첫 문단') && sample.paragraph === '첫 문단', 'The initial placeholder and mounted Markdown must both start at the first paragraph');
  assert.equal(sample.progressCompleted, 'earlier', 'Finishing the run must also render earlier progress as Markdown');
  assert.equal(sample.replacement, '    replacement', 'A rollback must discard queued text and the hidden whitespace of the old attempt');
}

module.exports = { checkAgenticStreamMarkdown };
