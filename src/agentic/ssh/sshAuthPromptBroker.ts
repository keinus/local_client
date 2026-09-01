const { EventEmitter } = require('node:events');
const crypto = require('node:crypto');

function sanitizePrompt(prompt: any = {}) {
  return {
    text: String(prompt.text || prompt.prompt || '').slice(0, 1000),
    echo: prompt.echo === true
  };
}

class SshAuthPromptBroker extends EventEmitter {
  pending: Map<string, any>;
  timeoutMs: number;

  constructor(options: any = {}) {
    super();
    this.pending = new Map();
    this.timeoutMs = Math.max(1000, Math.min(10 * 60 * 1000, Number(options.timeoutMs || 120000)));
  }

  async request(input: any = {}, signal?: AbortSignal) {
    const connectionAttemptId = String(input.connectionAttemptId || input.connection_attempt_id || '').trim();
    const kind = String(input.kind || '').trim();
    if (!connectionAttemptId || !['password', 'private_key_passphrase', 'keyboard_interactive'].includes(kind)) {
      throw new Error('ssh_auth_prompt_invalid');
    }
    const challengeId = `ssh_auth_${crypto.randomBytes(12).toString('hex')}`;
    const prompts = Array.isArray(input.prompts) && input.prompts.length
      ? input.prompts.map(sanitizePrompt).slice(0, 10)
      : [sanitizePrompt({ text: input.label || kind, echo: false })];
    return await new Promise((resolve, reject) => {
      let settled = false;
      const finish = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener?.('abort', onAbort);
        this.pending.delete(challengeId);
        fn(value);
      };
      const onAbort = () => finish(reject, new Error('ssh_auth_prompt_cancelled'));
      const timer = setTimeout(() => finish(reject, new Error('ssh_auth_prompt_timeout')), this.timeoutMs);
      signal?.addEventListener?.('abort', onAbort, { once: true });
      this.pending.set(challengeId, {
        challengeId,
        connectionAttemptId,
        kind,
        prompts,
        resolve: (answers) => finish(resolve, answers),
        reject: (err) => finish(reject, err)
      });
      this.emit('prompt', {
        challengeId,
        connectionAttemptId,
        kind,
        title: String(input.title || '').slice(0, 300),
        instructions: String(input.instructions || '').slice(0, 1000),
        prompts,
        expiresAt: new Date(Date.now() + this.timeoutMs).toISOString()
      });
    });
  }

  respond(input: any = {}) {
    const challengeId = String(input.challengeId || input.challenge_id || '').trim();
    const challenge = this.pending.get(challengeId);
    if (!challenge) throw new Error('ssh_auth_prompt_unknown');
    const connectionAttemptId = String(input.connectionAttemptId || input.connection_attempt_id || '').trim();
    if (connectionAttemptId !== challenge.connectionAttemptId) throw new Error('ssh_auth_prompt_owner_mismatch');
    const answers = Array.isArray(input.answers) ? input.answers.map((answer) => String(answer)) : [];
    if (answers.length !== challenge.prompts.length) throw new Error('ssh_auth_prompt_answer_count_mismatch');
    challenge.resolve(answers);
    return true;
  }

  cancelAttempt(connectionAttemptId, reason = 'ssh_auth_prompt_cancelled') {
    const attemptId = String(connectionAttemptId || '').trim();
    let count = 0;
    for (const challenge of [...this.pending.values()]) {
      if (challenge.connectionAttemptId !== attemptId) continue;
      count += 1;
      challenge.reject(new Error(reason));
    }
    return count;
  }

  close() {
    for (const challenge of [...this.pending.values()]) {
      challenge.reject(new Error('ssh_auth_prompt_broker_closed'));
    }
  }
}

function createSshAuthPromptBroker(options: any = {}) {
  return new SshAuthPromptBroker(options);
}

module.exports = {
  SshAuthPromptBroker,
  createSshAuthPromptBroker
};
