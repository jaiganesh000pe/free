export interface IdleTask {
  id: string;
  run: () => Promise<void>;
}

export interface IdleQueueController {
  enqueue: (task: IdleTask) => void;
  prioritize: (idPrefix: string) => void;
  start: () => void;
  dispose: () => void;
}

function scheduleIdle(cb: () => void): { cancel: () => void } {
  if (typeof window === 'undefined') {
    return { cancel: () => {} };
  }
  if (typeof window.requestIdleCallback === 'function') {
    const id = window.requestIdleCallback(cb, { timeout: 1200 });
    return {
      cancel: () => {
        if (typeof window.cancelIdleCallback === 'function') {
          window.cancelIdleCallback(id);
        }
      },
    };
  }
  const timerId = window.setTimeout(cb, 200);
  return {
    cancel: () => window.clearTimeout(timerId),
  };
}

export function createIdleQueue(): IdleQueueController {
  const queue: IdleTask[] = [];
  let started = false;
  let running = false;
  let disposed = false;
  let pendingIdle: { cancel: () => void } | null = null;

  const scheduleNext = () => {
    if (disposed || !started || running || queue.length === 0) return;
    if (pendingIdle) return;

    pendingIdle = scheduleIdle(() => {
      pendingIdle = null;
      void drainNext();
    });
  };

  const drainNext = async () => {
    if (disposed || !started || running) return;
    const task = queue.shift();
    if (!task) return;

    running = true;
    try {
      await task.run();
    } catch (err) {
      console.warn(`Tier 1 background task failed (${task.id}):`, err);
    } finally {
      running = false;
      if (!disposed && queue.length > 0) {
        scheduleNext();
      }
    }
  };

  return {
    enqueue(task: IdleTask) {
      if (disposed) return;
      queue.push(task);
      if (started && !running) {
        scheduleNext();
      }
    },

    prioritize(idPrefix: string) {
      if (disposed || queue.length === 0) return;
      const matching: IdleTask[] = [];
      const rest: IdleTask[] = [];
      for (const task of queue) {
        if (task.id.startsWith(idPrefix)) {
          matching.push(task);
        } else {
          rest.push(task);
        }
      }
      if (matching.length === 0) return;
      queue.length = 0;
      queue.push(...matching, ...rest);

      if (started && !running) {
        if (pendingIdle) {
          pendingIdle.cancel();
          pendingIdle = null;
        }
        void drainNext();
      }
    },

    start() {
      if (disposed || started) return;
      started = true;
      scheduleNext();
    },

    dispose() {
      disposed = true;
      queue.length = 0;
      if (pendingIdle) {
        pendingIdle.cancel();
        pendingIdle = null;
      }
    },
  };
}

function loadAndDecodeSingle(
  src: string,
  priority: 'high' | 'low' | 'auto',
): Promise<boolean> {
  if (!src) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const img = new Image();
    img.decoding = 'async';
    if ('fetchPriority' in img) {
      (img as HTMLImageElement & { fetchPriority?: string }).fetchPriority = priority;
    }

    img.onload = () => {
      if (typeof img.decode === 'function') {
        img
          .decode()
          .catch(() => {})
          .finally(() => resolve(true));
      } else {
        resolve(true);
      }
    };
    img.onerror = () => resolve(false);
    img.src = src;
  });
}

export async function decodeImageWithPriority(
  src: string,
  priority: 'high' | 'low' | 'auto' = 'low',
): Promise<boolean> {
  if (!src) return false;
  return loadAndDecodeSingle(src, priority);
}
