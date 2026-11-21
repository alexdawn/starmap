/// <reference lib="webworker" />
import { findRoute, type RouteData, type RouteOptions } from './route';

/** Messages: one 'init' with the star data, then any number of 'route' requests (latest wins). */
export type RouteRequest =
  | { type: 'init'; positions: Float32Array; absmag: Float32Array; primaries: Uint32Array; memberStart: Uint32Array; members: Uint32Array }
  | { type: 'route'; id: number; from: number; to: number; opt: RouteOptions };

let data: RouteData | null = null;

self.onmessage = (e: MessageEvent<RouteRequest>) => {
  const msg = e.data;
  if (msg.type === 'init') {
    const systems = Array.from(msg.primaries, (primary, s) => ({
      primary,
      members: Array.from(msg.members.subarray(msg.memberStart[s], msg.memberStart[s + 1])),
    }));
    data = { positions: msg.positions, absmag: msg.absmag, systems };
    return;
  }
  if (!data) return;
  const outcome = findRoute(data, msg.from, msg.to, msg.opt);
  (self as unknown as Worker).postMessage({ id: msg.id, outcome });
};
