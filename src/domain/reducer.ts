import type { Action, Method, State } from './types';

export const ROUTE_TICKS = 4;
export const SCAN_TICKS = 2;
const COUNT_BATCH = 6;
const MAX_EVENTS = 200;

/** Shallow draft: top-level containers are copied once, entries are replaced, never mutated. */
function draft(s: State): State {
  return {
    ...s,
    locs: { ...s.locs },
    events: [...s.events],
    exceptions: [...s.exceptions],
    units: [...s.units],
    readers: [...s.readers],
    counts: [...s.counts],
  };
}

function read(d: State, id: string, method: Method, ok: boolean, ts: number) {
  const l = d.locs[id];
  if (!l) return;
  const counted = ok ? l.expected : Math.max(0, l.expected - 1 - (d.seq % 3));
  d.locs[id] = { ...l, counted, status: ok ? 'verified' : 'discrepancy', lastMethod: method, lastSeen: ts };
  d.events.unshift({ id: d.seq++, ts, loc: id, method, result: ok ? 'verified' : 'discrepancy' });
  if (d.events.length > MAX_EVENTS) d.events.length = MAX_EVENTS;
  const open = d.exceptions.findIndex((e) => e.loc === id && e.status === 'open');
  if (ok && open >= 0) d.exceptions[open] = { ...d.exceptions[open], status: 'resolved', resolvedAt: ts };
  if (!ok && open < 0)
    d.exceptions.unshift({ id: d.seq++, loc: id, kind: 'Quantity mismatch', status: 'open', openedAt: ts });
  if (!ok && open >= 0 && d.exceptions[open].kind !== 'Quantity mismatch')
    d.exceptions[open] = { ...d.exceptions[open], kind: 'Quantity mismatch' };
  if (method === 'RFID') {
    const r = d.readers.findIndex((x) => x.zone === l.zone);
    if (r >= 0) d.readers[r] = { ...d.readers[r], reads: d.readers[r].reads + 1 };
  }
}

function tick(d: State, ts: number, rnd: number[]) {
  d.clock++;

  d.units = d.units.map((u) => {
    if (u.status === 'charging') {
      const battery = Math.min(100, u.battery + 3);
      return { ...u, battery, status: battery >= 100 ? 'idle' : 'charging' };
    }
    if (u.status === 'en_route') {
      return u.eta > 1 ? { ...u, eta: u.eta - 1 } : { ...u, status: 'scanning', eta: SCAN_TICKS };
    }
    if (u.status === 'scanning') {
      if (u.eta > 1) return { ...u, eta: u.eta - 1 };
      const target = u.target!;
      read(d, target, 'Optical', true, ts);
      const battery = Math.max(0, u.battery - 4);
      return {
        ...u,
        zone: d.locs[target]?.zone ?? u.zone,
        target: undefined,
        eta: 0,
        battery,
        status: battery < 20 ? 'charging' : 'idle',
      };
    }
    return u;
  });

  d.counts = d.counts.map((c) => {
    if (c.status !== 'running') return c;
    const ids = d.zones[c.zone].slice(c.progress, c.progress + COUNT_BATCH);
    let found = c.found;
    ids.forEach((id, k) => {
      const ok = (rnd[3 + k] ?? 1) > 0.03;
      if (!ok) found++;
      read(d, id, c.method, ok, ts);
    });
    const progress = c.progress + ids.length;
    return { ...c, progress, found, status: progress >= c.total ? 'done' : 'running' };
  });

  const { live, interval } = d.settings;
  if (live && d.clock % Math.max(1, interval) === 0) {
    const ids = Object.keys(d.locs);
    const id = ids[Math.floor(rnd[0] * ids.length)];
    const online = d.readers.find((r) => r.zone === d.locs[id].zone)?.online;
    const method: Method = online && rnd[1] < 0.6 ? 'RFID' : 'Optical';
    read(d, id, method, rnd[2] > 0.04, ts);
  }
}

export function reducer(s: State, a: Action): State {
  if (a.type === 'reset') return a.state;
  const d = draft(s);
  switch (a.type) {
    case 'tick':
      tick(d, a.ts, a.rnd);
      break;
    case 'read':
      read(d, a.loc, a.method, a.ok, a.ts);
      break;
    case 'resolve': {
      const e = d.exceptions.find((x) => x.id === a.exc && x.status === 'open');
      if (e) read(d, e.loc, 'Manual', true, a.ts);
      break;
    }
    case 'dispatch': {
      const k = d.units.findIndex((u) => u.id === a.unit && u.status === 'idle');
      if (k >= 0 && d.locs[a.loc])
        d.units[k] = { ...d.units[k], status: 'en_route', target: a.loc, eta: ROUTE_TICKS };
      break;
    }
    case 'startCount':
      if (!d.counts.some((c) => c.zone === a.zone && c.status === 'running'))
        d.counts.unshift({
          id: d.seq++,
          zone: a.zone,
          method: a.method,
          status: 'running',
          progress: 0,
          total: d.zones[a.zone].length,
          found: 0,
          createdAt: a.ts,
        });
      break;
    case 'toggleReader':
      d.readers = d.readers.map((r) => (r.id === a.id ? { ...r, online: !r.online } : r));
      break;
    case 'settings':
      d.settings = { ...d.settings, ...a.patch };
      break;
  }
  return d;
}

export function kpis(s: State) {
  let verified = 0;
  let discrepancy = 0;
  let total = 0;
  for (const id in s.locs) {
    total++;
    const st = s.locs[id].status;
    if (st === 'verified') verified++;
    else if (st === 'discrepancy') discrepancy++;
  }
  const checked = verified + discrepancy;
  return {
    total,
    verified,
    discrepancy,
    accuracy: checked ? (verified / checked) * 100 : 100,
    open: s.exceptions.filter((e) => e.status === 'open').length,
  };
}
