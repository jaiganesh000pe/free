export interface LoaderRevealHooks {
  onBeforeFade?: () => void;
  onAfterFade?: () => void;
}

export interface WindowLoaderApi {
  set: (percent: number) => void;
  done: () => Promise<void>;
  onReveal: (hooks: LoaderRevealHooks) => void;
}

declare global {
  interface Window {
    __loader?: WindowLoaderApi;
  }
}

export function setLoaderProgress(percent: number): void {
  if (typeof window !== 'undefined' && window.__loader) {
    window.__loader.set(percent);
  }
}

export function registerLoaderHooks(hooks: LoaderRevealHooks): void {
  if (typeof window !== 'undefined' && window.__loader) {
    window.__loader.onReveal(hooks);
  }
}

export async function finishLoader(): Promise<void> {
  if (typeof window !== 'undefined' && window.__loader) {
    await window.__loader.done();
    return;
  }
  if (typeof document !== 'undefined') {
    document.documentElement.classList.remove('is-loading');
    document.documentElement.classList.add('is-ready');
  }
}
