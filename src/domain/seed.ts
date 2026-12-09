import type { Exc, Loc, State } from './types';

export const COLS = 6;
export const ROWS = 4;
const TOTAL = 1260;

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pad = (n: number) => String(n).padStart(2, '0');
export const locId = (zone: string, level: number, rack: number) => `${zone}-N${level}-${pad(rack)}`;

/** Fictional demo data. Deterministic so the opening numbers are always the same. */
export function seed(now: number = Date.now()): State {
  const rnd = mulberry32(95);
  const zoneList: string[] = [];
  for (const a of ['A', 'B', 'C']) for (let n = 1; n <= 6; n++) zoneList.push(a + pad(n));

  const locs: Record<string, Loc> = {};
  const zones: Record<string, string[]> = {};
  const order: string[] = [];
  zoneList.forEach((zone, z) => {
    zones[zone] = [];
    for (let j = 0; j < ROWS; j++)
      for (let i = 0; i < COLS; i++) {
        const levels = 2 + ((i * 7 + j * 3 + z * 2) % 3);
        const rack = j * COLS + i + 1;
        for (let level = 1; level <= levels; level++) {
          if (order.length >= TOTAL) continue;
          const expected = 4 + Math.floor(rnd() * 116);
          const id = locId(zone, level, rack);
          locs[id] = {
            id, zone, rack, level, i, j,
            sku: 'SKU-' + String(1000 + Math.floor(rnd() * 9000)),
            expected,
            counted: expected,
            status: 'verified',
            lastMethod: rnd() < 0.6 ? 'RFID' : 'Optical',
            lastSeen: now - Math.floor(rnd() * 36e5 * 8),
          };
          zones[zone].push(id);
          order.push(id);
        }
      }
  });

  const exceptions: Exc[] = [];
  let seq = 1;
  const flag = (id: string, kind: Exc['kind'], age: number) => {
    const l = locs[id];
    if (kind === 'Quantity mismatch') {
      l.status = 'discrepancy';
      l.counted = Math.max(0, l.expected - 1 - Math.floor(rnd() * 4));
    } else {
      l.status = 'pending';
    }
    l.lastSeen = now - age;
    exceptions.push({ id: seq++, loc: id, kind, status: 'open', openedAt: now - age });
  };
  flag('A01-N3-02', 'Quantity mismatch', 2 * 6e4);
  locs['A01-N3-02'].lastMethod = 'RFID';
  const picks = [97, 211, 334, 468, 579, 702, 815, 944, 1090];
  picks.forEach((p, k) => flag(order[p], 'Quantity mismatch', (k + 2) * 17 * 6e4));
  flag(order[150], 'Unreadable tag', 41 * 6e4);
  flag(order[1001], 'Unreadable tag', 95 * 6e4);

  const touch = (id: string, method: 'RFID' | 'Optical', age: number) => {
    locs[id].lastMethod = method;
    locs[id].lastSeen = now - age;
  };
  touch('A01-N3-03', 'Optical', 5 * 6e4);
  touch('A02-N4-01', 'RFID', 9 * 6e4);

  return {
    locs,
    zones,
    zoneList,
    events: [
      { id: seq++, ts: now - 2 * 6e4, loc: 'A01-N3-02', method: 'RFID', result: 'discrepancy' },
      { id: seq++, ts: now - 5 * 6e4, loc: 'A01-N3-03', method: 'Optical', result: 'verified' },
      { id: seq++, ts: now - 9 * 6e4, loc: 'A02-N4-01', method: 'RFID', result: 'verified' },
    ],
    exceptions,
    units: [
      { id: 'AMR-07', zone: 'A01', status: 'idle', battery: 86, eta: 0 },
      { id: 'AMR-03', zone: 'A02', status: 'idle', battery: 64, eta: 0 },
      { id: 'AMR-11', zone: 'B03', status: 'idle', battery: 92, eta: 0 },
      { id: 'AMR-12', zone: 'C02', status: 'charging', battery: 31, eta: 0 },
    ],
    readers: zoneList.map((zone) => ({ id: 'RDR-' + zone, zone, online: zone !== 'C05', reads: 0 })),
    counts: [],
    settings: { site: 'Demo · Querétaro', live: true, interval: 4 },
    seq,
    clock: 0,
  };
}
