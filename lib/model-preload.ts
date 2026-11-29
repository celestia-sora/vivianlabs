import type { ModelPackage } from "./local-models";

interface Flight<T> {
  controller: AbortController;
  promise: Promise<T>;
  consumers: number;
  settled: boolean;
}

const flights = new Map<string, Flight<unknown>>();

export function singleFlightModel<T>(
  key: string,
  operation: (signal: AbortSignal) => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  let flight = flights.get(key) as Flight<T> | undefined;
  if (!flight) {
    const controller = new AbortController();
    const created: Flight<T> = { controller, consumers: 0, settled: false, promise: Promise.resolve().then(() => operation(controller.signal)) };
    flight = created;
    flights.set(key, created as Flight<unknown>);
    void created.promise.finally(() => {
      created.settled = true;
      if (flights.get(key) === created) flights.delete(key);
    }).catch(() => {});
  }
  const shared = flight;
  shared.consumers++;
  return new Promise<T>((resolve, reject) => {
    let finished = false;
    const release = () => {
      if (finished) return;
      finished = true;
      signal?.removeEventListener("abort", abort);
      shared.consumers--;
      if (!shared.settled && shared.consumers === 0) shared.controller.abort();
    };
    const abort = () => {
      release();
      reject(signal?.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    shared.promise.then((value) => { if (!finished) { release(); resolve(value); } }, (error) => { if (!finished) { release(); reject(error); } });
  });
}

export interface PreloadModelPackagesOptions {
  isActiveBusy?: () => boolean;
}

function delayWithAbort(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function idleYield(signal: AbortSignal): Promise<void> {
  if (signal.aborted) return Promise.reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
  const requestIdle = (globalThis as unknown as {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  }).requestIdleCallback;
  if (typeof requestIdle === "function") {
    return new Promise((resolve, reject) => {
      const onAbort = () => {
        if (typeof (globalThis as unknown as { cancelIdleCallback?: (id: number) => void }).cancelIdleCallback === "function") {
          (globalThis as unknown as { cancelIdleCallback: (id: number) => void }).cancelIdleCallback(id);
        }
        reject(signal.reason ?? new DOMException("Aborted", "AbortError"));
      };
      const id = requestIdle.call(globalThis, () => {
        signal.removeEventListener("abort", onAbort);
        resolve();
      }, { timeout: 800 });
      signal.addEventListener("abort", onAbort, { once: true });
    });
  }
  return delayWithAbort(350, signal);
}

async function waitForLowPriorityWindow(signal: AbortSignal, isActiveBusy?: () => boolean): Promise<void> {
  while (isActiveBusy?.()) {
    signal.throwIfAborted();
    await delayWithAbort(150, signal);
  }
  signal.throwIfAborted();
  await idleYield(signal);
}

// warms non-selected packages in the background; active model loads via render path
export async function preloadModelPackages(
  packages: ModelPackage[], selectedModelId: string | null,
  load: (pack: ModelPackage, signal: AbortSignal) => Promise<unknown>, signal: AbortSignal,
  options?: PreloadModelPackagesOptions,
): Promise<void> {
  const selectedPack = packages.find((pack) => pack.models.some((model) => model.id === selectedModelId));
  const seen = new Set<string>();
  const queue: ModelPackage[] = [];
  // walk newest-first since startup defaults to the last entry
  for (const pack of [...packages].reverse()) {
    if (pack === selectedPack || pack.assets.length > 0 || seen.has(pack.id)) continue;
    seen.add(pack.id);
    queue.push(pack);
  }
  for (const pack of queue) {
    signal.throwIfAborted();
    await waitForLowPriorityWindow(signal, options?.isActiveBusy);
    signal.throwIfAborted();
    await load(pack, signal).catch((error: unknown) => {
      if (signal.aborted) throw error;
    });
  }
}
