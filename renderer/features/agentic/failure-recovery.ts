function isAgenticConnectionFailure(run) {
  const retained = run?.errorDetails || run?.error_details || {};
  const details = retained.errorDetails || retained.error_details || retained;
  if (details.toolFailure || /^(?:ssh_|mcp_)/i.test(String(run?.error || ''))) return false;
  const causes = [details, details.rootCause, details.cause, details.transport, details.upstreamError].filter(Boolean);
  const connectionStatus = [401, 403, 407, 502, 503, 504];
  if (causes.some(row => [row.status, row.statusCode, row.httpStatus].some(code => connectionStatus.includes(Number(code))))) return true;
  const diagnostic = [run?.error, run?.statusDetail || run?.status_detail,
    ...causes.flatMap(row => [row.message, row.type, row.code])].filter(Boolean).join(' ');
  const httpError = /\b(?:http(?:\/\d(?:\.\d)?)?|status(?: code)?)[\s:=_-]*(?:401|403|407|502|503|504)\b/i;
  const credentialError = /\b(?:unauthorized|authentication[_ -](?:error|failed)|invalid[_ -](?:api[_ -]?key|token)|codex_provider_(?:required|token_invalid|url_invalid))\b/i;
  const connectionError = /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|responseStreamConnectionFailed|responseStreamDisconnected)\b|connection (?:refused|reset)|failed to (?:connect|fetch)|error sending request for url/i;
  return httpError.test(diagnostic) || credentialError.test(diagnostic) || connectionError.test(diagnostic);
}

function originalTextAttachment(file) {
  if (typeof file?.text === 'string') return file.text;
  const preview = String(file?.preview || '');
  return preview.length === Number(file?.textLength) ? preview : '';
}

function originalImageDataUrl(file) {
  const url = String(file?.dataUrl || '');
  return /^data:image\/(?:png|jpe?g|webp);base64,.+/i.test(url) ? url : '';
}

function failedAgenticInput(run, lockedModel = '') {
  const body = String(run?.prompt || run?.task || '');
  const command = run?.agenticCommand || run?.agentic_command;
  const savedToken = command?.source === 'slash' && !body.trimStart().startsWith('/') ? command.token : '';
  const prompt = String(run?.rawPrompt || run?.raw_prompt || [savedToken, body].filter(Boolean).join(' '));
  const files = run?.submittedAttachments || run?.attachments;
  const model = String(run?.model || '').trim();
  const knownFiles = Array.isArray(files);
  const canRetry = Boolean(prompt.trim() && model && (!lockedModel || model === lockedModel) && knownFiles &&
    (run.workspaceAttachments === true || files.every(file =>
      file?.kind === 'text' ? originalTextAttachment(file).trim() : originalImageDataUrl(file) || file?.path)));
  return { prompt, model, files: knownFiles ? files : [], knownFiles, canRetry };
}

async function recoverAgenticAttachments(files, runId, appApi) {
  const attachments = [];
  const missing = [];
  for (const [index, file] of files.entries()) {
    const clientId = file?.clientId || `recovered-${runId}-${index}`;
    if (file?.kind === 'text') {
      const text = originalTextAttachment(file);
      if (text.trim()) {
        attachments.push({ ...file, clientId, text });
        continue;
      }
    } else {
      let dataUrl = originalImageDataUrl(file);
      if (!dataUrl && file?.path && appApi?.readChatAttachmentDataUrl) {
        try {
          dataUrl = originalImageDataUrl(await appApi.readChatAttachmentDataUrl({ path: file.path }));
        } catch {
          // A recorded image can have been removed since the run.
        }
      }
      if (dataUrl) {
        attachments.push({ ...file, clientId, dataUrl });
        continue;
      }
    }
    missing.push(String(file?.name || `첨부 ${index + 1}`));
  }
  return { attachments, missing };
}

module.exports = { isAgenticConnectionFailure, failedAgenticInput, recoverAgenticAttachments };
