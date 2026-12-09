import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './components/ui';
import { useStore } from './domain/store';
import { CycleCounts, DigitalTwin, Exceptions, Fleet, Inventory, Overview, Rfid, SettingsView } from './views/views';

const NAV = [
  ['overview', 'Overview', 'Warehouse overview'],
  ['inventory', 'Inventory', 'Inventory'],
  ['counts', 'Cycle counts', 'Cycle counts'],
  ['rfid', 'RFID', 'RFID'],
  ['fleet', 'Fleet', 'Fleet'],
  ['twin', 'Digital twin', 'Digital twin'],
  ['exceptions', 'Exceptions', 'Exceptions'],
  ['settings', 'Settings', 'Settings'],
] as const;

const current = () => {
  const r = window.location.hash.replace(/^#\/?/, '');
  return NAV.some((n) => n[0] === r) ? r : 'overview';
};

export default function App() {
  const { state } = useStore();
  const [route, setRoute] = useState(current);
  useEffect(() => {
    const on = () => setRoute(current());
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (r: string) => {
    window.location.hash = '/' + r;
  };
  const title = NAV.find((n) => n[0] === route)![2];
  const views: Record<string, ReactNode> = {
    overview: <Overview go={go} />,
    inventory: <Inventory />,
    counts: <CycleCounts />,
    rfid: <Rfid />,
    fleet: <Fleet />,
    twin: <DigitalTwin />,
    exceptions: <Exceptions />,
    settings: <SettingsView />,
  };
  const open = state.exceptions.filter((e) => e.status === 'open').length;

  return (
    <div className="app">
      <header className="top">
        <div className="lockup">
          <svg viewBox="0 0 375.71 340" aria-hidden="true" height="26">
            <g fill="currentColor">
              <polygon points="252.36 236.3 195.47 110.84 140.66 236.21 98.8 235.8 174.88 71.93 216.92 71.85 295.23 235.73 252.36 236.3" />
              <polygon points="235.1 264.18 156.85 264.18 169.04 236.37 222.59 236.45 235.1 264.18" />
              <path d="M322.77,271.46c-5.63,7.02-12.31,13.43-18.68,19.74-31,30.74-75.65,46.25-119.14,44.73-92.04-3.23-164.14-80-162.22-171.68C24.29,89.2,76.26,23.61,149.63,4.95,164.96,1.05,180.47-.39,196.78.09c49.74,1.45,95.91,25.54,126.33,64.35,47.43,60.52,48.14,146.58-.34,207.02ZM285.77,268.38c61.55-58.4,56.66-157.12-9.84-209.36-54.27-42.64-132.41-38.36-181.82,10.11-54.43,53.4-55.5,140.38-2.56,195.07,52.52,54.26,139.28,56.32,194.22,4.19Z" />
            </g>
          </svg>
          <div>
            <b>Atlas</b> <span>/ Inventory Intelligence</span>
          </div>
        </div>
        <div className="site">
          <i className={state.settings.live ? 'live' : ''} />
          {state.settings.site}
        </div>
      </header>
      <div className="body">
        <nav aria-label="Main">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#/${id}`} className={route === id ? 'on' : ''} aria-current={route === id ? 'page' : undefined}>
              <Icon name={id} />
              <span>{label}</span>
              {id === 'exceptions' && open > 0 && <em>{open}</em>}
            </a>
          ))}
        </nav>
        <main>
          <div className="title">
            <h1>{title}</h1>
            <span className="eyebrow">{state.settings.live ? 'Live' : 'Paused'}</span>
          </div>
          {views[route]}
          <p className="foot">Concepto · Datos ficticios</p>
        </main>
      </div>
    </div>
  );
}
