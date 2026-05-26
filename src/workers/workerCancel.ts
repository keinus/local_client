function createWorkerCancelTracker(parentPort, workerData: any = {}) {
  const cancelState =
    workerData?.cancelBuffer instanceof SharedArrayBuffer ? new Int32Array(workerData.cancelBuffer) : null;
  let cancelRequested = false;

  parentPort?.on('message', (msg) => {
    if (msg && typeof msg === 'object' && msg.type === 'cancel') {
      cancelRequested = true;
      if (cancelState) {
        Atomics.store(cancelState, 0, 1);
      }
    }
  });
  parentPort?.unref?.();

  return function shouldCancel() {
    return cancelRequested || Boolean(cancelState && Atomics.load(cancelState, 0) === 1);
  };
}

module.exports = {
  createWorkerCancelTracker
};
