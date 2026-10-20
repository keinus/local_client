// Deterministic HTTP fixture for the current plan/outline/write/review contract.
// Deliberately produce authored Markdown so the UI must retain model output,
// rather than silently replacing it with a mechanical slice of the Source.
function createCompositionFixture() {
  const v3=require('./knowledge-composition-v3-fixture').createV3Fixture();
  const documents = new Map();
  const plans = new Map();
  const writes = new Map();
  const phases: Record<string, number> = {};
  const record = (phase, value) => {
    phases[phase] = (phases[phase] || 0) + 1;
    return value;
  };
  const ranges = (rows) => {
    const result = [];
    for (const [ordinal] of rows) {
      const last = result.at(-1);
      if (last && ordinal === last.last + 1) last.last = ordinal;
      else result.push({ first: ordinal, last: ordinal });
    }
    return result;
  };
  const boundaryReviews = (payload) => (payload.boundariesToReview || []).map((at) => ({
    at, decision: 'keep', reason: 'Keep the source ranges assigned by this UI fixture.',
    evidence: [payload.boundaryEvidence.filter(([ordinal]) => ordinal < at).at(-1),
      payload.boundaryEvidence.find(([ordinal]) => ordinal >= at)]
      .map(([sourceBlock, text]) => ({ sourceBlock, quote: text.trim().slice(0, 80) }))
  }));

  function reply(payload, { rejectPlans = false } = {}) {
    if (payload.stage==='generate' || payload.stage==='review' || payload.stage==='write' && typeof payload.source==='string') {
      if (rejectPlans && payload.stage==='generate') return record('rejectedPlan',{mode:'split',pages:[]});
      return record(payload.stage,require('./knowledge-composition-simple-fixture').simpleReply(payload));
    }
    if (payload.stage) {
      if (rejectPlans && payload.stage==='plan') return record('rejectedPlan',{pages:[]});
      return record(payload.stage,v3.reply(payload));
    }
    if (payload.blocks && payload.first != null) {
      const rows = documents.get(payload.title) || new Map();
      for (const [ordinal, text] of payload.blocks) rows.set(ordinal, text);
      documents.set(payload.title, rows);
      return record('read', { first: payload.first, last: payload.last, notes: 'Fixture source blocks ' + payload.first + '–' + payload.last });
    }
    if (payload.reading) return record('read', { first: payload.first, last: payload.last, notes: 'Fixture reading ' + payload.first + '–' + payload.last });
    if (payload.source || payload.previousPlan) {
      if (rejectPlans) return record('rejectedPlan', { pages: [], excludedSources: [], imageIds: [], documentContext: { evidence: [] } });
      if (payload.source?.blocks) documents.set(payload.title, new Map(payload.source.blocks));
      const rows = [...(documents.get(payload.title) || new Map()).entries()].sort((a, b) => a[0] - b[0]);
      if (!rows.length || rows.length !== payload.totalBlocks) throw new Error('composition fixture missing source blocks');
      // Three explicit topics in the long UI fixture exercise bundle navigation.
      // Page count is a model response, not a production token-splitting rule.
      const count = payload.title === '시스템 운영 매뉴얼' ? 3 : 1;
      const pages = Array.from({ length: count }, (_, index) => ({
        title: payload.title + ' ' + (index + 1), summary: '검증용 주제별 Wiki', tags: ['UI 검증'],
        reason: 'A topic selected by the model fixture.',
        sourceRanges: ranges(rows.slice(Math.floor(index * rows.length / count), Math.floor((index + 1) * rows.length / count)))
      }));
      const plan = payload.previousPlan || { pages, excludedSources: [],
        imageIds: payload.imageInterpretation ? payload.images.map((image) => image.id) : [], documentContext: { evidence: [] } };
      plans.set(payload.title, plan.pages);
      return record('plan', { ...plan, ...(payload.boundariesToReview ? { boundaryReviews: boundaryReviews(payload) } : {}) });
    }
    if (payload.maxSectionSourceBytes) {
      const groups = [];
      let group = [], bytes = 0;
      for (const row of payload.blockSizes) {
        if (group.length && bytes + row[1] > payload.maxSectionSourceBytes) { groups.push(group); group = []; bytes = 0; }
        group.push(row); bytes += row[1];
      }
      if (group.length) groups.push(group);
      const outline = payload.previousOutline || { sections: groups.map((rows) => ({ title: '원문 단락 ' + rows[0][0], sourceRanges: ranges(rows) })) };
      return record('outline', { ...outline, ...(payload.boundariesToReview ? { boundaryReviews: boundaryReviews(payload) } : {}) });
    }
    if (payload.edits) return record('judge', { decisions: payload.edits.map((edit) => ({ id: edit.id, decision: 'accept', reason: 'Supported by the fixture source.' })) });
    if (payload.previousBody !== undefined) return record('review', { edits: [], uncertainties: [] });
    if (payload.sections) return record('metadata', {
      title: payload.sourceTitle + ' · ' + payload.sections[0][1].replace(/#+\s*/g, '').slice(0, 35),
      summary: '완성된 검증용 Wiki 본문입니다.', tags: ['UI 검증'],
      evidence: [{ sourceBlock: payload.sections[0][0], quote: payload.sections[0][1].trim().slice(0, 80) }]
    });
    if (payload.section && payload.original) {
      const body = '## LLM 작성 검증\n\n' + payload.original.map(([, text]) => text.replace(/^# /gm, '## ')).join('').trim()
        + (payload.imageEvidence || []).map(({ result }) => '\n\nAI 생성: ' + result.description + '\n\n' + result.visibleText).join('');
      const rows = writes.get(payload.sourceTitle) || new Map();
      rows.set(JSON.stringify(payload.section.sourceRanges), { sourceRanges: payload.section.sourceRanges, body });
      writes.set(payload.sourceTitle, rows);
      return record('write', { body, uncertainties: [] });
    }
    throw new Error('unsupported composition fixture payload: ' + Object.keys(payload).join(', '));
  }

  function expectedBody(title, item) {
    if (item.primaryElementIds) return v3.writes.filter((w) => w.primaryIds.every((id) => item.primaryElementIds.includes(id))).map((w) => w.body.trim()).join('\n\n');
    const rows = writes.get(title);
    return item.outline.map((section) => {
      const value = rows?.get(JSON.stringify(section.sourceRanges));
      if (!value) throw new Error('composition fixture missing written section');
      return value.body.trim();
    }).join('\n\n');
  }

  return { reply, phases, plans, expectedBody };
}

module.exports = { createCompositionFixture };
