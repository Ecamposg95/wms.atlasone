import { useEffect, useState, type ReactNode } from 'react';
import { Icon } from './components/ui';
import { useStore } from './domain/store';
import { Login } from './operacion/login';
import { ConSesion, useSesion } from './operacion/sesion';
import { Bitacora } from './operacion/bitacora';
import { Conciliacion } from './operacion/conciliacion';
import { Existencias, Inventario, Recepcion, Ubicaciones } from './operacion/vistas';
import { CycleCounts, DigitalTwin, Exceptions, Fleet, Inventory, Overview, Rfid, SettingsView } from './views/views';

/** Operación: datos reales vía la API del WMS y Atlas ONE. */
const OPERACION = [
  ['bitacora', 'Bitácora', 'Bitácora de bodega'],
  ['recepcion', 'Recepción', 'Recepción de mercancía'],
  ['inventario', 'Inventario', 'Inventario de productos'],
  ['ubicaciones', 'Ubicaciones', 'Ubicaciones'],
  ['existencias', 'Por ubicación', 'Existencias por ubicación'],
  ['conciliacion', 'Conciliación', 'Conciliación con Atlas ONE'],
] as const;

/** Concepto con datos ficticios (simulación en el navegador). */
const DEMO = [
  ['overview', 'Overview', 'Warehouse overview'],
  ['inventory', 'Inventory', 'Inventory'],
  ['counts', 'Cycle counts', 'Cycle counts'],
  ['rfid', 'RFID', 'RFID'],
  ['fleet', 'Fleet', 'Fleet'],
  ['twin', 'Digital twin', 'Digital twin'],
  ['exceptions', 'Exceptions', 'Exceptions'],
  ['settings', 'Settings', 'Settings'],
] as const;

/**
 * La demo (datos ficticios) se ve en desarrollo. En un build de producción solo
 * aparece con VITE_MOSTRAR_DEMO=1, para que nadie confunda datos inventados con
 * su almacén.
 */
export const MOSTRAR_DEMO = import.meta.env.DEV || import.meta.env.VITE_MOSTRAR_DEMO === '1';

const NAV = MOSTRAR_DEMO ? [...OPERACION, ...DEMO] : [...OPERACION];
const ES_OPERACION = new Set<string>(OPERACION.map((n) => n[0]));

const current = () => {
  const r = window.location.hash.replace(/^#\/?/, '');
  return NAV.some((n) => n[0] === r) ? r : 'recepcion';
};

export default function App() {
  const { state } = useStore();
  const { sesion, sucursal, elegirSucursal, salir, cargando } = useSesion();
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
  const operacion = ES_OPERACION.has(route);
  const views: Record<string, ReactNode> = {
    bitacora: <ConSesion>{({ sucursal }) => <Bitacora key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    recepcion: <ConSesion>{({ sucursal }) => <Recepcion key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    inventario: <ConSesion>{({ sucursal }) => <Inventario key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    ubicaciones: <ConSesion>{({ sucursal }) => <Ubicaciones key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    existencias: <ConSesion>{({ sucursal }) => <Existencias key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    conciliacion: <ConSesion>{({ sucursal }) => <Conciliacion key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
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

  // Sin sesión, la operación es solo el login a pantalla completa (como en Atlas ONE).
  if (operacion && !cargando && !sesion) return <Login />;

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
            <b>Atlas</b> <span>{operacion ? 'ONE · WMS' : '/ Inventory Intelligence'}</span>
          </div>
        </div>
        {operacion ? (
          sesion && sucursal ? (
            <div className="site">
              <i className="live" />
              {sesion.sucursales.length > 1 ? (
                <select aria-label="Sucursal" value={sucursal.id} onChange={(e) => elegirSucursal(Number(e.target.value))}>
                  {sesion.sucursales.map((s) => (
                    <option key={s.id} value={s.id}>{s.nombre}</option>
                  ))}
                </select>
              ) : (
                sucursal.nombre
              )}
              <span>· {sesion.usuario.full_name || sesion.usuario.username}</span>
              <button className="btn ghost" onClick={salir}>Salir</button>
            </div>
          ) : null
        ) : (
          <div className="site">
            <i className={state.settings.live ? 'live' : ''} />
            {state.settings.site}
          </div>
        )}
      </header>
      <div className="body">
        <nav aria-label="Main">
          <span className="nav-group">Operación</span>
          {OPERACION.map(([id, label]) => (
            <a key={id} href={`#/${id}`} className={route === id ? 'on' : ''} aria-current={route === id ? 'page' : undefined}>
              <Icon name={id} />
              <span>{label}</span>
            </a>
          ))}
          {MOSTRAR_DEMO && <span className="nav-group">Demo · datos ficticios</span>}
          {(MOSTRAR_DEMO ? DEMO : []).map(([id, label]) => (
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
            <span className="eyebrow">{operacion ? 'Conectado a Atlas ONE' : state.settings.live ? 'Live' : 'Paused'}</span>
          </div>
          {views[route]}
          <p className="foot">{operacion ? 'Atlas ONE · WMS' : 'Concepto · Datos ficticios'}</p>
        </main>
      </div>
    </div>
  );
}
