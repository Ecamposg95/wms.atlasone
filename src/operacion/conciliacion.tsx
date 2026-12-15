import { buscarUbicacion } from './ubicacion';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, type AjusteConciliacion, type Conciliacion as Datos, type ItemConciliacion, type Sucursal, type Ubicacion } from '../api/wms';
import { Card } from '../components/ui';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });

function Diferencia({ d }: { d: number }) {
  if (d === 0) return <span className="pill pill-good">Cuadra</span>;
  if (d > 0) return <span className="pill pill-info">{num(d)} sin ubicar</span>;
  return <span className="pill pill-bad">{num(-d)} de más</span>;
}

export function Conciliacion({ sucursal }: { sucursal: Sucursal }) {
  const [datos, setDatos] = useState<Datos | null>(null);
  const [ajustes, setAjustes] = useState<AjusteConciliacion[]>([]);
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([]);
  const [error, setError] = useState('');
  const [cargando, setCargando] = useState(false);
  const [revisado, setRevisado] = useState<Date | null>(null);
  const [soloDiferencias, setSoloDiferencias] = useState(true);
  const [abierto, setAbierto] = useState<string | null>(null);
  const [aviso, setAviso] = useState('');

  const cargar = useCallback(async () => {
    setCargando(true);
    setError('');
    try {
      const [c, a, u] = await Promise.all([api.conciliacion(sucursal.id), api.ajustesConciliacion(sucursal.id), api.ubicaciones(sucursal.id, true)]);
      setDatos(c);
      setAjustes(a);
      setUbicaciones(u);
      setRevisado(new Date());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setCargando(false);
    }
  }, [sucursal.id]);
  useEffect(() => {
    cargar();
  }, [cargar]);

  const items = (datos?.items ?? []).filter((i) => !soloDiferencias || i.diferencia !== 0 || i.pendientes.length);
  const r = datos?.resumen;

  return (
    <>
      <p className="muted note">
        Compara lo que Atlas ONE dice que hay en {sucursal.nombre} contra lo que el WMS tiene en sus ubicaciones. Los ajustes de aquí
        solo cambian el WMS: Atlas ONE manda en la existencia total.
      </p>

      {r && r.recepciones_pendientes.length > 0 && (
        <p className="err" role="alert">
          Hay recepciones que no terminaron de aplicarse ({r.recepciones_pendientes.join(', ')}). Reintenta en{' '}
          <a href="#/recepcion">Recepción</a> antes de conciliar esos productos.
        </p>
      )}

      {r && (
        <div className="kpis">
          <div className="kpi">
            <span>Productos que cuadran</span>
            <b className={r.con_diferencia ? '' : 'indigo'}>
              {r.cuadran}
              <small className="muted"> / {r.productos}</small>
            </b>
          </div>
          <div className="kpi">
            <span>Piezas sin ubicar</span>
            <b className={r.sin_ubicar ? 'indigo' : ''}>{num(r.sin_ubicar)}</b>
            <small className="muted note">En Atlas ONE, sin lugar en el WMS</small>
          </div>
          <div className="kpi">
            <span>Piezas de más en ubicaciones</span>
            <b className={r.de_mas ? 'ember' : ''}>{num(r.de_mas)}</b>
            <small className="muted note">Atlas ONE ya las descontó</small>
          </div>
        </div>
      )}

      <Card
        title="Diferencias por producto"
        right={
          <>
            <div className="seg" role="group" aria-label="Mostrar">
              <button className={soloDiferencias ? 'on' : ''} onClick={() => setSoloDiferencias(true)}>Con diferencia</button>
              <button className={soloDiferencias ? '' : 'on'} onClick={() => setSoloDiferencias(false)}>Todos</button>
            </div>
            <button className="btn" onClick={cargar} disabled={cargando}>{cargando ? 'Revisando…' : 'Volver a revisar'}</button>
          </>
        }
      >
        {revisado && <p className="muted note">Revisado contra Atlas ONE: {revisado.toLocaleTimeString('es-MX', { timeStyle: 'short' })}</p>}
        {error && <p className="err" role="alert">{error}</p>}
        {aviso && <p className="ok" role="status">{aviso}</p>}
        {datos && items.length === 0 && (
          <p className="empty">{datos.items.length ? 'Todo cuadra: el WMS coincide con Atlas ONE.' : 'Sin existencias en esta sucursal todavía.'}</p>
        )}
        {items.length > 0 && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Producto</th>
                  <th className="r">Atlas ONE</th>
                  <th className="r">WMS</th>
                  <th>Diferencia</th>
                  <th>Ubicaciones</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <Renglon
                    key={i.variant_id}
                    i={i}
                    abierto={abierto === i.variant_id}
                    onAbrir={() => {
                      setAviso('');
                      setAbierto(abierto === i.variant_id ? null : i.variant_id);
                    }}
                    ubicaciones={ubicaciones}
                    branchId={sucursal.id}
                    onListo={(msg) => {
                      setAbierto(null);
                      setAviso(msg);
                      cargar();
                    }}
                  />
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      <Card title="Ajustes recientes">
        {ajustes.length === 0 ? (
          <p className="empty">Sin ajustes de conciliación.</p>
        ) : (
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Fecha</th><th>Ajuste</th><th>Producto</th><th>Ubicación</th><th className="r">Piezas</th><th>Antes (Atlas / WMS)</th><th>Quién</th></tr>
              </thead>
              <tbody>
                {ajustes.map((a) => (
                  <tr key={a.id}>
                    <td>{fecha(a.created_at)}</td>
                    <td>{a.tipo === 'ACOMODO' ? 'Acomodo' : 'Baja'}</td>
                    <td>{a.nombre ?? '—'} <span className="mono muted">{a.sku}</span>{a.nota && <div className="muted note">{a.nota}</div>}</td>
                    <td className="mono">{a.ubicacion}</td>
                    <td className="r mono">{a.tipo === 'BAJA' ? '−' : '+'}{num(a.cantidad)}</td>
                    <td className="mono muted">{num(a.atlas)} / {num(a.wms)}</td>
                    <td>{a.usuario}</td>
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

function Renglon({
  i, abierto, onAbrir, ubicaciones, branchId, onListo,
}: {
  i: ItemConciliacion;
  abierto: boolean;
  onAbrir: () => void;
  ubicaciones: Ubicacion[];
  branchId: number;
  onListo: (msg: string) => void;
}) {
  const accion = i.pendientes.length ? null : i.diferencia > 0 ? 'acomodar' : i.diferencia < 0 ? 'baja' : null;
  return (
    <>
      <tr>
        <td>
          {i.nombre} <span className="mono muted">{i.sku}</span>
          {i.pendientes.length > 0 && <div className="muted note">Recepción pendiente: {i.pendientes.join(', ')}</div>}
        </td>
        <td className="r mono">{num(i.atlas)}</td>
        <td className="r mono">{num(i.wms)}</td>
        <td><Diferencia d={i.diferencia} /></td>
        <td className="mono muted">{i.ubicaciones.map((u) => `${u.ubicacion} (${num(u.cantidad)})`).join(', ') || '—'}</td>
        <td className="r">
          {accion && (
            <button className={`btn ${abierto ? 'primary' : ''}`} onClick={onAbrir} aria-expanded={abierto}>
              {accion === 'acomodar' ? 'Acomodar' : 'Dar de baja'}
            </button>
          )}
        </td>
      </tr>
      {abierto && accion && (
        <tr className="sub">
          <td colSpan={6}>
            <Ajuste i={i} tipo={accion} ubicaciones={ubicaciones} branchId={branchId} onListo={onListo} />
          </td>
        </tr>
      )}
    </>
  );
}

function Ajuste({
  i, tipo, ubicaciones, branchId, onListo,
}: {
  i: ItemConciliacion;
  tipo: 'acomodar' | 'baja';
  ubicaciones: Ubicacion[];
  branchId: number;
  onListo: (msg: string) => void;
}) {
  const falta = Math.abs(i.diferencia);
  const [ubicacion, setUbicacion] = useState(tipo === 'baja' ? i.ubicaciones[0]?.ubicacion ?? '' : '');
  const enUbicacion = i.ubicaciones.find((u) => u.ubicacion === ubicacion)?.cantidad ?? 0;
  const [cantidad, setCantidad] = useState(String(tipo === 'baja' ? Math.min(falta, enUbicacion) : falta));
  const [nota, setNota] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    const destino =
      tipo === 'baja'
        ? i.ubicaciones.find((u) => u.ubicacion === ubicacion)?.ubicacion_id
        : buscarUbicacion(ubicaciones, ubicacion)?.id;
    if (!destino) return setError(`No existe la ubicación «${ubicacion}».`);
    const n = Number(cantidad);
    if (!(n > 0)) return setError('Cantidad mayor a cero.');
    setEnviando(true);
    try {
      const r = await api.ajustar(tipo, { branch_id: branchId, variant_id: i.variant_id, ubicacion_id: destino, cantidad: n, nota: nota || undefined });
      onListo(
        `${tipo === 'acomodar' ? 'Se acomodaron' : 'Se dieron de baja'} ${num(r.cantidad)} piezas de ${i.nombre} ${tipo === 'acomodar' ? 'en' : 'de'} ${r.ubicacion}.` +
          (r.diferencia_restante ? ` Faltan ${num(r.diferencia_restante)}.` : ' Ya cuadra.'),
      );
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <form className="linea" onSubmit={enviar}>
      <p className="muted note ancho">
        {tipo === 'acomodar'
          ? `Atlas ONE tiene ${num(falta)} piezas que el WMS no sabe dónde están. Indica en qué ubicación están.`
          : `Atlas ONE ya descontó ${num(falta)} piezas (venta, merma o ajuste). Indica de qué ubicación salieron.`}
      </p>
      <label className="field">
        <span>Ubicación</span>
        {tipo === 'baja' ? (
          <select
            value={ubicacion}
            onChange={(e) => {
              setUbicacion(e.target.value);
              const hay = i.ubicaciones.find((u) => u.ubicacion === e.target.value)?.cantidad ?? 0;
              setCantidad(String(Math.min(falta, hay)));
            }}
          >
            {i.ubicaciones.map((u) => (
              <option key={u.ubicacion_id} value={u.ubicacion}>{u.ubicacion} · hay {num(u.cantidad)}</option>
            ))}
          </select>
        ) : (
          <>
            <input list={`ubic-${i.variant_id}`} value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} placeholder="A-01-1-1" autoComplete="off" autoFocus />
            <datalist id={`ubic-${i.variant_id}`}>
              {ubicaciones.map((u) => <option key={u.id} value={u.codigo} />)}
            </datalist>
          </>
        )}
      </label>
      <label className="field corto">
        <span>Piezas</span>
        <input inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
      </label>
      <label className="field">
        <span>Nota</span>
        <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="opcional" />
      </label>
      <button className="btn primary" disabled={enviando}>{enviando ? 'Guardando…' : tipo === 'acomodar' ? 'Acomodar' : 'Dar de baja'}</button>
      {error && <p className="err" role="alert">{error}</p>}
    </form>
  );
}
