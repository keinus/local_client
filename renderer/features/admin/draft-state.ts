function createAdminDraftState() {
  let baseline = new Map();
  let current = new Map();
  const errors = new Map();
  const normalize = (value) => typeof value === 'boolean' ? value : String(value ?? '');
  const fromObject = (values) => new Map(
    Object.entries(values || {}).map(([key, value]) => [key, normalize(value)])
  );
  const dirtyKeys = () => Array.from(current.keys()).filter(
    (key) => !Object.is(current.get(key), baseline.get(key))
  );

  return {
    captureBaseline(values) {
      baseline = fromObject(values);
      current = fromObject(values);
      errors.clear();
    },
    currentValues() {
      return Object.fromEntries(current);
    },
    dirtyCount() {
      return dirtyKeys().length;
    },
    dirtyKeys,
    errorEntries() {
      return Array.from(errors.entries());
    },
    hasErrors() {
      return errors.size > 0;
    },
    isDirty(key) {
      return dirtyKeys().includes(key);
    },
    resetToBaseline() {
      current = new Map(baseline);
      errors.clear();
      return Object.fromEntries(current);
    },
    setError(key, message) {
      const text = String(message || '').trim();
      if (text) errors.set(key, text);
      else errors.delete(key);
    },
    update(key, value) {
      current.set(key, normalize(value));
    },
    commitCurrent() {
      baseline = new Map(current);
      errors.clear();
    }
  };
}

module.exports = { createAdminDraftState };
