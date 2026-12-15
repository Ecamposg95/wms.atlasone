import { buscarUbicacion } from './ubicacion';
import { useEffect, useMemo, useState } from 'react';
import { Card } from '../components/ui';
import { BotonCamara } from './camara';
import { api, type Existencia, type Reacomodo as Doc, type Sucursal, type Ubicacion } from '../api/wms';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });

/**
 * Reacomodo: pasar piezas de una ubicación a otra. Tres pasos pensados para
 * hacerse de pie con el teléfono: de dónde (se escanea la ubicación), qué
 * (todo, o producto por producto) y a dónde.
 */
export function Reacomodo({ sucursal }: { sucursal: Sucursal }) {
  const [ubis, setUbis] = useState<Ubicacion[] | null>(null);
  const [historial, setHistorial] = useState<Doc[] | null>(null);
  const [origen, setOrigen] = useState('');
  const [destino, setDestino] = useState('');
  const [contenido, setContenido] = useState<Existencia[] | null>(null);
  const [cant, setCant] = useState<Record<string, string>>({});
  const [nota, setNota] = useState('');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const cargar = () => {
    api.ubicaciones(sucursal.id).then(setUbis, (e: Error) => setError(e.message));
    api.reacomodos(sucursal.id).then(setHistorial, (e: Error) => setError(e.message));
  };
  useEffect(cargar, [sucursal.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const buscar = (codigo: string) => (ubis ? buscarUbicacion(ubis, codigo) : undefined);
  const uOrigen = buscar(origen), uDestino = buscar(destino);

  // Al elegir el origen se trae lo que tiene.
  useEffect(() => {
    setContenido(null);
    setCant({});
    if (!uOrigen) return;
    let vivo = true;
    api.existencias({ branch_id: sucursal.id, ubicacion_id: uOrigen.id, limit: 200 }).then((r) => vivo && setContenido(r.items), (e: Error) => vivo && setError(e.message));
    return () => { vivo = false; };
  }, [uOrigen?.id, sucursal.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const lineas = useMemo(
    () => (contenido ?? []).map((x) => ({ x, n: Number(cant[x.variant_id] ?? '') || 0 })).filter((l) => l.n > 0),
    [contenido, cant],
  );
  const total = lineas.reduce((s, l) => s + l.n, 0);
  const pasados = lineas.filter((l) => l.n > l.x.cantidad);
  const poner = (id: string, v: string) => { setCant((c) => ({ ...c, [id]: v })); setOk(''); setError(''); };
  const todo = () => setCant(Object.fromEntries((contenido ?? []).map((x) => [x.variant_id, String(x.cantidad)])));

  /** Un código leído suma una pieza de ese producto, hasta lo que hay. */
  const porCodigo = async (codigo: string) => {
    if (!contenido) return;
    setError('');
    const t = codigo.trim().toUpperCase();
    let x = contenido.find((c) => c.sku?.toUpperCase() === t);
    if (!x) {
      // El código de barras no viaja con la existencia del WMS: se pregunta al catálogo.
      const r = await api.catalogo(sucursal.id, codigo.trim()).catch(() => []);
      const ids = new Set(r.filter((v) => v.barcode === codigo.trim() || v.sku?.toUpperCase() === t).map((v) => v.variant_id));
      x = contenido.find((c) => ids.has(c.variant_id));
    }
    if (!x) return setError(`${uOrigen?.codigo} no tiene ningún producto con el código ${codigo.trim()}.`);
    const id = x.variant_id, max = x.cantidad;
    setCant((c) => ({ ...c, [id]: String(Math.min(max, (Number(c[id] ?? '') || 0) + 1)) }));
  };

  const mover = async () => {
    if (!uOrigen || !uDestino) return;
    setOcupado(true);
    setError('');
    setOk('');
    try {
      const r = await api.reacomodar({ branch_id: sucursal.id, origen_id: uOrigen.id, destino_id: uDestino.id, lineas: lineas.map((l) => ({ variant_id: l.x.variant_id, cantidad: l.n })), nota: nota.trim() || undefined }, clave);
      setOk(`${r.folio}: ${num(r.piezas)} ${r.piezas === 1 ? 'pieza pasó' : 'piezas pasaron'} de ${r.origen} a ${r.destino}.`);
      setClave(crypto.randomUUID());
      setOrigen('');
      setDestino('');
      setNota('');
      cargar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  const problema =
    !uOrigen || !contenido ? '' :
    !total ? 'Indica cuántas piezas se mueven.' :
    pasados.length ? `Pides más de lo que hay de: ${pasados.map((l) => l.x.nombre).join(', ')}.` :
    !destino.trim() ? 'Falta la ubicación de destino.' :
    !uDestino ? `No existe la ubicación «${destino.trim().toUpperCase()}».` :
    uDestino.id === uOrigen.id ? 'El destino es la misma ubicación.' :
    !uDestino.activa ? `${uDestino.codigo} está inactiva.` : '';

  if (ubis && !ubis.length) return <Card title="Primero da de alta ubicaciones"><p className="muted">El reacomodo mueve piezas entre ubicaciones. Créalas en <a href="#/ubicaciones">Ubicaciones</a>.</p></Card>;

  return (
    <>
      <Card title="Mover piezas de una ubicación a otra">
        <div className="pila">
          <label className="field">
            <span>1 · De qué ubicación salen</span>
            <div className="con-camara">
              <input list="reacomodo-ubis" value={origen} onChange={(e) => { setOrigen(e.target.value); setOk(''); setError(''); }} placeholder="Escanea o escribe, p. ej. A-01-1-1" autoComplete="off" aria-label="Ubicación de origen" />
              <BotonCamara onCodigo={(c) => { setOrigen(c.toUpperCase()); setOk(''); setError(''); }} titulo="Escanear ubicación de origen" />
            </div>
          </label>
          <datalist id="reacomodo-ubis">{ubis?.map((u) => <option key={u.id} value={u.codigo} />)}</datalist>
          {origen.trim() && ubis && !uOrigen && <p className="muted note">No existe la ubicación «{origen.trim().toUpperCase()}».</p>}

          {uOrigen && contenido && !contenido.length && <p className="empty">{uOrigen.codigo} está vacía: no hay nada que mover.</p>}
          {uOrigen && contenido && contenido.length > 0 && (
            <>
              <div className="form-row entre">
                <span className="muted">2 · Qué se mueve de <b className="mono">{uOrigen.codigo}</b></span>
                <span className="form-row">
                  <BotonCamara onCodigo={porCodigo} continuo titulo={`Escanear productos de ${uOrigen.codigo}`} />
                  <button type="button" className="btn" onClick={todo}>Mover todo</button>
                  {total > 0 && <button type="button" className="btn ghost" onClick={() => setCant({})}>Limpiar</button>}
                </span>
              </div>
              <ul className="contados">
                {contenido.map((x) => {
                  const v = cant[x.variant_id] ?? '', n = Number(v) || 0;
                  return (
                    <li key={x.variant_id}>
                      <span className="contado-nombre">{x.nombre}<small className="mono muted">{x.sku ?? ''} · hay {num(x.cantidad)}</small></span>
                      <span className="paso">
                        <button type="button" className="icono" aria-label={`Quitar una pieza de ${x.nombre}`} onClick={() => poner(x.variant_id, String(Math.max(0, n - 1)))}>−</button>
                        <input inputMode="decimal" value={v} placeholder="0" onChange={(e) => poner(x.variant_id, e.target.value.replace(',', '.'))} aria-label={`Piezas de ${x.nombre}`} aria-invalid={n > x.cantidad} />
                        <button type="button" className="icono" aria-label={`Sumar una pieza de ${x.nombre}`} onClick={() => poner(x.variant_id, String(Math.min(x.cantidad, n + 1)))}>+</button>
                      </span>
                    </li>
                  );
                })}
              </ul>
              <div className="form-grid">
                <label className="field">
                  <span>3 · A qué ubicación van</span>
                  <div className="con-camara">
                    <input list="reacomodo-ubis" value={destino} onChange={(e) => { setDestino(e.target.value); setError(''); }} placeholder="Escanea o escribe" autoComplete="off" aria-label="Ubicación de destino" />
                    <BotonCamara onCodigo={(c) => { setDestino(c.toUpperCase()); setError(''); }} titulo="Escanear ubicación de destino" />
                  </div>
                </label>
                <label className="field">
                  <span>Nota (opcional)</span>
                  <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} placeholder="Por qué se mueve" />
                </label>
              </div>
              {total > 0 && problema && <p className="muted note" role="status">{problema}</p>}
              <div className="form-row">
                <button className="btn primary grande" disabled={ocupado || !!problema} onClick={mover}>
                  {ocupado ? 'Moviendo…' : uDestino && total ? `Mover ${num(total)} ${total === 1 ? 'pieza' : 'piezas'} a ${uDestino.codigo}` : 'Mover'}
                </button>
              </div>
            </>
          )}
          {error && <p className="err" role="alert">{error}</p>}
          {ok && <p className="ok" role="status">{ok}</p>}
          <p className="muted note">El reacomodo solo cambia dónde está cada pieza en el WMS. La existencia de la sucursal en Atlas ONE no cambia.</p>
        </div>
      </Card>

      <Card title="Últimos reacomodos">
        {historial && !historial.length && <p className="empty">Todavía no hay reacomodos en {sucursal.nombre}.</p>}
        {historial && historial.length > 0 && (
          <div className="scroll">
            <table>
              <thead><tr><th>Folio</th><th>De</th><th>A</th><th>Qué</th><th className="r">Piezas</th><th>Quién</th></tr></thead>
              <tbody>
                {historial.map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.folio}</td>
                    <td className="mono">{r.origen}</td>
                    <td className="mono">{r.destino}</td>
                    <td>{r.lineas.map((l) => `${l.nombre} × ${num(l.cantidad)}`).join(', ')}{r.nota && <small className="muted"> · {r.nota}</small>}</td>
                    <td className="r mono">{num(r.piezas)}</td>
                    <td className="muted">{[r.usuario, fecha(r.created_at)].filter(Boolean).join(' · ')}</td>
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
