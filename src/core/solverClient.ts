import type { Move } from './cubeTypes';

type WorkerResponse =
  | { type: 'ready'; elapsedMs: number }
  | { type: 'solution'; id: number; moves: string[]; elapsedMs: number }
  | { type: 'error'; id?: number; message: string };

interface PendingRequest {
  resolve: (result: { moves: Move[]; elapsedMs: number }) => void;
  reject: (err: Error) => void;
}

class SolverClient {
  private worker: Worker | null = null;
  private ready = false;
  private readyListeners = new Set<() => void>();
  private pending = new Map<number, PendingRequest>();
  private nextId = 1;

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../workers/solver.worker.ts', import.meta.url), {
      type: 'module',
    });
    worker.onmessage = (event: MessageEvent<WorkerResponse>) => {
      const data = event.data;
      if (data.type === 'ready') {
        this.ready = true;
        this.readyListeners.forEach((cb) => cb());
        this.readyListeners.clear();
        return;
      }
      if (data.type === 'solution') {
        const req = this.pending.get(data.id);
        if (req) {
          this.pending.delete(data.id);
          req.resolve({ moves: data.moves as Move[], elapsedMs: data.elapsedMs });
        }
        return;
      }
      if (data.type === 'error') {
        if (data.id !== undefined) {
          const req = this.pending.get(data.id);
          if (req) {
            this.pending.delete(data.id);
            req.reject(new Error(data.message));
          }
        }
      }
    };
    worker.onerror = (err) => {
      this.pending.forEach((req) => req.reject(new Error(err.message || 'Solver worker error')));
      this.pending.clear();
    };
    this.worker = worker;
    return worker;
  }

  prewarm(): void {
    const w = this.ensureWorker();
    w.postMessage({ type: 'init' });
  }

  isReady(): boolean {
    return this.ready;
  }

  onReady(cb: () => void): () => void {
    if (this.ready) {
      cb();
      return () => {};
    }
    this.readyListeners.add(cb);
    return () => this.readyListeners.delete(cb);
  }

  solve(facelets: string): Promise<{ moves: Move[]; elapsedMs: number }> {
    const w = this.ensureWorker();
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      w.postMessage({ type: 'solve', id, facelets });
    });
  }
}

export const solverClient = new SolverClient();
