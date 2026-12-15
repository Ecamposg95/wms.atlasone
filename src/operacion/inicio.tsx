import { useEffect, useState } from 'react';
import { api, type Inicio as Resumen, type Sucursal } from '../api/wms';
import { Card, Icon } from '../components/ui';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const signo = (n: number) => (n > 0 ? `+${num(n)}` : num(n));
const hora = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
const ORIGEN: Record<string, string> = { RECEPCION: 'Recepción', BITACORA: 'Bitácora', CONCILIACION: 'Conciliación', CONTEO: 'Conteo', REACOMODO: 'Reacomodo', TRASPASO: 'Traspaso' };
const ATAJOS = [
  ['recepcion', 'Recibir mercancía'],
  ['bitacora', 'Capturar bitácora'],
  ['reacomodo', 'Reacomodar'],
  ['escaner', 'Escanear un código'],
] as const;

/** Qué espera a alguien en la sucursal y qué se movió hoy. Solo lectura. */
export function Inicio({ sucursal }: { sucursal: Sucursal }) {
  const [r, setR] = useState<Resumen | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    let vivo = true;
    const cargar = () => api.inicio(sucursal.id).then((x) => vivo && (setR(x), setError('')), (e: Error) => vivo && setError(e.message));
    void cargar();
    // Se refresca al volver a la pestaña: es la pantalla que se deja abierta.
    const alVolver = () => document.visibilityState === 'visible' && void cargar();
    document.addEventListener('visibilitychange', alVolver);
    return () => {
      vivo = false;
      document.removeEventListener('visibilitychange', alVolver);
    };
  }, [sucursal.id]);

  if (!r) return <Card>{error ? <p className="err" role="alert">{error}</p> : <p className="empty">Cargando el resumen de {sucursal.nombre}…</p>}</Card>;

  const p = r.pendientes;
  const uno = (n: number, singular: string, plural: string) => `${num(n)} ${n === 1 ? singular : plural}`;
  const pendientes: [number, string, string][] = (
    [
      [r.traspasos?.por_recibir ?? 0, 'traspasos', (n: number) => uno(n, 'traspaso por recibir', 'traspasos por recibir')],
      [r.traspasos?.con_diferencia ?? 0, 'traspasos', (n: number) => uno(n, 'traspaso con diferencia por aclarar', 'traspasos con diferencia por aclarar')],
      [p.bitacora_por_autorizar, 'bitacora', (n: number) => uno(n, 'salida de bitácora por autorizar', 'salidas de bitácora por autorizar')],
      [p.bitacora_error, 'bitacora', (n: number) => uno(n, 'documento de bitácora sin terminar', 'documentos de bitácora sin terminar')],
      [p.recepciones_sin_aplicar, 'recepcion', (n: number) => uno(n, 'recepción sin terminar de aplicar', 'recepciones sin terminar de aplicar')],
      [p.conteos_abiertos, 'conteo', (n: number) => uno(n, 'conteo abierto', 'conteos abiertos')],
      [p.conteos_por_aplicar, 'conteo', (n: number) => uno(n, 'conteo cerrado por aplicar', 'conteos cerrados por aplicar')],
      [p.ajustes_por_verificar, 'conteo', (n: number) => uno(n, 'ajuste de Atlas ONE por verificar', 'ajustes de Atlas ONE por verificar')],
      [r.conciliacion?.con_diferencia ?? 0, 'conciliacion', (n: number) => uno(n, 'producto no cuadra con Atlas ONE', 'productos no cuadran con Atlas ONE')],
    ] as [number, string, (n: number) => string][]
  )
    .filter(([n]) => n > 0)
    .map(([n, ruta, texto]) => [n, ruta, texto(n)]);

  return (
    <>
      <Card title="Pendientes">
        {r.atlas_error && <p className="err" role="alert">No se pudo consultar Atlas ONE: traspasos y conciliación no aparecen aquí por ahora. {r.atlas_error}</p>}
        {!pendientes.length && !r.atlas_error && <p className="ok" role="status">Nada pendiente en {sucursal.nombre}.</p>}
        {pendientes.length > 0 && (
          <ul className="pendientes">
            {pendientes.map(([, ruta, texto]) => (
              <li key={texto}>
                <a href={`#/${ruta}`}>
                  <Icon name={ruta} />
                  <span>{texto}</span>
                  <b aria-hidden="true">›</b>
                </a>
              </li>
            ))}
          </ul>
        )}
        {r.traspasos && r.traspasos.en_camino > 0 && <p className="muted note">{uno(r.traspasos.en_camino, 'traspaso enviado sigue', 'traspasos enviados siguen')} en camino a su destino.</p>}
      </Card>

      <div className="kpis">
        <div className="kpi"><span>Piezas que entraron hoy</span><b className="indigo">{num(r.hoy.entraron)}</b></div>
        <div className="kpi"><span>Piezas que salieron hoy</span><b className="ember">{num(r.hoy.salieron)}</b></div>
        <div className="kpi"><span>Ubicaciones ocupadas</span><b>{num(r.bodega.ocupadas)}<small> de {num(r.bodega.ubicaciones)}</small></b></div>
        <div className="kpi"><span>Piezas ubicadas</span><b>{num(r.bodega.piezas)}</b></div>
      </div>

      <Card title="Atajos">
        <div className="form-row">
          {ATAJOS.map(([ruta, texto]) => (
            <a key={ruta} className="btn" href={`#/${ruta}`}><Icon name={ruta} /> {texto}</a>
          ))}
        </div>
      </Card>

      <Card title="Últimos movimientos" right={<a className="btn" href="#/historial">Ver historial</a>}>
        {!r.recientes.length && <p className="empty">Todavía no hay movimientos en esta sucursal.</p>}
        {r.recientes.length > 0 && (
          <div className="scroll ancha">
            <table>
              <thead><tr><th>Fecha</th><th>Ubicación</th><th>Producto</th><th className="r">Cantidad</th><th>Documento</th><th>Quién</th></tr></thead>
              <tbody>
                {r.recientes.map((m) => (
                  <tr key={m.id}>
                    <td>{hora(m.created_at)}</td>
                    <td className="mono">{m.ubicacion}</td>
                    <td>{m.nombre ?? '—'} <span className="mono muted">{m.sku ?? ''}</span></td>
                    <td className={`r mono ${m.cantidad < 0 ? 'ember' : 'indigo'}`}>{signo(m.cantidad)}</td>
                    <td>{ORIGEN[m.origen] ?? m.origen} <span className="mono muted">{m.folio}</span></td>
                    <td>{m.usuario ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
