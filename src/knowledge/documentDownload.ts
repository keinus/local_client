const fsp = require('node:fs/promises');
const path = require('node:path');
const dns = require('node:dns/promises');
const net = require('node:net');
const http = require('node:http');
const https = require('node:https');
const {LIMITS, fail, id, checkAbort} = require('./contracts');

const blockedV4 = new net.BlockList();
for (const [address,bits] of [
  ['0.0.0.0',8],['10.0.0.0',8],['100.64.0.0',10],['127.0.0.0',8],['169.254.0.0',16],['172.16.0.0',12],
  ['192.0.0.0',24],['192.0.2.0',24],['192.88.99.0',24],['192.168.0.0',16],['198.18.0.0',15],['198.51.100.0',24],
  ['203.0.113.0',24],['224.0.0.0',4],['240.0.0.0',4]
]) blockedV4.addSubnet(address,bits,'ipv4');
const globalV6 = new net.BlockList();
globalV6.addSubnet('2000::',3,'ipv6');
const blockedV6 = new net.BlockList();
blockedV6.addSubnet('2001::',23,'ipv6');
blockedV6.addSubnet('2001:db8::',32,'ipv6');
blockedV6.addSubnet('2002::',16,'ipv6');
function publicAddress(address) {
  const family = net.isIP(address);
  return family === 4 ? !blockedV4.check(address,'ipv4') :
    family === 6 && globalV6.check(address,'ipv6') && !blockedV6.check(address,'ipv6');
}
function parseUrl(value) {
  if (typeof value !== 'string' || value.length > 8192) fail('knowledge_download_url', '주소는 8192자 이하의 문자열이어야 합니다.');
  let url;
  try {url = new URL(value);} catch {fail('knowledge_download_url', '주소 형식을 확인하세요. https:// 또는 http://로 시작하는 전체 주소가 필요합니다.');}
  if (!['http:','https:'].includes(url.protocol)) fail('knowledge_download_url', '지원하지 않는 프로토콜입니다: ' + url.protocol);
  if (url.username || url.password) fail('knowledge_download_url', '사용자명이나 비밀번호가 포함된 주소는 지원하지 않습니다.');
  url.hash = '';
  return url;
}
function sourceUrl(url) {
  // Signed download tokens are used for this request, never persisted in the KB.
  return url.origin + url.pathname;
}
function abortable(promise, signal) {
  return new Promise((resolve,reject) => {
    const abort = () => reject(new Error('knowledge_canceled'));
    signal.addEventListener('abort',abort,{once:true});
    if (signal.aborted) abort();
    promise.then(resolve,reject).finally(() => signal.removeEventListener('abort',abort));
  });
}
async function openResponse(url, signal, dependencies) {
  const hostname = url.hostname.replace(/^\[|\]$/g,'');
  if (/^(localhost|.*\.localhost|.*\.local)$/i.test(hostname)) fail('knowledge_download_private_address');
  const addresses: any = net.isIP(hostname) ? [{address: hostname, family: net.isIP(hostname)}] :
    await abortable((dependencies.lookup || dns.lookup)(hostname,{all:true,verbatim:true}),signal);
  if (!addresses.length || addresses.some((row) => !publicAddress(row.address))) fail('knowledge_download_private_address');
  checkAbort(signal);
  const transport = url.protocol === 'https:' ? https : http;
  return new Promise<any>((resolve,reject) => {
    // Resolve once and pin the validated IPs for this connection, including
    // redirects. Neither app credentials, cookies, proxies nor a shared agent leak.
    const request = (dependencies.request || transport.request)(url,{
      agent:false, signal, headers:{'Accept':'application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/html',
        'Accept-Encoding':'identity','User-Agent':'PrivateArchive-DocumentImport'},
      lookup: (_host, options, callback) => options.all ? callback(null,addresses) : callback(null,addresses[0].address,addresses[0].family)
    },resolve);
    request.setTimeout(LIMITS.downloadIdleMs,() => request.destroy(new Error('knowledge_download_timeout')));
    request.once('error',reject);
    request.end();
  });
}
function downloadName(url, headers) {
  const disposition = String(headers['content-disposition'] || '');
  const encoded = disposition.match(/filename\*\s*=\s*UTF-8''([^;\r\n]+)/i);
  const plain = disposition.match(/filename\s*=\s*(?:"([^"]*)"|([^;\r\n]+))/i);
  let name = encoded?.[1] || plain?.[1] || plain?.[2] || url.pathname.split('/').at(-1) || 'document';
  try {name = decodeURIComponent(name);} catch {}
  name = path.basename(name.replace(/\\/g,'/')).replace(/[\x00-\x1f<>:"|?*]/g,'_').replace(/[ .]+$/g,'').slice(0,160);
  if (!name || /^(CON|PRN|AUX|NUL|COM[1-9]|LPT[1-9])(?:\.|$)/i.test(name)) name = 'document';
  return name;
}
function downloadedKind(head, name, mime) {
  if (head.subarray(0,1024).includes(Buffer.from('%PDF-'))) return 'pdf';
  if (head[0] === 0x50 && head[1] === 0x4b && head[2] === 3 && head[3] === 4) return 'docx';
  if (/\.pdf$/i.test(name) || mime === 'application/pdf' || /\.docx$/i.test(name)) fail('knowledge_download_format_mismatch');
  if (mime === 'text/html' || /^\s*(?:<!doctype html|<html|<head|<body)/i.test(head.toString('utf8'))) return 'html';
  if (['text/plain','text/markdown','text/x-markdown'].includes(mime) || /\.(?:txt|md|markdown)$/i.test(name)) {
    if (head.includes(0)) fail('knowledge_download_unsupported_type');
    return 'text';
  }
  fail('knowledge_download_unsupported_type');
}
async function downloadDocument(root, input, dependencies: any = {}) {
  let requested, url;
  let stage = 'validation';
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  input.signal?.addEventListener('abort',abort,{once:true});
  if (input.signal?.aborted) controller.abort();
  const timer = setTimeout(() => {timedOut = true; controller.abort();}, LIMITS.downloadTimeoutMs);
  const directory = path.resolve(root,'wiki_assets','staging','downloads');
  const file = path.join(directory,id('download'));
  let response;
  let succeeded = false;
  try {
    requested = parseUrl(input.url);
    url = requested;
    for (let redirects = 0;;redirects++) {
      checkAbort(controller.signal);
      stage = 'connection';
      response = null;
      response = await openResponse(url,controller.signal,dependencies);
      if (![301,302,303,307,308].includes(response.statusCode)) break;
      stage = 'redirect';
      response.destroy();
      if (redirects >= LIMITS.downloadRedirects) fail('knowledge_download_redirect_limit');
      const location = response.headers.location;
      if (!location || typeof location !== 'string') fail('knowledge_download_redirect');
      let next;
      try {next = parseUrl(new URL(location,url).href);} catch {fail('knowledge_download_redirect');}
      if (url.protocol === 'https:' && next.protocol !== 'https:') fail('knowledge_download_redirect');
      url = next;
    }
    stage = 'response';
    if (response.statusCode !== 200) fail('knowledge_download_http_' + response.statusCode);
    if (response.headers['content-encoding'] && response.headers['content-encoding'] !== 'identity') fail('knowledge_download_encoding');
    const declared = Number(response.headers['content-length'] || 0);
    if (!Number.isSafeInteger(declared) || declared < 0 || declared > LIMITS.documentBytes) fail('knowledge_download_size_limit');
    await fsp.mkdir(directory,{recursive:true});
    const output = await fsp.open(file,'wx');
    let size = 0, head = Buffer.alloc(0);
    stage = 'download';
    try {
      for await (const chunk of response) {
        checkAbort(controller.signal);
        size += chunk.length;
        if (size > LIMITS.documentBytes) fail('knowledge_download_size_limit');
        if (head.length < 4096) head = Buffer.concat([head,chunk.subarray(0,4096-head.length)]);
        // FileHandle.writeFile appends at its current position and handles short writes.
        await output.writeFile(chunk);
        input.onProgress?.({received:size,total:declared});
      }
      if (!size || (declared && declared !== size)) fail('knowledge_download_incomplete');
      await output.sync();
    } finally {await output.close();}
    stage = 'format';
    let name = downloadName(url,response.headers);
    const kind = downloadedKind(head,name,String(response.headers['content-type'] || '').split(';')[0].toLowerCase());
    const cap = kind === 'text' ? LIMITS.textBytes : kind === 'html' ? LIMITS.clipboardBytes : LIMITS.documentBytes;
    if (size > cap) fail('knowledge_download_size_limit');
    const extension = {pdf:'.pdf',docx:'.docx',html:'.html',text:'.txt'}[kind];
    const matchesKind = {pdf:/\.pdf$/i,docx:/\.docx$/i,html:/\.html?$/i,text:/\.(md|markdown|txt)$/i}[kind];
    if (!matchesKind.test(name)) name += extension;
    succeeded = true;
    return {file,name,kind,size,source:{requestedUrl:sourceUrl(requested),resolvedUrl:sourceUrl(url),
      queryOmitted:Boolean(requested.search || url.search),downloadedAt:new Date().toISOString()}};
  } catch (error) {
    const originalCode = String(error.code || error.message || '').match(/^knowledge_[a-z0-9_]+/)?.[0];
    const code = timedOut ? 'knowledge_download_timeout' : controller.signal.aborted ? 'knowledge_canceled'
      : originalCode || 'knowledge_download_network';
    const networkCode = String(error.code || error.cause?.code || '');
    // Electron invoke preserves the Error message, but drops custom properties.
    // Keep bounded diagnostics in it without persisting signed URL query tokens.
    const message = String(error.message || '')
      .replace(/https?:\/\/[^\s<>"']+/gi, (value) => {
        try { return sourceUrl(new URL(value)); } catch { return '[주소 생략]'; }
      }).replace(/[\x00-\x1f]/g, ' ').slice(0, 1500);
    const details = {
      stage,
      requestedUrl: requested ? sourceUrl(requested) : undefined,
      resolvedUrl: url && url.href !== requested?.href ? sourceUrl(url) : undefined,
      httpStatus: response?.statusCode,
      contentType: String(response?.headers?.['content-type'] || '').slice(0, 120) || undefined,
      networkCode: !originalCode && /^[A-Z][A-Z0-9_]{1,79}$/.test(networkCode) ? networkCode : undefined,
      message: originalCode ? message.startsWith(originalCode + ':') ? message.slice(originalCode.length + 1) : undefined : message,
      timeoutSeconds: code === 'knowledge_download_timeout' ? (timedOut ? LIMITS.downloadTimeoutMs : LIMITS.downloadIdleMs) / 1000 : undefined
    };
    fail(code, JSON.stringify(details));
  } finally {
    clearTimeout(timer);
    input.signal?.removeEventListener('abort',abort);
    response?.destroy();
    if (!succeeded) await fsp.unlink(file).catch(() => {});
  }
}
module.exports = {downloadDocument, publicAddress, parseUrl, downloadedKind};
