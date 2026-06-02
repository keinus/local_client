const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { ensureAgenticHome } = require('../privateHome');

function toolSpec(name, description, parameters) {
  return {
    type: 'function',
    function: { name, description, parameters }
  };
}

function cronPath(dataRoot) {
  return path.join(ensureAgenticHome(dataRoot).cronDir, 'jobs.json');
}

function readJobs(dataRoot) {
  try {
    const filePath = cronPath(dataRoot);
    if (!fs.existsSync(filePath)) return [];
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(parsed.jobs) ? parsed.jobs : [];
  } catch {
    return [];
  }
}

function writeJobs(dataRoot, jobs) {
  const filePath = cronPath(dataRoot);
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify({ jobs }, null, 2), 'utf8');
}

function createCronjobTools(options: any = {}) {
  const dataRoot = options.dataRoot;
  const workspaceId = String(options.workspaceId || '').trim();
  const sessionId = String(options.sessionId || '').trim();
  const cronjob = {
    toolset: 'cronjob',
    mutates: true,
    spec: toolSpec('cronjob', 'Create, list, update, pause, resume, remove, or trigger scheduled agentic jobs.', {
      type: 'object',
      properties: {
        action: { type: 'string', enum: ['list', 'create', 'update', 'pause', 'resume', 'remove', 'trigger'] },
        id: { type: 'string' },
        schedule: { type: 'string' },
        prompt: { type: 'string' },
        enabled: { type: 'boolean' },
        toolsets: { type: 'array', items: { type: 'string' } }
      },
      required: ['action'],
      additionalProperties: false
    }),
    async execute(input: any = {}) {
      const action = String(input.action || '').trim();
      const jobs = readJobs(dataRoot);
      if (action === 'list') return { jobs: jobs.filter((job) => !workspaceId || job.workspaceId === workspaceId) };
      if (action === 'create') {
        const prompt = String(input.prompt || '').trim();
        const schedule = String(input.schedule || '').trim();
        if (!prompt || !schedule) throw new Error('cronjob_prompt_schedule_required');
        const job = {
          id: String(input.id || `cron_${crypto.randomUUID()}`),
          workspaceId,
          sessionId,
          schedule,
          prompt,
          enabled: input.enabled !== false,
          toolsets: Array.isArray(input.toolsets) ? input.toolsets.map(String) : [],
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
          lastTriggeredAt: ''
        };
        jobs.push(job);
        writeJobs(dataRoot, jobs);
        return { ok: true, job };
      }
      const id = String(input.id || '').trim();
      if (!id) throw new Error('cronjob_id_required');
      const job = jobs.find((row) => row.id === id);
      if (!job) throw new Error('cronjob_not_found');
      if (action === 'update') {
        if (input.schedule != null) job.schedule = String(input.schedule || '');
        if (input.prompt != null) job.prompt = String(input.prompt || '');
        if (input.enabled != null) job.enabled = input.enabled === true;
        if (Array.isArray(input.toolsets)) job.toolsets = input.toolsets.map(String);
        job.updatedAt = new Date().toISOString();
      } else if (action === 'pause') {
        job.enabled = false;
        job.updatedAt = new Date().toISOString();
      } else if (action === 'resume') {
        job.enabled = true;
        job.updatedAt = new Date().toISOString();
      } else if (action === 'trigger') {
        job.lastTriggeredAt = new Date().toISOString();
      } else if (action === 'remove') {
        writeJobs(dataRoot, jobs.filter((row) => row.id !== id));
        return { ok: true, removed: id };
      } else {
        throw new Error('invalid_cronjob_action');
      }
      writeJobs(dataRoot, jobs);
      return { ok: true, job };
    }
  };

  return {
    cronjob,
    cron_list: {
      ...cronjob,
      spec: toolSpec('cron_list', 'Legacy alias: list scheduled agentic jobs.', {
        type: 'object',
        properties: {},
        additionalProperties: false
      }),
      async execute() {
        return await cronjob.execute({ action: 'list' });
      }
    },
    cron_create: {
      ...cronjob,
      spec: toolSpec('cron_create', 'Legacy alias: create scheduled agentic job.', {
        type: 'object',
        properties: { schedule: { type: 'string' }, prompt: { type: 'string' } },
        required: ['schedule', 'prompt'],
        additionalProperties: false
      }),
      async execute(input) {
        return await cronjob.execute({ ...input, action: 'create' });
      }
    },
    cron_update: {
      ...cronjob,
      spec: toolSpec('cron_update', 'Legacy alias: update scheduled agentic job.', {
        type: 'object',
        properties: { id: { type: 'string' }, enabled: { type: 'boolean' } },
        required: ['id'],
        additionalProperties: false
      }),
      async execute(input) {
        return await cronjob.execute({ ...input, action: 'update' });
      }
    }
  };
}

module.exports = {
  createCronjobTools
};
