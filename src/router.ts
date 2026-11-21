import type { StarData } from './data';
import type { RouteOptions, RouteOutcome } from './route';
import type { RouteRequest } from './routeWorker';

/** Runs route searches off the main thread. Only the most recent request's answer is delivered. */
export class Router {
  private readonly worker = new Worker(new URL('./routeWorker.ts', import.meta.url), { type: 'module' });
  private nextId = 0;
  private pending: { id: number; resolve: (o: RouteOutcome | null) => void } | null = null;

  constructor(data: StarData) {
    const ns = data.systems.length;
    const primaries = new Uint32Array(ns);
    const memberStart = new Uint32Array(ns + 1);
    let total = 0;
    data.systems.forEach((sys, s) => { primaries[s] = sys.primary; memberStart[s] = total; total += sys.members.length; });
    memberStart[ns] = total;
    const members = new Uint32Array(total);
    data.systems.forEach((sys, s) => members.set(sys.members, memberStart[s]));
    const init: RouteRequest = { type: 'init', positions: data.positions.slice(), absmag: data.absmag.slice(), primaries, memberStart, members };
    this.worker.postMessage(init, [init.positions.buffer, init.absmag.buffer, primaries.buffer, memberStart.buffer, members.buffer]);
    // Surface worker failures as a route error instead of leaving the panel on "Plotting…".
    this.worker.onerror = (e) => {
      console.error('route worker error', e.message);
      this.pending?.resolve({ ok: false, reason: `Route worker failed: ${e.message || 'unknown error'}` });
      this.pending = null;
    };
    this.worker.onmessageerror = () => console.error('route worker message error');
    this.worker.onmessage = (e: MessageEvent<{ id: number; outcome: RouteOutcome }>) => {
      if (this.pending && e.data.id === this.pending.id) {
        this.pending.resolve(e.data.outcome);
        this.pending = null;
      }
    };
  }

  /** Resolves with the outcome, or null if a newer request superseded this one. */
  route(from: number, to: number, opt: RouteOptions): Promise<RouteOutcome | null> {
    this.pending?.resolve(null);
    const id = ++this.nextId;
    return new Promise((resolve) => {
      this.pending = { id, resolve };
      const msg: RouteRequest = { type: 'route', id, from, to, opt };
      this.worker.postMessage(msg);
    });
  }
}
