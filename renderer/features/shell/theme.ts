const THEME_STORAGE_KEY = 'private-archive-theme';
const DEFAULT_THEME = 'dark';
const THEMES = new Set(['dark', 'light']);

function normalizeTheme(value) {
  const theme = String(value || '').trim().toLowerCase();
  return THEMES.has(theme) ? theme : DEFAULT_THEME;
}

function createShellTheme() {
  let activeTheme = DEFAULT_THEME;
  let mounted = false;

  function readStoredTheme() {
    try {
      return normalizeTheme(window.localStorage?.getItem(THEME_STORAGE_KEY));
    } catch {
      return DEFAULT_THEME;
    }
  }

  function storeTheme(theme) {
    try {
      window.localStorage?.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Persistence is optional; the selected theme still applies for this session.
    }
  }

  function syncControls() {
    document.querySelectorAll('[data-theme-choice]').forEach((button) => {
      const selected = button.dataset.themeChoice === activeTheme;
      button.classList.toggle('active', selected);
      button.setAttribute('aria-pressed', String(selected));
    });
    document.querySelectorAll('[data-theme-toggle]').forEach((button) => {
      const nextLabel = activeTheme === 'dark' ? '밝은 테마로 전환' : '어두운 테마로 전환';
      button.setAttribute('aria-label', nextLabel);
      button.setAttribute('title', nextLabel);
      button.setAttribute('data-active-theme', activeTheme);
      const label = button.querySelector('[data-theme-toggle-label]');
      if (label) label.textContent = activeTheme === 'dark' ? 'Dark' : 'Light';
    });
  }

  function applyTheme(value, options: any = {}) {
    activeTheme = normalizeTheme(value);
    document.documentElement.dataset.theme = activeTheme;
    document.documentElement.style.colorScheme = activeTheme;
    document.body?.setAttribute('data-theme', activeTheme);
    document.querySelector('meta[name="color-scheme"]')?.setAttribute('content', 'dark light');
    if (options.persist !== false) storeTheme(activeTheme);
    syncControls();
    return activeTheme;
  }

  function bindEvents() {
    if (mounted) return;
    mounted = true;
    document.addEventListener('click', (event) => {
      const choice = event.target?.closest?.('[data-theme-choice]');
      if (choice) {
        applyTheme(choice.dataset.themeChoice);
        return;
      }
      const toggle = event.target?.closest?.('[data-theme-toggle]');
      if (toggle) applyTheme(activeTheme === 'dark' ? 'light' : 'dark');
    });
  }

  function mount() {
    applyTheme(readStoredTheme(), { persist: false });
    bindEvents();
  }

  return {
    mount,
    applyTheme,
    getTheme: () => activeTheme
  };
}

module.exports = { DEFAULT_THEME, THEME_STORAGE_KEY, createShellTheme, normalizeTheme };
