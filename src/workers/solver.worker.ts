/// <reference lib="webworker" />
import Cube from 'cubejs';

type WorkerRequest =
  | { type: 'init' }
  | { type: 'solve'; id: number; facelets: string };

type WorkerResponse =
  | { type: 'ready'; elapsedMs: number }
  | { type: 'solution'; id: number; moves: string[]; elapsedMs: number }
  | { type: 'error'; id?: number; message: string };

let initialized = false;

function ensureInit() {
  if (initialized) return;
  const start = performance.now();
  Cube.initSolver();
  initialized = true;
  const elapsedMs = Math.round(performance.now() - start);
  const msg: WorkerResponse = { type: 'ready', elapsedMs };
  self.postMessage(msg);
}

self.onmessage = (event: MessageEvent<WorkerRequest>) => {
  const data = event.data;
  try {
    if (data.type === 'init') {
      ensureInit();
      return;
    }

    if (data.type === 'solve') {
      ensureInit();
      const start = performance.now();
      const cube = Cube.fromString(data.facelets);
      if (cube.isSolved()) {
        const msg: WorkerResponse = {
          type: 'solution',
          id: data.id,
          moves: [],
          elapsedMs: 0,
        };
        self.postMessage(msg);
        return;
      }
      const raw = cube.solve();
      const moves = raw
        .trim()
        .split(/\s+/)
        .filter((m) => m.length > 0);
      const elapsedMs = Math.round(performance.now() - start);
      const msg: WorkerResponse = {
        type: 'solution',
        id: data.id,
        moves,
        elapsedMs,
      };
      self.postMessage(msg);
    }
  } catch (err) {
    const msg: WorkerResponse = {
      type: 'error',
      id: data.type === 'solve' ? data.id : undefined,
      message: err instanceof Error ? err.message : String(err),
    };
    self.postMessage(msg);
  }
};
