// Protocol fixture for runtime/transport tests. Callers supply the task outcomes;
// this does not simulate or test natural-language intent recognition.
function completionProtocolReply(body, outcomes: any = [{ kind: 'answer' }], reviewOverride?) {
  const prompt = String(body.messages?.[0]?.content || '');
  if (!prompt.startsWith('Define task completion requirements') && !prompt.startsWith('Evaluate a candidate answer against the fixed')) return null;
  const input = JSON.parse(body.messages[1].content);
  if (prompt.startsWith('Define task')) {
    const rows = typeof outcomes === 'function' ? outcomes(input) : outcomes;
    return JSON.stringify({ documentReview: null, requirements: rows.map((row, index) => ({ id: `r${index}`, description: `Requested ${row.kind} outcome`,
      sourceField: 'actualUserRequest', ...row })) });
  }
  if (reviewOverride) return JSON.stringify(reviewOverride(input));
  return JSON.stringify({ requirements: input.contract.requirements.map((row) => {
    const evidence = input.observations.filter((item) => item.kind === (row.kind === 'check' ? 'execution' : row.kind)
      && (!row.path || row.path === item.path)
      && (row.kind !== 'artifact' || (item.exists && item.readable)));
    return { id: row.id, status: evidence.length ? 'satisfied' : 'missing', blockingKind: row.kind,
      evidenceIds: evidence.map((item) => item.id), reason: 'Fixture evidence.' };
  }), claims: [] });
}

function respondCompletionProtocol(res, body, outcomes?) {
  const content = completionProtocolReply(body, outcomes);
  if (!content) return false;
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }));
  return true;
}

module.exports = { completionProtocolReply, respondCompletionProtocol };
