import { describe, expect, it } from 'vitest';
import { kpis, reducer, ROUTE_TICKS, SCAN_TICKS } from './reducer';
import { seed } from './seed';
import type { State } from './types';

const T = 1_800_000_000_000;
const quiet = (s: State) => reducer(s, { type: 'settings', patch: { live: false } });
const tick = (s: State, rnd: number[] = Array(12).fill(0.5)) => reducer(s, { type: 'tick', ts: T, rnd });

describe('seed', () => {
  it('opens with the reference numbers', () => {
    const k = kpis(seed(T));
    expect(k.total).toBe(1260);
    expect(k.verified).toBe(1248);
    expect(k.open).toBe(12);
    expect(k.accuracy.toFixed(1)).toBe('99.2');
  });

  it('contains the three reference locations', () => {
    const s = seed(T);
    expect(s.locs['A01-N3-02'].status).toBe('discrepancy');
    expect(s.locs['A01-N3-03'].status).toBe('verified');
    expect(s.locs['A02-N4-01'].status).toBe('verified');
  });
});

describe('reads and exceptions', () => {
  it('a failed read opens one exception and a good read resolves it', () => {
    let s = seed(T);
    s = reducer(s, { type: 'read', loc: 'A01-N1-01', method: 'RFID', ok: false, ts: T });
    s = reducer(s, { type: 'read', loc: 'A01-N1-01', method: 'RFID', ok: false, ts: T });
    expect(kpis(s).open).toBe(13);
    expect(s.locs['A01-N1-01'].counted).toBeLessThan(s.locs['A01-N1-01'].expected);
    s = reducer(s, { type: 'read', loc: 'A01-N1-01', method: 'Optical', ok: true, ts: T });
    expect(kpis(s).open).toBe(12);
    expect(s.events[0]).toMatchObject({ loc: 'A01-N1-01', result: 'verified' });
  });

  it('resolving an exception verifies its location', () => {
    let s = seed(T);
    const exc = s.exceptions.find((e) => e.loc === 'A01-N3-02')!;
    s = reducer(s, { type: 'resolve', exc: exc.id, ts: T });
    expect(s.locs['A01-N3-02'].status).toBe('verified');
    expect(kpis(s).open).toBe(11);
  });
});

describe('fleet', () => {
  it('a dispatched unit recounts the target and returns to idle', () => {
    let s = quiet(seed(T));
    s = reducer(s, { type: 'dispatch', unit: 'AMR-07', loc: 'A01-N3-02' });
    expect(s.units[0].status).toBe('en_route');
    for (let k = 0; k < ROUTE_TICKS + SCAN_TICKS; k++) s = tick(s);
    expect(s.units[0].status).toBe('idle');
    expect(s.locs['A01-N3-02'].status).toBe('verified');
  });
});

describe('cycle counts', () => {
  it('runs through every location in the zone', () => {
    let s = quiet(seed(T));
    s = reducer(s, { type: 'startCount', zone: 'A01', method: 'RFID', ts: T });
    s = reducer(s, { type: 'startCount', zone: 'A01', method: 'RFID', ts: T });
    expect(s.counts).toHaveLength(1);
    for (let k = 0; k < 12; k++) s = tick(s);
    expect(s.counts[0]).toMatchObject({ status: 'done', progress: 72, total: 72, found: 0 });
    expect(s.zones.A01.every((id) => s.locs[id].status === 'verified')).toBe(true);
  });
});
