function createAdminDraftState() {
  let baseline = new Map();
  let current = new Map();
  let modelChanges = [];
  const errors = new Map();
  const normalize = (value) => typeof value === 'boolean' ? value : String(value ?? '');
  const fromObject = (values) => new Map(
    Object.entries(values || {}).map(([key, value]) => [key, normalize(value)])
  );
  const globalDirtyKeys = () => Array.from(current.keys()).filter(
    (key) => !Object.is(current.get(key), baseline.get(key))
  );
  function changes() {
    const fields = globalDirtyKeys().map(id => ({
      id, modelId: '', before: baseline.get(id), after: current.get(id), error: errors.get(id) || ''
    }));
    return [...fields, ...modelChanges];
  }

  return {
    captureBaseline(values) {
      baseline = fromObject(values);
      current = fromObject(values);
      modelChanges = [];
      errors.clear();
    },
    changes,
    currentValues() {
      return Object.fromEntries(current);
    },
    dirtyCount() {
      return globalDirtyKeys().length + modelChanges.length;
    },
    dirtyKeys() {
      return [...new Set([...globalDirtyKeys(), ...modelChanges.map(row => row.id)])];
    },
    errorEntries() {
      return [
        ...Array.from(errors, ([id, message]) => [id, message, '']),
        ...modelChanges.filter(row => row.error).map(row => [row.id, row.error, row.modelId])
      ];
    },
    hasErrors() {
      return errors.size > 0 || modelChanges.some(row => row.error);
    },
    isDirty(key, modelId) {
      return globalDirtyKeys().includes(key) || modelChanges.some(row => row.id === key && (!modelId || row.modelId === modelId));
    },
    resetToBaseline() {
      current = new Map(baseline);
      modelChanges = [];
      errors.clear();
      return Object.fromEntries(current);
    },
    setModelChanges(rows) {
      modelChanges = rows;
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
      modelChanges = [];
      errors.clear();
    }
  };
}

module.exports = { createAdminDraftState };
