import { useMemo, useState } from 'react';
import { LocationPanel, Twin } from '../components/Twin';
import { ago, Card, Pill, ZoneSelect } from '../components/ui';
import { kpis } from '../domain/reducer';
import { resetDemo, useStore } from '../domain/store';
import type { Ev, Method, Status } from '../domain/types';

function EventsTable({ events }: { events: Ev[] }) {
  if (!events.length) return <p className="empty">No events match.</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Location</th>
            <th>Method</th>
            <th>When</th>
            <th className="r">Status</th>
          </tr>
        </thead>
        <tbody>
          {events.map((e) => (
            <tr key={e.id}>
              <td className="mono">{e.loc}</td>
              <td>{e.method}</td>
              <td className="muted">{ago(e.ts)}</td>
              <td className="r">
                <Pill value={e.result} />
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TwinBlock({ zone, setZone }: { zone: string; setZone: (z: string) => void }) {
  const { state } = useStore();
  const [sel, setSel] = useState<string>();
  const pick = (z: string) => {
    setZone(z);
    setSel(undefined);
  };
  return (
    <Card title="Warehouse digital twin" right={<ZoneSelect zones={state.zoneList} value={zone} onChange={pick} />}>
      <div className="twin-wrap">
        <Twin zone={zone} selected={sel} onSelect={setSel} />
        {sel ? (
          <LocationPanel id={sel} onClose={() => setSel(undefined)} />
        ) : (
          <aside className="panel hint">Select a location to see its count and act on it.</aside>
        )}
      </div>
    </Card>
  );
}

export function Overview({ go }: { go: (r: string) => void }) {
  const { state } = useStore();
  const [zone, setZone] = useState('A01');
  const k = kpis(state);
  return (
    <>
      <div className="kpis">
        <div className="kpi">
          <span>Inventory accuracy</span>
          <b>
            {k.accuracy.toFixed(1)}
            <small>%</small>
          </b>
        </div>
        <div className="kpi">
          <span>Locations verified</span>
          <b className="indigo">{k.verified.toLocaleString('en-US')}</b>
        </div>
        <button className="kpi kpi-link" onClick={() => go('exceptions')}>
          <span>Open exceptions</span>
          <b className="ember">{k.open}</b>
        </button>
      </div>
      <TwinBlock zone={zone} setZone={setZone} />
      <Card
        title="Recent inventory events"
        right={
          <button className="btn ghost" onClick={() => go('inventory')}>
            View inventory ↗
          </button>
        }
      >
        <EventsTable events={state.events.slice(0, 6)} />
      </Card>
    </>
  );
}

export function DigitalTwin() {
  const [zone, setZone] = useState('A01');
  return <TwinBlock zone={zone} setZone={setZone} />;
}

const PAGE = 20;

export function Inventory() {
  const { state } = useStore();
  const [q, setQ] = useState('');
  const [zone, setZone] = useState('');
  const [status, setStatus] = useState<Status | ''>('');
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return Object.values(state.locs).filter(
      (l) =>
        (!zone || l.zone === zone) &&
        (!status || l.status === status) &&
        (!needle || l.id.toLowerCase().includes(needle) || l.sku.toLowerCase().includes(needle)),
    );
  }, [state.locs, q, zone, status]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  const reset = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };
  return (
    <Card
      title="Inventory by location"
      right={
        <>
          <label className="field">
            <span className="sr">Search</span>
            <input type="search" placeholder="Location or SKU" value={q} onChange={(e) => reset(setQ)(e.target.value)} />
          </label>
          <ZoneSelect zones={state.zoneList} value={zone} onChange={reset(setZone)} all />
          <label className="field">
            <span className="sr">Status</span>
            <select value={status} onChange={(e) => reset(setStatus)(e.target.value as Status | '')}>
              <option value="">All statuses</option>
              <option value="verified">Verified</option>
              <option value="discrepancy">Discrepancy</option>
              <option value="pending">Pending</option>
            </select>
          </label>
        </>
      }
    >
      {rows.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Location</th>
                <th>SKU</th>
                <th className="r">Expected</th>
                <th className="r">Counted</th>
                <th>Last read</th>
                <th className="r">Status</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(p * PAGE, p * PAGE + PAGE).map((l) => (
                <tr key={l.id}>
                  <td className="mono">{l.id}</td>
                  <td className="mono muted">{l.sku}</td>
                  <td className="r">{l.expected}</td>
                  <td className="r">{l.status === 'pending' ? '—' : l.counted}</td>
                  <td className="muted">
                    {l.lastMethod} · {ago(l.lastSeen)}
                  </td>
                  <td className="r">
                    <Pill value={l.status} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">No locations match these filters.</p>
      )}
      <div className="pager">
        <span className="muted">{rows.length.toLocaleString('en-US')} locations</span>
        <button className="btn" disabled={p === 0} onClick={() => setPage(p - 1)}>
          Previous
        </button>
        <span>
          {p + 1} / {pages}
        </span>
        <button className="btn" disabled={p >= pages - 1} onClick={() => setPage(p + 1)}>
          Next
        </button>
      </div>
    </Card>
  );
}

export function CycleCounts() {
  const { state, dispatch } = useStore();
  const [zone, setZone] = useState('A01');
  const [method, setMethod] = useState<Method>('RFID');
  const busy = state.counts.some((c) => c.zone === zone && c.status === 'running');
  return (
    <>
      <Card title="Start a cycle count">
        <div className="form-row">
          <ZoneSelect zones={state.zoneList} value={zone} onChange={setZone} />
          <label className="field">
            <span className="sr">Method</span>
            <select value={method} onChange={(e) => setMethod(e.target.value as Method)}>
              <option>RFID</option>
              <option>Optical</option>
            </select>
          </label>
          <button
            className="btn primary"
            disabled={busy}
            onClick={() => dispatch({ type: 'startCount', zone, method, ts: Date.now() })}
          >
            {busy ? 'Count in progress' : 'Start count'}
          </button>
          <span className="muted">{state.zones[zone].length} locations in zone {zone}</span>
        </div>
      </Card>
      <Card title="Counts">
        {state.counts.length ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Zone</th>
                  <th>Method</th>
                  <th>Progress</th>
                  <th className="r">Discrepancies</th>
                  <th>Started</th>
                  <th className="r">Status</th>
                </tr>
              </thead>
              <tbody>
                {state.counts.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.zone}</td>
                    <td>{c.method}</td>
                    <td>
                      <progress value={c.progress} max={c.total} aria-label={`Count progress, zone ${c.zone}`} />{' '}
                      <span className="muted">
                        {c.progress}/{c.total}
                      </span>
                    </td>
                    <td className="r">{c.found}</td>
                    <td className="muted">{ago(c.createdAt)}</td>
                    <td className="r">
                      <Pill value={c.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">No counts yet. Start one above to recount a whole zone.</p>
        )}
      </Card>
    </>
  );
}

export function Rfid() {
  const { state, dispatch } = useStore();
  const rfid = state.events.filter((e) => e.method === 'RFID').slice(0, 8);
  return (
    <>
      <Card title="RFID readers">
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Reader</th>
                <th>Zone</th>
                <th className="r">Reads this session</th>
                <th>Status</th>
                <th className="r">Action</th>
              </tr>
            </thead>
            <tbody>
              {state.readers.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.id}</td>
                  <td>{r.zone}</td>
                  <td className="r">{r.reads}</td>
                  <td>
                    <Pill value={r.online ? 'online' : 'offline'} />
                  </td>
                  <td className="r">
                    <button className="btn" onClick={() => dispatch({ type: 'toggleReader', id: r.id })}>
                      {r.online ? 'Take offline' : 'Bring online'}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <Card title="Latest RFID reads">
        <EventsTable events={rfid} />
      </Card>
    </>
  );
}

export function Fleet() {
  const { state, dispatch } = useStore();
  const open = state.exceptions.filter(
    (e) => e.status === 'open' && !state.units.some((u) => u.target === e.loc),
  );
  const [target, setTarget] = useState('');
  const loc = open.some((e) => e.loc === target) ? target : (open[0]?.loc ?? '');
  return (
    <Card
      title="Fleet"
      right={
        <label className="field">
          <span className="sr">Target location</span>
          <select value={loc} onChange={(e) => setTarget(e.target.value)} disabled={!open.length}>
            {open.length ? (
              open.map((e) => (
                <option key={e.id} value={e.loc}>
                  {e.loc} · {e.kind}
                </option>
              ))
            ) : (
              <option value="">No open exceptions</option>
            )}
          </select>
        </label>
      }
    >
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Unit</th>
              <th>Zone</th>
              <th>Battery</th>
              <th>Task</th>
              <th>Status</th>
              <th className="r">Action</th>
            </tr>
          </thead>
          <tbody>
            {state.units.map((u) => (
              <tr key={u.id}>
                <td className="mono">{u.id}</td>
                <td>{u.zone}</td>
                <td>
                  <meter value={u.battery} min={0} max={100} low={20} optimum={80} aria-label={`${u.id} battery`} />{' '}
                  <span className="muted">{u.battery}%</span>
                </td>
                <td className="mono muted">{u.target ?? '—'}</td>
                <td>
                  <Pill value={u.status} />
                </td>
                <td className="r">
                  <button
                    className="btn"
                    disabled={u.status !== 'idle' || !loc}
                    onClick={() => dispatch({ type: 'dispatch', unit: u.id, loc })}
                  >
                    Dispatch
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted note">A dispatched unit drives to the location, recounts it optically and closes its exception.</p>
    </Card>
  );
}

export function Exceptions() {
  const { state, dispatch } = useStore();
  const [show, setShow] = useState<'open' | 'resolved'>('open');
  const rows = state.exceptions.filter((e) => e.status === show);
  const idle = state.units.find((u) => u.status === 'idle');
  return (
    <Card
      title="Exceptions"
      right={
        <div className="seg" role="group" aria-label="Filter exceptions">
          {(['open', 'resolved'] as const).map((s) => (
            <button key={s} className={show === s ? 'on' : ''} aria-pressed={show === s} onClick={() => setShow(s)}>
              {s === 'open' ? 'Open' : 'Resolved'} · {state.exceptions.filter((e) => e.status === s).length}
            </button>
          ))}
        </div>
      }
    >
      {rows.length ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Location</th>
                <th>Type</th>
                <th className="r">Expected</th>
                <th className="r">Counted</th>
                <th>{show === 'open' ? 'Opened' : 'Resolved'}</th>
                <th className="r">{show === 'open' ? 'Action' : 'Status'}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((e) => {
                const l = state.locs[e.loc];
                const unit = state.units.find((u) => u.target === e.loc);
                return (
                  <tr key={e.id}>
                    <td className="mono">{e.loc}</td>
                    <td>{e.kind}</td>
                    <td className="r">{l.expected}</td>
                    <td className="r">{e.status === 'open' && e.kind === 'Unreadable tag' ? '—' : l.counted}</td>
                    <td className="muted">{ago(e.resolvedAt ?? e.openedAt)}</td>
                    <td className="r">
                      {e.status === 'resolved' ? (
                        <Pill value="resolved" />
                      ) : unit ? (
                        <Pill value={unit.status} />
                      ) : (
                        <span className="actions">
                          <button
                            className="btn"
                            disabled={!idle}
                            onClick={() => idle && dispatch({ type: 'dispatch', unit: idle.id, loc: e.loc })}
                          >
                            Send unit
                          </button>
                          <button className="btn primary" onClick={() => dispatch({ type: 'resolve', exc: e.id, ts: Date.now() })}>
                            Resolve
                          </button>
                        </span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="empty">{show === 'open' ? 'No open exceptions.' : 'Nothing resolved yet.'}</p>
      )}
    </Card>
  );
}

export function SettingsView() {
  const { state, dispatch } = useStore();
  const s = state.settings;
  return (
    <Card title="Settings">
      <div className="settings">
        <label>
          <span>Site name</span>
          <input type="text" value={s.site} onChange={(e) => dispatch({ type: 'settings', patch: { site: e.target.value } })} />
        </label>
        <label className="check">
          <input type="checkbox" checked={s.live} onChange={(e) => dispatch({ type: 'settings', patch: { live: e.target.checked } })} />
          <span>Simulate live reads</span>
        </label>
        <label>
          <span>Seconds between simulated reads: {s.interval}</span>
          <input
            type="range"
            min={1}
            max={15}
            value={s.interval}
            disabled={!s.live}
            onChange={(e) => dispatch({ type: 'settings', patch: { interval: Number(e.target.value) } })}
          />
        </label>
        <div>
          <button
            className="btn"
            onClick={() => {
              if (window.confirm('Reset all demo data to its starting state?')) resetDemo(dispatch);
            }}
          >
            Reset demo data
          </button>
        </div>
      </div>
    </Card>
  );
}
