import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { Icon } from './components/ui';
import { useStore } from './domain/store';
import { Login } from './operacion/login';
import { ConSesion, useSesion } from './operacion/sesion';
import { Bitacora } from './operacion/bitacora';
import { Conciliacion } from './operacion/conciliacion';
import { Conteo } from './operacion/conteo';
import { Escaner } from './operacion/escaner';
import { Etiquetas } from './operacion/etiquetas';
import { Historial } from './operacion/historial';
import { Inicio } from './operacion/inicio';
import { Productos } from './operacion/productos';
import { Reacomodo } from './operacion/reacomodo';
import { BotonTema } from './operacion/tema';
import { Traspasos } from './operacion/traspasos';
import { Existencias, Inventario, Recepcion, Ubicaciones } from './operacion/vistas';
import { PlanoBodega } from './operacion/plano';
const Bodega3D = lazy(() => import('./operacion/bodega3d'));
import { CycleCounts, DigitalTwin, Exceptions, Fleet, Inventory, Overview, Rfid, SettingsView } from './views/views';

/** Operación: datos reales vía la API del WMS y Atlas ONE. Agrupada como se trabaja en bodega. */
const GRUPOS = [
  ['Resumen', [
    ['inicio', 'Inicio', 'Inicio'],
  ]],
  ['Movimientos', [
    ['bitacora', 'Bitácora', 'Bitácora de bodega'],
    ['recepcion', 'Recepción', 'Recepción de mercancía'],
    ['reacomodo', 'Reacomodo', 'Reacomodo entre ubicaciones'],
    ['traspasos', 'Traspasos', 'Traspasos entre sucursales'],
  ]],
  ['Inventario', [
    ['productos', 'Productos', 'Catálogo de productos'],
    ['inventario', 'Inventario', 'Inventario de productos'],
    ['plano', 'Plano', 'Plano de la bodega'],
    ['bodega3d', 'Bodega 3D', 'Bodega en 3D'],
    ['existencias', 'Por ubicación', 'Existencias por ubicación'],
    ['historial', 'Historial', 'Historial de movimientos'],
    ['conteo', 'Conteo', 'Conteo físico'],
    ['conciliacion', 'Conciliación', 'Conciliación con Atlas ONE'],
  ]],
  ['Herramientas', [
    ['escaner', 'Escáner', 'Escáner de códigos'],
    ['etiquetas', 'Etiquetas', 'Etiquetas'],
    ['ubicaciones', 'Ubicaciones', 'Ubicaciones'],
  ]],
] as const;
const OPERACION = GRUPOS.flatMap((g) => [...g[1]]);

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
  return NAV.some((n) => n[0] === r) ? r : 'inicio';
};

