export type Status = 'verified' | 'discrepancy' | 'pending';
export type Method = 'RFID' | 'Optical' | 'Manual';

export interface Loc {
  id: string;
  zone: string;
  rack: number;
  level: number;
  /** Rack grid position inside the zone (column, row). */
  i: number;
  j: number;
  sku: string;
  expected: number;
  counted: number;
  status: Status;
  lastMethod: Method;
  lastSeen: number;
}

export interface Ev {
  id: number;
  ts: number;
  loc: string;
  method: Method;
  result: 'verified' | 'discrepancy';
}

export type ExcKind = 'Quantity mismatch' | 'Unreadable tag';

export interface Exc {
  id: number;
  loc: string;
  kind: ExcKind;
  status: 'open' | 'resolved';
  openedAt: number;
  resolvedAt?: number;
}

export interface Unit {
  id: string;
  zone: string;
  status: 'idle' | 'en_route' | 'scanning' | 'charging';
  battery: number;
  target?: string;
  /** Ticks left in the current leg. */
  eta: number;
}

export interface Reader {
  id: string;
  zone: string;
  online: boolean;
  reads: number;
}

export interface Count {
  id: number;
  zone: string;
  method: Method;
  status: 'running' | 'done';
  progress: number;
  total: number;
  found: number;
  createdAt: number;
}

export interface Settings {
  site: string;
  live: boolean;
  /** Seconds between simulated reads. */
  interval: number;
}

export interface State {
  locs: Record<string, Loc>;
  zones: Record<string, string[]>;
  zoneList: string[];
  events: Ev[];
  exceptions: Exc[];
  units: Unit[];
  readers: Reader[];
  counts: Count[];
  settings: Settings;
  seq: number;
  clock: number;
}

export type Action =
  | { type: 'tick'; ts: number; rnd: number[] }
  | { type: 'read'; loc: string; method: Method; ok: boolean; ts: number }
  | { type: 'resolve'; exc: number; ts: number }
  | { type: 'dispatch'; unit: string; loc: string }
  | { type: 'startCount'; zone: string; method: Method; ts: number }
  | { type: 'toggleReader'; id: string }
  | { type: 'settings'; patch: Partial<Settings> }
  | { type: 'reset'; state: State };
