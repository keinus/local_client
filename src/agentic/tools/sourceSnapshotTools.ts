const { resolveWorkspaceBackend } = require('../workspaceBackend');
const { parseV4aPatch } = require('../patchApply');
const { sourceReadCharLimit } = require('../sourceEvidence');

function withSourceSnapshots(tools, options: any = {}) {
  const store = options.sourceEvidence;
  const backend = resolveWorkspaceBackend(options);
  tools.read_source = {
    toolset: 'file', readOnly: true,
    spec: { type: 'function', function: { name: 'read_source',
      description: 'Recover exact immutable source text after compaction or editing. Offsets are zero-based UTF-16 characters. Omit sourceId to list snapshots in this session. Large requests may return smaller pages to fit the active context. Follow returned nextOffset until the required range is complete; do not calculate offsets from character counts.',
      parameters: { type: 'object', properties: { sourceId: { type: 'string' }, offset: { type: 'integer', minimum: 0 },
        limit: { type: 'integer', minimum: 1, maximum: 16000 } }, additionalProperties: false } } },
    async execute(input: any = {}) {
      if (input.sourceId) {
        const maxChars = sourceReadCharLimit(options);
        return store.page(maxChars ? { ...input, limit: Math.min(Number(input.limit) || 8000, maxChars) } : input);
      }
      const offset = Math.max(0, Number(input.offset) || 0);
      const rows = store.manifest();
      const limit = Math.max(1, Math.min(100, Number(input.limit) || 20));
      return { ok: true, snapshots: rows.slice(offset, offset + limit), nextOffset: offset + limit < rows.length ? offset + limit : null,
        total: rows.length, hint: 'List offsets count snapshots; text offsets count UTF-16 characters.' };
    }
  };
  for (const name of ['write_file', 'patch', 'patch_file']) {
    const tool = tools[name];
    if (!tool || !backend) continue;
    const execute = tool.execute;
    tool.execute = async (input: any = {}, ctx: any = {}) => {
      const patch = input.v4aPatch || input.v4a_patch;
      const paths = [...new Set<string>(patch ? parseV4aPatch(patch).map(row => row.path) : [input.path].filter(Boolean))];
      const before = [];
      for (const file of paths) {
        await backend.ensureReady(ctx.signal);
        const stat = await backend.lstat(file);
        if (!stat?.isFile) continue;
        const buffer = await backend.readFile(file, { maxBytes: 16 * 1024 * 1024, signal: ctx.signal });
        if (!buffer.subarray(0, 4096).includes(0)) before.push(store.capture(file, buffer.toString('utf8'), 'before_write'));
      }
      const result = await execute(input, ctx);
      const after = [];
      const snapshotErrors = [];
      if (result?.ok === true && result.staged !== true) {
        for (const file of paths) {
          try {
            const stat = await backend.lstat(file);
            if (!stat?.isFile) continue;
            const buffer = await backend.readFile(file, { maxBytes: 16 * 1024 * 1024, signal: ctx.signal });
            if (!buffer.subarray(0, 4096).includes(0)) after.push(store.capture(file, buffer.toString('utf8'), 'after_write'));
          } catch (error) {
            // A receipt failure cannot turn a completed write into an apparent
            // failed write and invite a duplicate mutation on retry.
            snapshotErrors.push({ path: file, error: String(error.message || error) });
          }
        }
      }
      return { ...result, ...(before.length ? { originalSources: before } : {}), ...(after.length ? { writtenSources: after } : {}),
        ...(snapshotErrors.length ? { snapshotErrors, sourceReviewPending: true } : {}) };
    };
  }
  return tools;
}

module.exports = { withSourceSnapshots };