export default function App() {
  const { state } = useStore();
  const { sesion, sucursal, elegirSucursal, salir, cargando } = useSesion();
  const [route, setRoute] = useState(current);
  // Menú lateral: en escritorio se puede reducir a iconos; en pantallas chicas es un cajón.
  const [reducido, setReducido] = useState(() => localStorage.getItem('wms_menu') === 'reducido');
  const [abierto, setAbierto] = useState(false);
  useEffect(() => localStorage.setItem('wms_menu', reducido ? 'reducido' : 'completo'), [reducido]);
  useEffect(() => {
    if (!abierto) return;
    const esc = (e: KeyboardEvent) => e.key === 'Escape' && setAbierto(false);
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [abierto]);
  useEffect(() => {
    const on = () => { setRoute(current()); setAbierto(false); };
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  const go = (r: string) => {
    window.location.hash = '/' + r;
  };
  const title = NAV.find((n) => n[0] === route)![2];
  const operacion = ES_OPERACION.has(route);
  const views: Record<string, ReactNode> = {
    inicio: <ConSesion>{({ sucursal }) => <Inicio key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    productos: <ConSesion>{({ sucursal }) => <Productos key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    bitacora: <ConSesion>{({ sucursal }) => <Bitacora key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    recepcion: <ConSesion>{({ sucursal }) => <Recepcion key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    inventario: <ConSesion>{({ sucursal }) => <Inventario key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    ubicaciones: <ConSesion>{({ sucursal }) => <Ubicaciones key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    existencias: <ConSesion>{({ sucursal }) => <Existencias key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    plano: <ConSesion>{({ sucursal }) => <PlanoBodega key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    bodega3d: <ConSesion>{({ sucursal }) => <Suspense fallback={<p className="empty">Cargando la bodega…</p>}><Bodega3D key={sucursal.id} sucursal={sucursal} /></Suspense>}</ConSesion>,
    escaner: <ConSesion>{({ sucursal }) => <Escaner key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    etiquetas: <ConSesion>{({ sucursal }) => <Etiquetas key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    historial: <ConSesion>{({ sucursal }) => <Historial key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    reacomodo: <ConSesion>{({ sucursal }) => <Reacomodo key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    traspasos: <ConSesion>{({ sucursal }) => <Traspasos key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
    conteo: <ConSesion>{({ sucursal }) => <Conteo key={sucursal.id} sucursal={sucursal} />}</ConSesion>,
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

  const LOGO = (
    <svg viewBox="0 0 375.71 340" aria-hidden="true" height="26">
      <g fill="currentColor">
        <polygon points="252.36 236.3 195.47 110.84 140.66 236.21 98.8 235.8 174.88 71.93 216.92 71.85 295.23 235.73 252.36 236.3" />
        <polygon points="235.1 264.18 156.85 264.18 169.04 236.37 222.59 236.45 235.1 264.18" />
        <path d="M322.77,271.46c-5.63,7.02-12.31,13.43-18.68,19.74-31,30.74-75.65,46.25-119.14,44.73-92.04-3.23-164.14-80-162.22-171.68C24.29,89.2,76.26,23.61,149.63,4.95,164.96,1.05,180.47-.39,196.78.09c49.74,1.45,95.91,25.54,126.33,64.35,47.43,60.52,48.14,146.58-.34,207.02ZM285.77,268.38c61.55-58.4,56.66-157.12-9.84-209.36-54.27-42.64-132.41-38.36-181.82,10.11-54.43,53.4-55.5,140.38-2.56,195.07,52.52,54.26,139.28,56.32,194.22,4.19Z" />
      </g>
    </svg>
  );
  const enlace = ([id, label]: readonly [string, string, string], extra?: ReactNode) => (
    <a key={id} href={`#/${id}`} className={route === id ? 'on' : ''} aria-current={route === id ? 'page' : undefined} title={reducido ? label : undefined}>
      <Icon name={id} />
      <span>{label}</span>
      {extra}
    </a>
  );
  const nombre = sesion ? sesion.usuario.full_name || sesion.usuario.username : '';

  return (
    <div className={`app${reducido ? ' reducido' : ''}${abierto ? ' menu-abierto' : ''}`}>
      <aside className="side" aria-label="Menú">
        <div className="side-top">
          <div className="lockup">
            {LOGO}
            <div className="lockup-texto">
              <b>Atlas</b> <span>{operacion ? 'ONE · WMS' : '/ Inventory Intelligence'}</span>
            </div>
          </div>
          <button className="icono solo-escritorio" onClick={() => setReducido(!reducido)} aria-label={reducido ? 'Ampliar el menú' : 'Reducir el menú'} aria-pressed={reducido}>
            <Icon name={reducido ? 'ampliar' : 'reducir'} />
          </button>
          <button className="icono solo-movil" onClick={() => setAbierto(false)} aria-label="Cerrar el menú">
            <Icon name="cerrar" />
          </button>
        </div>
        <nav aria-label="Secciones">
          {GRUPOS.map(([grupo, items]) => (
            <div className="nav-grupo" key={grupo}>
              <span className="nav-group">{grupo}</span>
              {items.map((i) => enlace(i))}
            </div>
          ))}
          {MOSTRAR_DEMO && (
            <div className="nav-grupo">
              <span className="nav-group">Demo · datos ficticios</span>
              {DEMO.map((i) => enlace(i, i[0] === 'exceptions' && open > 0 ? <em>{open}</em> : null))}
            </div>
          )}
        </nav>
        {operacion && sesion && (
          <div className="side-pie">
            <div className="quien" title={nombre}>
              <i aria-hidden="true">{nombre.slice(0, 1).toUpperCase()}</i>
              <div>
                <b>{nombre}</b>
                <span>{ROLES[sesion.usuario.role] ?? sesion.usuario.role}</span>
              </div>
            </div>
            <BotonTema />
            <button className="icono" onClick={salir} aria-label="Salir" title="Salir">
              <Icon name="salir" />
            </button>
          </div>
        )}
      </aside>
      <button className="velo" aria-label="Cerrar el menú" tabIndex={abierto ? 0 : -1} onClick={() => setAbierto(false)} />
      <div className="zona">
        <header className="top">
          <button className="icono solo-movil" onClick={() => setAbierto(true)} aria-label="Abrir el menú" aria-expanded={abierto}>
            <Icon name="menu" />
          </button>
          <h1>{title}</h1>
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
                  <b>{sucursal.nombre}</b>
                )}
              </div>
            ) : null
          ) : (
            <div className="site">
              <i className={state.settings.live ? 'live' : ''} />
              {state.settings.site}
            </div>
          )}
        </header>
        <main>
          {views[route]}
          <p className="foot">{operacion ? 'Atlas ONE · WMS · Conectado a Atlas ONE' : 'Concepto · Datos ficticios'}</p>
        </main>
      </div>
    </div>
  );
}

const ROLES: Record<string, string> = {
  DUEÑO: 'Dueño', ADMINISTRADOR: 'Administración', GERENTE: 'Gerencia', BODEGUERO: 'Bodega', CAJERO: 'Caja', VENDEDOR: 'Ventas',
};
