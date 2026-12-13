const { createHarness, waitFor, click, input, viewport, assert } = require('./chat-usability-smoke-utils');

async function run() {
  const harness = await createHarness('model-generation', { modelRows: [
    { id: 'gpt-4o-mini', supported_parameters: ['reasoning_effort', 'thinking_token_budget', 'max_completion_tokens'], reasoning_efforts: ['low', 'medium'], thinkingMandatory: false },
    { id: 'Qwen/Qwen3.8-27B' },
    { id: 'Qwen/Qwen3.5-27B' }, { id: 'Qwen/Qwen3.6-27B' }, { id: 'google/gemma-4-31B-it' },
    { id: 'Qwen/Qwen3.8-Flash-Next' }, { id: 'glm-5.3' }, { id: 'kimi-k3' },
    { id: 'unknown-model', owned_by: 'vllm' }
  ] });
  const { client } = harness;
  harness.responseMode('complete');
  const select = async (id, value) => {
    await client.evaluate(`(() => { const element = document.getElementById(${JSON.stringify(id)}); element.value = ${JSON.stringify(value)}; element.dispatchEvent(new Event('change', { bubbles: true })); return true; })()`);
  };
  const save = async () => {
    await waitFor(client, '!document.getElementById("saveConfigBtn").disabled');
    await click(client, '#saveConfigBtn');
    await waitFor(client, 'document.getElementById("adminDraftbar").hidden && !document.querySelector(".admin-page-host").inert');
  };
  const openModelSettings = async () => {
    await click(client, '[data-view="admin"]');
    await click(client, '[data-admin-page="settings"]');
    await click(client, '[data-admin-view="settings/model"]');
  };
  const request = async (extra = {}) => {
    const before = harness.requests.length;
    const result = await client.evaluate(`window.appApi.testChat(${JSON.stringify({
      model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'Return one short response.' }], stream: true,
      metadata: { rag: { enabled: false } }, ...extra
    })})`);
    assert(result.status === 200, 'Chat failed: ' + JSON.stringify(result));
    assert(harness.requests.length > before, 'Upstream request missing');
    return harness.requests.at(-1);
  };
  try {
    await openModelSettings();
    await waitFor(client, '!document.getElementById("adminReasoningBudgetTokens").disabled');
    assert(await client.evaluate('!document.getElementById("adminGenerationAdapter")'), 'Engine selection must not be exposed');
    await input(client, '#adminReasoningBudgetTokens', '-1');
    await input(client, '#adminMaxCompletionTokens', '8192');
    await select('adminReasoningEffort', 'medium');
    await input(client, '#adminContextWindowTokens', '65536');
    await select('adminEditModel', 'Qwen/Qwen3.8-27B');
    await input(client, '#adminContextWindowTokens', '32769');
    await click(client, '#adminDirtyCount');
    assert(await client.evaluate('document.querySelectorAll("#adminReviewList [data-admin-change-id=adminContextWindowTokens]").length === 2'), 'Both model context changes must appear in review');
    await click(client, '[data-admin-change-id="adminContextWindowTokens"][data-admin-change-model="gpt-4o-mini"]');
    await waitFor(client, 'document.activeElement.id === "adminContextWindowTokens" && document.activeElement.value === "65536"');
    await save();
    const config = await client.evaluate('window.appApi.getRuntimeConfig()');
    const upstream = (config.saved || config.config || config).upstream;
    assert(upstream.model === 'gpt-4o-mini', 'Editing a second model changed the default');
    assert(upstream.modelOverrides['Qwen/Qwen3.8-27B'].contextWindow === 32769, 'Second model context must preserve its exact value');
    const saved = upstream.modelOverrides['gpt-4o-mini'];
    assert(saved?.generation?.reasoningBudgetTokens === -1, 'Saved budget missing: ' + JSON.stringify(Object.keys(config)));
    assert(saved.generationAdapter == null, 'Engine choice must not be persisted');
    const body = await request();
    // The Codex Responses transport only forwards effort and the output token limit.
    const responses = Array.isArray(body.input);
    assert(responses
      ? body.thinking_token_budget == null && body.max_output_tokens === 8192 && body.reasoning?.effort === 'medium'
      : body.thinking_token_budget === -1 && body.max_completion_tokens === 8192 && body.reasoning_effort === 'medium',
    'Saved settings not sent: ' + JSON.stringify(body));
    const override = await request({ thinking_token_budget: 0, max_completion_tokens: 2048 });
    assert(responses
      ? override.thinking_token_budget == null && override.max_output_tokens === 2048
      : override.thinking_token_budget === 0 && override.max_completion_tokens === 2048 && override.reasoning_effort == null,
    'Request precedence failed: ' + JSON.stringify(override));
    const invalid = await client.evaluate(`window.appApi.testChat(${JSON.stringify({ model: 'gpt-4o-mini', messages: [{ role: 'user', content: 'test' }], reasoning_effort: 'medium', thinking_token_budget: 0, metadata: { rag: { enabled: false } } })})`);
    assert(invalid.status === 400, 'Conflicting settings should return HTTP 400: ' + JSON.stringify(invalid));
    await input(client, '#adminReasoningBudgetTokens', '-2');
    await select('adminEditModel', 'Qwen/Qwen3.8-27B');
    await click(client, '#saveConfigBtn');
    await waitFor(client, 'document.getElementById("adminEditModel").value === "gpt-4o-mini" && document.activeElement.id === "adminReasoningBudgetTokens"');
    assert(await client.evaluate('document.activeElement.value === "-2" && document.activeElement.getAttribute("aria-invalid") === "true"'), 'Invalid budget draft must survive the failed save');
    await harness.capture('invalid-budget');
    await input(client, '#adminReasoningBudgetTokens', '-1');
    await client.evaluate('document.querySelector(".admin-model-sheet").scrollIntoView({block:"start"}); true');
    const desktop = await harness.capture('desktop');
    await viewport(client, 760, 900);
    await client.evaluate('document.querySelector(".admin-model-sheet").scrollIntoView({block:"start"}); true');
    const narrow = await harness.capture('narrow');
    const bounds = await client.evaluate(`['adminReasoningEffort','adminReasoningBudgetTokens','adminMaxCompletionTokens'].map(id => {const rect=document.getElementById(id).getBoundingClientRect();return {id,left:rect.left,right:rect.right,width:rect.width};})`);
    assert(bounds.every(row => row.left >= 0 && row.right <= 760 && row.width > 100), 'Controls overflow narrow viewport: ' + JSON.stringify(bounds));
    await viewport(client, 1440, 900);
    await click(client, '#resetModelGenerationBtn');
    await save();
    const resetBody = await request();
    for (const key of ['reasoning_effort', 'thinking_token_budget', 'max_tokens', 'max_completion_tokens', 'max_output_tokens']) assert(resetBody[key] == null, 'Server default leaked ' + key);
    await client.evaluate('delete window.__chatSmokeRender; true');
    await client.send('Page.reload');
    await waitFor(client, 'window.__chatSmokeRender && document.querySelector("[data-view=admin]") && document.querySelector("#workspaceModelSelect option[value=\\"gpt-4o-mini\\"]")');
    await openModelSettings();
    await waitFor(client, '!document.getElementById("adminReasoningBudgetTokens").disabled');
    assert(await client.evaluate('document.getElementById("adminReasoningBudgetTokens").value === ""'), 'Reset did not survive reload');
    await select('adminEditModel', 'Qwen/Qwen3.8-27B');
    const qwenEfforts = await client.evaluate('Array.from(document.getElementById("adminReasoningEffort").options).map(option => option.value)');
    assert(JSON.stringify(qwenEfforts) === JSON.stringify(['', 'low', 'medium', 'xhigh']), 'Only documented Qwen effort levels may be offered: ' + JSON.stringify(qwenEfforts));
    assert(await client.evaluate('document.getElementById("adminReasoningBudgetTokens").closest("[data-admin-setting-id]").hidden'), 'Unknown numeric budget must be hidden');
    await select('adminReasoningEffort', 'medium');
    await save();
    const qwenBody = await request({ model: 'Qwen/Qwen3.8-27B' });
    assert((responses ? qwenBody.reasoning?.effort : qwenBody.reasoning_effort) === 'medium' && qwenBody.thinking_token_budget == null, 'Documented model effort must work without engine selection');
    assert(await client.evaluate('document.getElementById("adminModelSelect").value === "gpt-4o-mini" && document.getElementById("adminEditModel").value === "Qwen/Qwen3.8-27B"'), 'Save must keep the editor target independent from the default');
    await client.evaluate('document.querySelector(".admin-model-sheet").scrollIntoView({block:"start"}); true');
    const modelOnly = await harness.capture('model-only');
    for (const id of ['Qwen/Qwen3.5-27B', 'Qwen/Qwen3.6-27B', 'google/gemma-4-31B-it']) {
      await select('adminEditModel', id);
      assert(await client.evaluate('["adminReasoningEffort","adminReasoningBudgetTokens"].every(id => document.getElementById(id).closest("[data-admin-setting-id]").hidden)'), id + ': toggle models must not invent effort tiers');
    }
    for (const id of ['Qwen/Qwen3.8-Flash-Next', 'glm-5.3', 'kimi-k3']) {
      await select('adminEditModel', id);
      const expected = id.includes('Qwen') ? ['', 'low', 'medium', 'xhigh'] : ['', 'low', 'high', 'max'];
      const levels = await client.evaluate('Array.from(document.getElementById("adminReasoningEffort").options).map(option => option.value)');
      assert(JSON.stringify(levels) === JSON.stringify(expected), id + ': wrong levels ' + JSON.stringify(levels));
      await select('adminReasoningEffort', 'low');
      await input(client, '#adminMaxCompletionTokens', '8192');
      await save();
      const targetBody = await request({ model: id });
      assert((responses ? targetBody.reasoning?.effort : targetBody.reasoning_effort) === 'low' && (responses ? targetBody.max_output_tokens : targetBody.max_tokens) === 8192, id + ': saved controls not sent');
      assert(targetBody.thinking_token_budget == null, id + ': invented numeric budget');
    }
    const mandatoryModel = await harness.capture('mandatory-model');
    await select('adminEditModel', 'unknown-model');
    assert(await client.evaluate('["adminReasoningEffort","adminReasoningBudgetTokens"].every(id => document.getElementById(id).closest("[data-admin-setting-id]").hidden)'), 'Engine name must not manufacture reasoning support');
    await click(client, '#adminOpenSearch');
    await input(client, '#adminSettingsSearch', '추론 토큰 예산');
    assert(await client.evaluate('document.getElementById("adminReasoningBudgetTokens").closest("[data-admin-setting-id]").hidden'), 'Search must not reveal unsupported settings');
    await click(client, '[data-admin-search-result="adminReasoningBudgetTokens"]');
    await waitFor(client, 'document.activeElement.id === "adminReasoningBudgetTokens" && document.getElementById("adminEditModel").value === "gpt-4o-mini"');
    assert((await client.evaluate('window.__usabilityErrors')).length === 0, 'Renderer errors occurred');
    console.log(JSON.stringify({ ok: true, requests: harness.requests.length, desktop, narrow, modelOnly, mandatoryModel }));
  } catch (error) {
    console.error('UI failure screenshot: ' + await harness.capture('failure').catch(() => 'unavailable'));
    throw error;
  } finally { await harness.close(); }
}

run().catch(error => { console.error('SMOKE FAIL:', error); process.exitCode = 1; });
