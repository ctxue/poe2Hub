// Debounce bursts and retain only the latest value while a native call is running.
export function createLatestTask<T>(task: (value: T) => Promise<void>, delay = 140) {
  let pending: { value: T } | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running: Promise<void> | undefined;
  let ready = false;
  let disposed = false;

  function drain() {
    if (disposed || running || !ready || !pending) return;
    const { value } = pending;
    pending = undefined;
    ready = false;
    running = Promise.resolve()
      .then(() => task(value))
      .finally(() => {
        running = undefined;
        drain();
      });
    // The caller handles errors; this also prevents an unhandled rejected cleanup.
    void running.catch(() => {});
  }

  return {
    schedule(value: T, immediate = false) {
      if (disposed) return;
      pending = { value };
      clearTimeout(timer);
      ready = immediate;
      if (immediate) drain();
      else
        timer = setTimeout(() => {
          ready = true;
          drain();
        }, delay);
    },
    dispose() {
      disposed = true;
      pending = undefined;
      clearTimeout(timer);
      return running?.catch(() => {}) ?? Promise.resolve();
    },
  };
}
