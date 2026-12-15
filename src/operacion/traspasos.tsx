import { buscarUbicacion } from './ubicacion';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { BotonCamara } from './camara';
import { api, type Sucursal, type Traspaso, type Ubicacion, type Variante } from '../api/wms';
import { Card, Pill } from '../components/ui';
import { useSesion } from './sesion';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fecha = (iso: string | null) => (iso ? new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' }) : '—');
const OFICINA = ['GERENTE', 'ADMINISTRADOR', 'DUEÑO'];
const RESOLUCION: Record<string, string> = {
  MERMA: 'Merma (se perdió o dañó)', REGRESO: 'Regresa al origen', ERROR_CONTEO: 'Error de conteo (sí llegó)', RECHAZO: 'No se reconoce (no entra)',
};

/** Traspasos entre sucursales: enviar, recibir y aclarar diferencias, con las reglas de Atlas ONE. */
export function Traspasos({ sucursal }: { sucursal: Sucursal }) {
  const { sesion } = useSesion();
  const oficina = OFICINA.includes(sesion?.usuario.role ?? '');
  const [datos, setDatos] = useState<{ items: Traspaso[]; destinos: { id: number; nombre: string }[] } | null>(null);
  const [error, setError] = useState('');
  const [abierto, setAbierto] = useState<number | null>(null);
  const cargar = useCallback(() => {
    api.traspasos(sucursal.id).then(setDatos, (e: Error) => setError(e.message));
  }, [sucursal.id]);
  useEffect(cargar, [cargar]);

  const porRecibir = datos?.items.filter((t) => t.sentido === 'LLEGA' && t.estado === 'EN_TRANSITO') ?? [];
  const conDiferencia = datos?.items.filter((t) => t.estado === 'CON_DIFERENCIA') ?? [];

  return (
    <>
      {error && <Card><p className="err" role="alert">{error}</p></Card>}
      {(porRecibir.length > 0 || conDiferencia.length > 0) && (
        <Card title="Pendientes">
          {porRecibir.map((t) => (
            <div className="doc" key={t.id}>
              <div className="doc-cabeza">
                <b className="mono">{t.folio}</b> <Pill value={t.estado} />
                <span>Viene de <b>{t.origen}</b> · {num(t.piezas)} piezas{t.enviado_at ? ` · enviado ${fecha(t.enviado_at)}` : ''}</span>
                <button className="btn primary" onClick={() => setAbierto(abierto === t.id ? null : t.id)}>{abierto === t.id ? 'Cerrar' : 'Recibir'}</button>
              </div>
              {abierto === t.id && <Recibir id={t.id} onListo={() => { setAbierto(null); cargar(); }} />}
            </div>
          ))}
          {conDiferencia.map((t) => (
            <div className="doc" key={t.id}>
              <div className="doc-cabeza">
                <b className="mono">{t.folio}</b> <Pill value={t.estado} />
                <span>{t.origen} → {t.destino} · recibió {t.recibido_por ?? '—'}</span>
                {oficina
                  ? <button className="btn primary" onClick={() => setAbierto(abierto === t.id ? null : t.id)}>{abierto === t.id ? 'Cerrar' : 'Aclarar'}</button>
                  : <span className="muted">Lo aclara gerencia, administración o el dueño.</span>}
              </div>
              {abierto === t.id && oficina && <Aclarar id={t.id} onListo={() => { setAbierto(null); cargar(); }} />}
            </div>
          ))}
        </Card>
      )}
      <Enviar sucursal={sucursal} destinos={datos?.destinos ?? []} onEnviado={cargar} />
      <Card title="Traspasos recientes">
        {datos && !datos.items.length && <p className="empty">Todavía no hay traspasos de esta sucursal.</p>}
        {datos && datos.items.length > 0 && (
          <div className="scroll">
            <table>
              <thead><tr><th>Folio</th><th>Movimiento</th><th>Estado</th><th className="r">Piezas</th><th>Enviado</th><th>Recibió</th></tr></thead>
              <tbody>
                {datos.items.map((t) => (
                  <tr key={t.id}>
                    <td className="mono">{t.folio}</td>
                    <td>{t.sentido === 'SALE' ? `Sale a ${t.destino}` : `Llega de ${t.origen}`}</td>
                    <td><Pill value={t.estado} /></td>
                    <td className="r mono">{num(t.piezas)}</td>
                    <td className="muted">{[t.enviado_at && fecha(t.enviado_at), t.creado_por].filter(Boolean).join(' · ') || '—'}</td>
                    <td className="muted">{t.recibido_por ? `${t.recibido_por} · ${fecha(t.recibido_at)}` : '—'}</td>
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

/** `ubis`: ubicaciones del WMS que tienen el producto (null mientras se consultan); `ubi`: de cuál se toma ('' = sin ubicación). */
interface Renglon { v: Variante; cantidad: string; ubis: { id: number; codigo: string; cantidad: number }[] | null; ubi: string }

function Enviar({ sucursal, destinos, onEnviado }: { sucursal: Sucursal; destinos: { id: number; nombre: string }[]; onEnviado: () => void }) {
  const [destino, setDestino] = useState('');
  const [notas, setNotas] = useState('');
  const [renglones, setRenglones] = useState<Renglon[]>([]);
  const [q, setQ] = useState('');
  const [op, setOp] = useState<Variante[]>([]);
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [error, setError] = useState('');
  const [ok, setOk] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const texto = q.trim();
    if (texto.length < 2) return setOp([]);
    let vivo = true;
    const t = setTimeout(() => {
      api.catalogo(sucursal.id, texto).then((r) => {
        if (!vivo) return;
        const exacto = r.filter((v) => v.barcode === texto);
        if (exacto.length === 1) return agregar(exacto[0]);
        setOp(r);
      }, () => {});
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, sucursal.id]);

  /** Con la cámara abierta se leen varios seguidos: cada código se resuelve por su cuenta. */
  const porCodigo = (codigo: string) => {
    api.catalogo(sucursal.id, codigo).then((r) => {
      const exacto = r.filter((v) => v.barcode === codigo || v.sku?.toUpperCase() === codigo.toUpperCase());
      if (exacto.length === 1 || r.length === 1) agregar(exacto[0] ?? r[0]);
      else setQ(codigo);
    }, () => setQ(codigo));
  };
  const agregar = (v: Variante) => {
    setRenglones((rs) => (rs.some((r) => r.v.variant_id === v.variant_id)
      ? rs.map((r) => (r.v.variant_id === v.variant_id ? { ...r, cantidad: String((Number(r.cantidad) || 0) + 1) } : r))
      : [...rs, { v, cantidad: '1', ubis: null, ubi: '' }]));
    // Dónde está ese producto en el WMS, para tomarlo de ahí; por omisión, de donde más hay.
    api.existencias({ branch_id: sucursal.id, q: v.sku ?? v.nombre, limit: 200 }).then((r) => {
      const ubis = r.items.filter((x) => x.variant_id === v.variant_id && x.cantidad > 0).map((x) => ({ id: x.ubicacion_id, codigo: x.ubicacion, cantidad: x.cantidad })).sort((a, b) => b.cantidad - a.cantidad);
      setRenglones((rs) => rs.map((x) => (x.v.variant_id === v.variant_id && x.ubis === null ? { ...x, ubis, ubi: ubis[0] ? String(ubis[0].id) : '' } : x)));
    }, () => setRenglones((rs) => rs.map((x) => (x.v.variant_id === v.variant_id && x.ubis === null ? { ...x, ubis: [] } : x))));
    setQ('');
    setOp([]);
    setOk('');
  };
  const total = renglones.reduce((s, r) => s + (Number(r.cantidad) || 0), 0);
  const pasados = renglones.filter((r) => Number(r.cantidad) > r.v.existencia);
  const deDonde = (r: Renglon) => r.ubis?.find((u) => String(u.id) === r.ubi);
  const cortos = renglones.filter((r) => { const u = deDonde(r); return u && Number(r.cantidad) > u.cantidad; });
  const sinUbicar = renglones.some((r) => !r.ubi);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    if (!destino) return setError('Elige a qué sucursal va.');
    if (!renglones.length) return setError('Agrega al menos un producto.');
    if (renglones.some((r) => !(Number(r.cantidad) > 0))) return setError('Escribe cuántas piezas van de cada producto.');
    if (cortos.length) return setError('Corrige las ubicaciones que no alcanzan.');
    const nombre = destinos.find((d) => String(d.id) === destino)?.nombre;
    if (!window.confirm(`Se enviarán ${num(total)} piezas a ${nombre}. Salen de la existencia de ${sucursal.nombre} en este momento. ¿Enviar?`)) return;
    setOcupado(true);
    setError('');
    try {
      const t = await api.enviarTraspaso(
        { branch_id: sucursal.id, destino_branch_id: Number(destino), notas: notas.trim() || undefined, lineas: renglones.map((r) => ({ variant_id: r.v.variant_id, cantidad: Number(r.cantidad), ubicacion_id: r.ubi ? Number(r.ubi) : null })) },
        clave,
      );
      setOk(`Traspaso ${t.folio} enviado a ${t.destino}: ${num(t.piezas)} piezas en tránsito.${sinUbicar ? ' Lo que salió sin ubicación se da de baja en Conciliación.' : ''}`);
      if (t.aviso) setError(t.aviso);
      setRenglones([]);
      setNotas('');
      setClave(crypto.randomUUID());
      onEnviado();
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  return (
    <Card title="Enviar a otra sucursal">
      <form onSubmit={enviar} className="pila">
        <div className="form-grid">
          <label className="field">
            <span>Destino</span>
            <select value={destino} onChange={(e) => setDestino(e.target.value)}>
              <option value="">Elige la sucursal…</option>
              {destinos.map((d) => <option key={d.id} value={d.id}>{d.nombre}</option>)}
            </select>
          </label>
          <label className="field">
            <span>Notas (opcional)</span>
            <input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={300} placeholder="Quién lo lleva, guía…" />
          </label>
        </div>
        <div className="linea">
          <label className="field buscador">
            <span>Producto (nombre, SKU o código de barras)</span>
            <div className="con-camara">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Escribe o escanea; cada escaneo suma una pieza" autoComplete="off" aria-label="Producto a enviar" />
              <BotonCamara onCodigo={porCodigo} continuo titulo="Escanear productos a enviar" />
            </div>
            {op.length > 0 && (
              <ul className="opciones">
                {op.map((v) => (
                  <li key={v.variant_id}><button type="button" onClick={() => agregar(v)}>{v.nombre} <span className="mono muted">{v.sku ?? ''} · hay {num(v.existencia)}</span></button></li>
                ))}
              </ul>
            )}
          </label>
        </div>
        {renglones.length > 0 && (
          <ul className="contados">
            {renglones.map((r, i) => {
              const poner = (cantidad: string) => setRenglones((rs) => rs.map((x, k) => (k === i ? { ...x, cantidad } : x)));
              return (
                <li key={r.v.variant_id}>
                  <span className="contado-nombre">{r.v.nombre}<small className="mono muted">{r.v.sku ?? ''} · hay {num(r.v.existencia)} en Atlas ONE</small></span>
                  {r.ubis && r.ubis.length > 0 ? (
                    <select className="selector toma" value={r.ubi} aria-label={`De qué ubicación sale ${r.v.nombre}`} aria-invalid={cortos.includes(r)} onChange={(e) => setRenglones((rs) => rs.map((x, k) => (k === i ? { ...x, ubi: e.target.value } : x)))}>
                      {r.ubis.map((u) => <option key={u.id} value={u.id}>De {u.codigo} · hay {num(u.cantidad)}</option>)}
                      <option value="">Sin ubicación</option>
                    </select>
                  ) : <small className="muted toma">{r.ubis ? 'Sin ubicación en el WMS' : 'Buscando ubicación…'}</small>}
                  <span className="paso">
                    <input inputMode="decimal" value={r.cantidad} onChange={(e) => poner(e.target.value.replace(',', '.'))} aria-label={`Piezas de ${r.v.nombre}`} />
                    <button type="button" className="btn ghost" onClick={() => setRenglones((rs) => rs.filter((_, k) => k !== i))}>Quitar</button>
                  </span>
                </li>
              );
            })}
          </ul>
        )}
        {pasados.length > 0 && <p className="err" role="alert">Pides más de lo que hay de: {pasados.map((r) => r.v.nombre).join(', ')}.</p>}
        {cortos.map((r) => <p key={r.v.variant_id} className="err" role="alert">{deDonde(r)!.codigo} solo tiene {num(deDonde(r)!.cantidad)} de {r.v.nombre}: baja la cantidad, elige otra ubicación o «Sin ubicación».</p>)}
        {error && <p className="err" role="alert">{error}</p>}
        {ok && <p className="ok" role="status">{ok}</p>}
        <div className="form-row">
          <button className="btn primary" disabled={ocupado || !renglones.length || cortos.length > 0}>{ocupado ? 'Enviando…' : `Enviar traspaso${total ? ` · ${num(total)} piezas` : ''}`}</button>
          <span className="muted">Al enviar, las piezas salen de {sucursal.nombre} y quedan en tránsito hasta que el destino las reciba.</span>
        </div>
      </form>
    </Card>
  );
}

function useTraspaso(id: number) {
  const [t, setT] = useState<Traspaso | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    api.traspaso(id).then(setT, (e: Error) => setError(e.message));
  }, [id]);
  return { t, error, setError };
}

function Recibir({ id, onListo }: { id: number; onListo: () => void }) {
  const { t, error, setError } = useTraspaso(id);
  const [contado, setContado] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState(false);
  // Dónde se acomoda lo recibido: una ubicación para todo, o una por producto.
  const [ubis, setUbis] = useState<Ubicacion[]>([]);
  const [todas, setTodas] = useState('');
  const [donde, setDonde] = useState<Record<number, string>>({});
  const destino = t?.destino_branch_id;
  useEffect(() => {
    if (destino) api.ubicaciones(destino, true).then(setUbis, () => {});
  }, [destino]);
  if (!t) return error ? <p className="err" role="alert">{error}</p> : <p className="muted">Cargando…</p>;
  const valor = (l: Traspaso['lineas'][number]) => contado[l.id] ?? String(l.cantidad);
  const codigo = (l: Traspaso['lineas'][number]) => (donde[l.id] ?? todas).trim().toUpperCase();
  const ubicacion = (l: Traspaso['lineas'][number]) => buscarUbicacion(ubis, codigo(l));
  const malas = [...new Set(t.lineas.filter((l) => codigo(l) && !ubicacion(l)).map(codigo))];
  const sinUbicar = t.lineas.some((l) => Number(valor(l)) > 0 && !codigo(l));
  const difiere = t.lineas.some((l) => Number(valor(l)) !== l.cantidad);
  const recibir = async () => {
    if (t.lineas.some((l) => valor(l) === '' || !(Number(valor(l)) >= 0))) return setError('Escribe cuántas piezas llegaron de cada producto (0 si no llegó).');
    if (malas.length) return setError(`No existe la ubicación ${malas.join(', ')} en esta sucursal.`);
    if (difiere && !window.confirm('Lo recibido no coincide con lo enviado. El traspaso quedará con diferencia hasta que gerencia lo aclare. ¿Confirmar?')) return;
    setOcupado(true);
    try {
      const r = await api.recibirTraspaso(id, t.lineas.map((l) => ({ linea_id: l.id, cantidad_recibida: Number(valor(l)), ubicacion_id: ubicacion(l)?.id ?? null })));
      if (r.aviso) window.alert(r.aviso);
      onListo();
    } catch (e) {
      setError((e as Error).message);
      setOcupado(false);
    }
  };
  return (
    <div className="pila">
      {t.notas && <p className="muted note">Notas: {t.notas}</p>}
      {ubis.length > 0 && (
        <label className="field">
          <span>Acomodar todo en (opcional)</span>
          <div className="con-camara">
            <input list={`recibo-ubis-${id}`} value={todas} onChange={(e) => { setTodas(e.target.value); setDonde({}); setError(''); }} placeholder="Escanea o escribe la ubicación" autoComplete="off" aria-label="Ubicación para todo lo recibido" />
            <BotonCamara onCodigo={(c) => { setTodas(c.toUpperCase()); setDonde({}); setError(''); }} titulo="Escanear ubicación para acomodar" />
          </div>
          <datalist id={`recibo-ubis-${id}`}>{ubis.map((u) => <option key={u.id} value={u.codigo} />)}</datalist>
        </label>
      )}
      <ul className="contados">
        {t.lineas.map((l) => (
          <li key={l.id}>
            <span className="contado-nombre">{l.nombre}<small className="mono muted">{l.sku ?? ''} · enviaron {num(l.cantidad)}</small></span>
            {ubis.length > 0 && (
              <input className="selector toma" list={`recibo-ubis-${id}`} value={donde[l.id] ?? todas} onChange={(e) => { setDonde({ ...donde, [l.id]: e.target.value }); setError(''); }} placeholder="Ubicación" autoComplete="off" aria-label={`Ubicación de ${l.nombre}`} aria-invalid={!!codigo(l) && !ubicacion(l)} />
            )}
            <span className="paso">
              <input inputMode="decimal" value={valor(l)} onChange={(e) => setContado({ ...contado, [l.id]: e.target.value.replace(',', '.') })} aria-label={`Recibidas de ${l.nombre}`} />
            </span>
          </li>
        ))}
      </ul>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="form-row">
        <button className="btn primary" disabled={ocupado} onClick={recibir}>{difiere ? 'Recibir con diferencia' : 'Recibir completo'}</button>
        <span className="muted">Lo recibido entra a la existencia de esta sucursal.{sinUbicar && <> Lo que no lleve ubicación se acomoda después en <a className="enlace" href="#/conciliacion">Conciliación</a>.</>}</span>
      </div>
    </div>
  );
}

function Aclarar({ id, onListo }: { id: number; onListo: () => void }) {
  const { t, error, setError } = useTraspaso(id);
  const [como, setComo] = useState<Record<number, string>>({});
  const [nota, setNota] = useState('');
  const [ocupado, setOcupado] = useState(false);
  if (!t) return error ? <p className="err" role="alert">{error}</p> : <p className="muted">Cargando…</p>;
  const conDif = t.lineas.filter((l) => (l.cantidad_recibida ?? 0) !== l.cantidad);
  const aclarar = async () => {
    if (conDif.some((l) => !como[l.id])) return setError('Elige cómo se aclara cada renglón.');
    setOcupado(true);
    try {
      await api.resolverTraspaso(id, conDif.map((l) => ({ linea_id: l.id, resolucion: como[l.id] })), nota.trim() || undefined);
      onListo();
    } catch (e) {
      setError((e as Error).message);
      setOcupado(false);
    }
  };
  return (
    <div className="pila">
      <ul className="contados">
        {conDif.map((l) => {
          const falta = l.cantidad - (l.cantidad_recibida ?? 0);
          return (
            <li key={l.id}>
              <span className="contado-nombre">
                {l.nombre}
                <small className="mono muted">enviaron {num(l.cantidad)} · llegaron {num(l.cantidad_recibida ?? 0)} · {falta > 0 ? `faltan ${num(falta)}` : `sobran ${num(-falta)}`}</small>
              </span>
              <select value={como[l.id] ?? ''} onChange={(e) => setComo({ ...como, [l.id]: e.target.value })} aria-label={`Cómo se aclara ${l.nombre}`} className="selector">
                <option value="">Elige…</option>
                {(falta > 0 ? ['REGRESO', 'ERROR_CONTEO', 'MERMA'] : ['ERROR_CONTEO', 'RECHAZO']).map((r) => <option key={r} value={r}>{RESOLUCION[r]}</option>)}
              </select>
            </li>
          );
        })}
      </ul>
      <label className="field">
        <span>Nota (opcional)</span>
        <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={300} />
      </label>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="form-row"><button className="btn primary" disabled={ocupado} onClick={aclarar}>Aclarar diferencia</button></div>
    </div>
  );
}
