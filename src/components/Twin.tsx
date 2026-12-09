import { useMemo, useState, type KeyboardEvent } from 'react';
import { ROUTE_TICKS } from '../domain/reducer';
import { useStore } from '../domain/store';
import type { Loc } from '../domain/types';
import { ago, Pill } from './ui';

const A = 40;
const B = 20;
const H = 40;
const OX = 332;
const OY = 190;
const P = (u: number, v: number): [number, number] => [OX + (u - v) * A, OY + (u + v) * B];
const pts = (list: [number, number][]) => list.map((p) => p.join(',')).join(' ');
const DOCK: [number, number] = [8.4, 5.6];

function lerpPath(path: [number, number][], t: number): [number, number] {
  const seg = path.slice(1).map((p, k) => Math.hypot(p[0] - path[k][0], p[1] - path[k][1]));
  let left = seg.reduce((a, b) => a + b, 0) * Math.min(1, Math.max(0, t));
  for (let k = 0; k < seg.length; k++) {
    if (left <= seg[k]) {
      const f = seg[k] ? left / seg[k] : 0;
      return [path[k][0] + (path[k + 1][0] - path[k][0]) * f, path[k][1] + (path[k + 1][1] - path[k][1]) * f];
    }
    left -= seg[k];
  }
  return path[path.length - 1];
}

export function Twin({
  zone, selected, onSelect,
}: { zone: string; selected?: string; onSelect: (id: string) => void }) {
  const { state } = useStore();
  const ids = state.zones[zone] ?? [];
  // Front racks hide the ones behind them, so a single level can be isolated to reach any location.
  const [level, setLevel] = useState(0);
  const cubes = useMemo(
    () =>
      ids
        .map((id) => state.locs[id])
        .filter((l) => !level || l.level === level)
        .sort((p, q) => p.i + p.j - (q.i + q.j) || p.level - q.level),
    [ids, state.locs, level],
  );

  const grid: string[] = [];
  for (let u = 0.75; u < 9; u += 1.5) grid.push(`M${P(u, -1)}L${P(u, 6.6)}`);
  for (let v = 0.75; v < 6.6; v += 1.5) grid.push(`M${P(-1, v)}L${P(9, v)}`);

  const routes = state.units
    .filter((u) => u.target && state.locs[u.target]?.zone === zone)
    .map((u) => {
      const t = state.locs[u.target!];
      const au = t.i * 1.5 + 0.75;
      const path: [number, number][] = [DOCK, [au, DOCK[1]], [au, t.j * 1.5]];
      const pos = u.status === 'scanning' ? path[2] : lerpPath(path, 1 - u.eta / ROUTE_TICKS);
      return { u, path, pos };
    });
  const parked = state.units.filter((u) => !u.target && u.zone === zone);

  const key = (id: string) => (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      onSelect(id);
    }
  };

  const marker = (id: string, [u, v]: [number, number]) => {
    const [x, y] = P(u, v);
    return (
      <g key={id}>
        <circle cx={x} cy={y} r="20" className="unit-halo" />
        <circle cx={x} cy={y} r="10" className="unit-dot" />
        <g transform={`translate(${x + 16},${y + 8})`}>
          <rect width="72" height="22" rx="11" className="unit-tag" />
          <text x="36" y="15" textAnchor="middle" className="unit-text">
            {id}
          </text>
        </g>
      </g>
    );
  };

  return (
    <div className="twin">
      <svg viewBox="0 0 760 520" role="group" aria-label={`Digital twin of zone ${zone}`}>
        <polygon points={pts([P(-1, -1), P(9, -1), P(9, 6.6), P(-1, 6.6)])} className="floor" />
        <path d={grid.join('')} className="floor-grid" />
        {routes.map((r) => (
          <polyline key={r.u.id} points={pts(r.path.map((p) => P(p[0], p[1])))} className="route" />
        ))}
        {cubes.map((l: Loc) => {
          const [x, y0] = P(l.i * 1.5, l.j * 1.5);
          const y = y0 - (l.level - 1) * H;
          return (
            <g
              key={l.id}
              transform={`translate(${x},${y})`}
              className={`cube ${l.status}${l.id === selected ? ' sel' : ''}`}
              role="button"
              tabIndex={0}
              aria-label={`${l.id}, ${l.status}`}
              aria-pressed={l.id === selected}
              onClick={() => onSelect(l.id)}
              onKeyDown={key(l.id)}
            >
              <polygon className="f-l" points={`${-A},0 0,${B} 0,${B - H} ${-A},${-H}`} />
              <polygon className="f-r" points={`0,${B} ${A},0 ${A},${-H} 0,${B - H}`} />
              <polygon className="f-t" points={`0,${-H - B} ${A},${-H} 0,${B - H} ${-A},${-H}`} />
            </g>
          );
        })}
        {parked.map((u, k) => marker(u.id, [DOCK[0], DOCK[1] - k * 1.1]))}
        {routes.map((r) => marker(r.u.id, r.pos))}
      </svg>
      <div className="legend">
        <div className="seg" role="group" aria-label="Levels shown">
          {[0, 1, 2, 3, 4].map((n) => (
            <button key={n} className={level === n ? 'on' : ''} aria-pressed={level === n} onClick={() => setLevel(n)}>
              {n ? `N${n}` : 'All levels'}
            </button>
          ))}
        </div>
        <span><i className="sw sw-v" />Verified</span>
        <span><i className="sw sw-d" />Discrepancy</span>
        <span><i className="sw sw-p" />Pending</span>
        <span><i className="sw sw-r" />Fleet route</span>
      </div>
    </div>
  );
}

export function LocationPanel({ id, onClose }: { id: string; onClose: () => void }) {
  const { state, dispatch } = useStore();
  const l = state.locs[id];
  if (!l) return null;
  const idle = state.units.find((u) => u.status === 'idle');
  const assigned = state.units.find((u) => u.target === id);
  const ts = () => Date.now();
  return (
    <aside className="panel" aria-label={`Location ${l.id}`}>
      <div className="panel-head">
        <div className="mono strong">{l.id}</div>
        <button className="btn ghost" onClick={onClose}>
          Close
        </button>
      </div>
      <Pill value={l.status} />
      <dl>
        <dt>SKU</dt>
        <dd className="mono">{l.sku}</dd>
        <dt>Expected</dt>
        <dd>{l.expected}</dd>
        <dt>Counted</dt>
        <dd>{l.status === 'pending' ? '—' : l.counted}</dd>
        <dt>Last read</dt>
        <dd>
          {l.lastMethod} · {ago(l.lastSeen)}
        </dd>
      </dl>
      <div className="panel-actions">
        <button className="btn primary" onClick={() => dispatch({ type: 'read', loc: id, method: 'Manual', ok: true, ts: ts() })}>
          Mark verified
        </button>
        <button className="btn" onClick={() => dispatch({ type: 'read', loc: id, method: 'Manual', ok: false, ts: ts() })}>
          Flag discrepancy
        </button>
        <button
          className="btn"
          disabled={!idle || !!assigned}
          onClick={() => idle && dispatch({ type: 'dispatch', unit: idle.id, loc: id })}
        >
          {assigned ? `${assigned.id} assigned` : idle ? `Dispatch ${idle.id}` : 'No idle unit'}
        </button>
      </div>
    </aside>
  );
}
