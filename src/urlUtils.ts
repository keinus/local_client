function normalizeBaseUrl(baseUrl) {
  const raw = String(baseUrl || '').trim();
  if (!raw) return '';
  try {
    const url = new URL(raw);
    url.hash = '';
    url.search = '';
    url.pathname = url.pathname.replace(/\/+$/, '') || '/';
    return url.toString().replace(/\/$/, url.pathname === '/' ? '' : '/');
  } catch {
    return '';
  }
}

module.exports = {
  normalizeBaseUrl
};
