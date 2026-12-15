import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BotonCamara } from './camara';
import { api, type Existencia, type ProductoInventario, type LineaRecepcion, type Recepcion as Rec, type Sucursal, type Ubicacion, type Variante } from '../api/wms';
import { Card, Pill } from '../components/ui';

const nuevaClave = () => crypto.randomUUID();
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });

function useCarga<T>(fn: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const recargar = useCallback(() => {
    setError('');
    fn().then(setData, (e: Error) => setError(e.message));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(recargar, [recargar]);
  return { data, error, recargar };
}

function Aviso({ texto, tono = 'err' }: { texto: string; tono?: 'err' | 'ok' }) {
  return texto ? <p className={tono} role={tono === 'err' ? 'alert' : 'status'}>{texto}</p> : null;
}

/* ───────────────────────────── Recepción ───────────────────────────── */

export function Recepcion({ sucursal }: { sucursal: Sucursal }) {
  const ubic = useCarga(() => api.ubicaciones(sucursal.id, true), [sucursal.id]);
  const hist = useCarga(() => api.recepciones(sucursal.id), [sucursal.id]);
  const [proveedor, setProveedor] = useState('');
  const [referencia, setReferencia] = useState('');
  const [notas, setNotas] = useState('');
  const [lineas, setLineas] = useState<LineaRecepcion[]>([]);
  const [clave, setClave] = useState(nuevaClave);
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [resultado, setResultado] = useState<Rec | null>(null);

  const porId = useMemo(() => new Map((ubic.data ?? []).map((u) => [u.id, u])), [ubic.data]);
  const piezas = lineas.reduce((s, l) => s + l.cantidad, 0);

  const registrar = async () => {
    setEnviando(true);
    setError('');
    try {
      const r = await api.recibir(clave, {
        branch_id: sucursal.id,
        proveedor: proveedor || undefined,
        referencia: referencia || undefined,
        notas: notas || undefined,
        lineas,
      });
      setResultado(r);
      if (r.estado === 'APLICADA' || r.estado === 'ERROR') {
        // Quedó guardada (aplicada o por reintentar): el formulario se limpia.
        setLineas([]);
        setProveedor('');
        setReferencia('');
        setNotas('');
        setClave(nuevaClave());
      }
      hist.recargar();
      ubic.recargar();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  if (ubic.data && ubic.data.length === 0)
    return (
      <Card title="Primero da de alta ubicaciones">
        <p className="muted">
          Cada pieza que recibes queda en una ubicación. En <a href="#/ubicaciones">Ubicaciones</a> puedes crear un bloque de racks completo de una vez.
        </p>
      </Card>
    );

  return (
    <>
      <Card title="Nueva recepción" right={<span className="muted">{sucursal.nombre}</span>}>
        <div className="form-grid">
          <label className="field">
            <span>Proveedor</span>
            <input value={proveedor} onChange={(e) => setProveedor(e.target.value)} maxLength={200} />
          </label>
          <label className="field">
            <span>Factura o remisión</span>
            <input value={referencia} onChange={(e) => setReferencia(e.target.value)} maxLength={80} />
          </label>
          <label className="field wide">
            <span>Notas</span>
            <input value={notas} onChange={(e) => setNotas(e.target.value)} maxLength={300} />
          </label>
        </div>

        {/* key: al registrar se limpia también el renglón a medio capturar y su error. */}
        <AgregarLinea key={clave} branchId={sucursal.id} ubicaciones={ubic.data ?? []} onAgregar={(l) => setLineas((xs) => [...xs, l])} />

        {lineas.length > 0 && (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Producto</th>
                  <th>SKU</th>
                  <th>Ubicación</th>
                  <th className="r">Cantidad</th>
                  <th className="r">Costo</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {lineas.map((l, i) => (
                  <tr key={i}>
                    <td>{l.nombre}</td>
                    <td className="mono">{l.sku ?? '—'}</td>
                    <td className="mono">{porId.get(l.ubicacion_id)?.codigo}</td>
                    <td className="r mono">{num(l.cantidad)}</td>
                    <td className="r mono">{l.costo_unitario != null ? `$${num(l.costo_unitario)}` : '—'}</td>
                    <td className="r">
                      <button className="btn ghost" onClick={() => setLineas((xs) => xs.filter((_, j) => j !== i))} aria-label={`Quitar ${l.nombre}`}>
                        Quitar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="form-row">
          <button className="btn primary" disabled={!lineas.length || enviando} onClick={registrar}>
            {enviando ? 'Registrando en Atlas ONE…' : `Registrar recepción${lineas.length ? ` · ${num(piezas)} piezas` : ''}`}
          </button>
          <Aviso texto={error} />
        </div>
        {resultado && <Resultado r={resultado} onReintentar={(r) => { setResultado(r); hist.recargar(); }} />}
      </Card>

      <Historial recs={hist.data} error={hist.error} onCambio={hist.recargar} />
    </>
  );
}

function Resultado({ r, onReintentar }: { r: Rec; onReintentar: (r: Rec) => void }) {
  if (r.estado === 'APLICADA')
    return <Aviso tono="ok" texto={`${r.folio} registrada: ${num(r.piezas)} piezas. En Atlas ONE quedó como ${r.atlas_folio}.`} />;
  return (
    <div className="form-row">
      <Aviso texto={`${r.folio} quedó guardada pero no se aplicó en Atlas ONE: ${r.error ?? r.estado}`} />
      <Reintentar r={r} onListo={onReintentar} />
    </div>
  );
}

function Reintentar({ r, onListo }: { r: Rec; onListo: (r: Rec) => void }) {
  const [ocupado, setOcupado] = useState(false);
  return (
    <button
      className="btn"
      disabled={ocupado}
      onClick={async () => {
        setOcupado(true);
        try {
          onListo(await api.reintentar(r.id));
        } catch (e) {
          alert((e as Error).message);
        } finally {
          setOcupado(false);
        }
      }}
    >
      {ocupado ? 'Reintentando…' : 'Reintentar'}
    </button>
  );
}

function AgregarLinea({ branchId, ubicaciones, onAgregar }: { branchId: number; ubicaciones: Ubicacion[]; onAgregar: (l: LineaRecepcion) => void }) {
  const [q, setQ] = useState('');
  const [opciones, setOpciones] = useState<Variante[]>([]);
  const [variante, setVariante] = useState<Variante | null>(null);
  const [cantidad, setCantidad] = useState('');
  const [costo, setCosto] = useState('');
  const [ubicacion, setUbicacion] = useState('');
  const [error, setError] = useState('');
  const cantidadRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (variante || q.trim().length < 2) return setOpciones([]);
    const t = setTimeout(() => api.catalogo(branchId, q.trim()).then(setOpciones, (e: Error) => setError(e.message)), 250);
    return () => clearTimeout(t);
  }, [q, variante, branchId]);

  const elegir = (v: Variante) => {
    setVariante(v);
    setQ(`${v.nombre}${v.sku ? ` · ${v.sku}` : ''}`);
    setOpciones([]);
    setTimeout(() => cantidadRef.current?.focus());
  };

  /** Código leído con la cámara: si es de un solo producto, queda elegido. */
  const porCodigo = (codigo: string) => {
    setVariante(null);
    setQ(codigo);
    setError('');
    api.catalogo(branchId, codigo).then((r) => {
      const exacto = r.filter((v) => v.barcode === codigo || v.sku?.toUpperCase() === codigo.toUpperCase());
      if (exacto.length === 1 || r.length === 1) elegir(exacto[0] ?? r[0]);
      else if (!r.length) setError(`Ningún producto coincide con «${codigo}».`);
    }, (e: Error) => setError(e.message));
  };

  const agregar = (e: FormEvent) => {
    e.preventDefault();
    setError('');
    if (!variante) return setError('Elige un producto del catálogo.');
    const n = Number(cantidad);
    if (!(n > 0) || Math.round(n * 100) !== n * 100) return setError('Cantidad mayor a cero, máximo dos decimales.');
    const u = ubicaciones.find((x) => x.codigo === ubicacion.trim().toUpperCase());
    if (!u) return setError(`No existe la ubicación «${ubicacion}».`);
    onAgregar({
      variant_id: variante.variant_id,
      sku: variante.sku,
      nombre: variante.nombre,
      cantidad: n,
      costo_unitario: costo ? Number(costo) : null,
      ubicacion_id: u.id,
    });
    setVariante(null);
    setQ('');
    setCantidad('');
    setCosto('');
  };

  return (
    <form className="linea" onSubmit={agregar}>
      <div className="buscador field">
        <span>Producto (nombre, SKU o código de barras)</span>
        <div className="con-camara">
        <input
          value={q}
          onChange={(e) => {
            setVariante(null);
            setQ(e.target.value);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !variante && opciones.length > 0) {
              e.preventDefault();
              elegir(opciones[0]);
            }
          }}
          placeholder="Escribe o escanea"
          autoComplete="off"
          aria-label="Producto recibido"
        />
        <BotonCamara onCodigo={porCodigo} titulo="Escanear producto" />
        </div>
        {opciones.length > 0 && (
          <ul className="opciones" role="listbox">
            {opciones.map((v) => (
              <li key={v.variant_id}>
                <button type="button" onClick={() => elegir(v)}>
                  {v.nombre} <span className="mono muted">{v.sku}</span> <span className="muted">· hay {num(v.existencia)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <label className="field corto">
        <span>Cantidad</span>
        <input ref={cantidadRef} inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} />
      </label>
      <label className="field corto">
        <span>Costo unit.</span>
        <input inputMode="decimal" value={costo} onChange={(e) => setCosto(e.target.value)} placeholder="opcional" />
      </label>
      <label className="field">
        <span>Ubicación</span>
        <div className="con-camara">
          <input list="ubicaciones-activas" value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} placeholder="A-01-1-1" autoComplete="off" />
          <BotonCamara onCodigo={(c) => setUbicacion(c.toUpperCase())} titulo="Escanear ubicación" />
        </div>
        <datalist id="ubicaciones-activas">
          {ubicaciones.map((u) => (
            <option key={u.id} value={u.codigo} />
          ))}
        </datalist>
      </label>
      <button className="btn">Agregar</button>
      <Aviso texto={error} />
    </form>
  );
}

function Historial({ recs, error, onCambio }: { recs: Rec[] | null; error: string; onCambio: () => void }) {
  const [abierta, setAbierta] = useState<Rec | null>(null);
  return (
    <Card title="Recepciones recientes">
      <Aviso texto={error} />
      {recs && recs.length === 0 && <p className="empty">Todavía no hay recepciones en esta sucursal.</p>}
      {recs && recs.length > 0 && (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Folio</th>
                <th>Fecha</th>
                <th>Proveedor</th>
                <th className="r">Piezas</th>
                <th>Estado</th>
                <th>Atlas ONE</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {recs.map((r) => (
                <tr key={r.id}>
                  <td className="mono">{r.folio}</td>
                  <td>{fecha(r.created_at)}</td>
                  <td>{r.proveedor ?? '—'}{r.referencia && <span className="muted"> · {r.referencia}</span>}</td>
                  <td className="r mono">{num(r.piezas)}</td>
                  <td title={r.error ?? undefined}><Pill value={r.estado} /></td>
                  <td className="mono">{r.atlas_folio ?? '—'}</td>
                  <td className="r actions">
                    <button className="btn ghost" onClick={async () => setAbierta(await api.recepcion(r.id))}>Ver</button>
                    {r.estado === 'ERROR' && <Reintentar r={r} onListo={onCambio} />}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {abierta && (
        <div className="detalle">
          <div className="card-head">
            <h2>{abierta.folio}</h2>
            <button className="btn ghost" onClick={() => setAbierta(null)}>Cerrar</button>
          </div>
          {abierta.error && <Aviso texto={abierta.error} />}
          <table>
            <thead>
              <tr><th>Producto</th><th>SKU</th><th>Ubicación</th><th className="r">Cantidad</th></tr>
            </thead>
            <tbody>
              {abierta.lineas?.map((l, i) => (
                <tr key={i}><td>{l.nombre}</td><td className="mono">{l.sku ?? '—'}</td><td className="mono">{l.ubicacion}</td><td className="r mono">{num(l.cantidad)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}

/* ───────────────────────────── Ubicaciones ───────────────────────────── */

export function Ubicaciones({ sucursal }: { sucursal: Sucursal }) {
  const lista = useCarga(() => api.ubicaciones(sucursal.id), [sucursal.id]);
  const [filtro, setFiltro] = useState('');
  const [aviso, setAviso] = useState('');
  const [error, setError] = useState('');
  const [lote, setLote] = useState({ zona: 'P01', rack_desde: '1', rack_hasta: '1', niveles: '4', posiciones: '3' });
  const [formato, setFormato] = useState<'corto' | 'estante'>('estante');
  const dd = (n: string) => String(Number(n) || 1).padStart(2, '0');
  const ejemplo = formato === 'estante' ? `${lote.zona.toUpperCase() || 'P01'}-E${dd(lote.rack_desde)}-N01-P01` : `${lote.zona.toUpperCase() || 'A'}-${dd(lote.rack_desde)}-1-1`;
  const [una, setUna] = useState({ codigo: '', zona: 'R', tipo: 'RECEPCION' });

  const total = (Number(lote.rack_hasta) - Number(lote.rack_desde) + 1) * Number(lote.niveles) * Number(lote.posiciones);

  const correr = async (fn: () => Promise<string>) => {
    setError('');
    setAviso('');
    try {
      setAviso(await fn());
      lista.recargar();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const crearLote = (e: FormEvent) => {
    e.preventDefault();
    correr(async () => {
      const r = await api.crearLote({
        branch_id: sucursal.id,
        zona: lote.zona,
        rack_desde: Number(lote.rack_desde),
        rack_hasta: Number(lote.rack_hasta),
        niveles: Number(lote.niveles),
        posiciones: Number(lote.posiciones),
        formato,
      });
      return `Se crearon ${r.creadas} ubicaciones${r.existentes ? ` (${r.existentes} ya existían)` : ''}.`;
    });
  };

  const crearUna = (e: FormEvent) => {
    e.preventDefault();
    correr(async () => {
      const u = await api.crearUbicacion({ branch_id: sucursal.id, zona: una.zona, tipo: una.tipo, codigo: una.codigo });
      setUna({ ...una, codigo: '' });
      return `Se creó ${u.codigo}.`;
    });
  };

  const PROCESO = [['RECIBO', 'RECEPCION'], ['APARTADOS', 'PISO'], ['SALIDAS', 'PISO'], ['REVISION', 'PISO']] as const;
  const faltanProceso = PROCESO.filter(([c]) => !(lista.data ?? []).some((u) => u.codigo === c));
  const crearProceso = () =>
    correr(async () => {
      for (const [codigo, tipo] of faltanProceso) await api.crearUbicacion({ branch_id: sucursal.id, zona: 'PROCESO', tipo, codigo });
      return `Se crearon ${faltanProceso.map(([c]) => c).join(', ')}.`;
    });

  const visibles = (lista.data ?? []).filter((u) => u.codigo.includes(filtro.trim().toUpperCase()));
  const campo = (k: keyof typeof lote, label: string, corto = true) => (
    <label className={`field ${corto ? 'corto' : ''}`}>
      <span>{label}</span>
      <input value={lote[k]} onChange={(e) => setLote({ ...lote, [k]: e.target.value })} inputMode={k === 'zona' ? 'text' : 'numeric'} />
    </label>
  );

  return (
    <>
      <Card title="Estantes y racks">
        <p className="muted note">
          Crea todas las posiciones de uno o varios estantes de una vez. Los niveles se numeran desde abajo y las posiciones de izquierda a derecha, mirando el frente. La primera quedará como <span className="mono">{ejemplo}</span>.
        </p>
        <form className="linea" onSubmit={crearLote}>
          <label className="field">
            <span>Código</span>
            <select value={formato} onChange={(e) => setFormato(e.target.value as 'corto' | 'estante')}>
              <option value="estante">Estante: P01-E04-N02-P03</option>
              <option value="corto">Corto: A-01-2-3</option>
            </select>
          </label>
          {campo('zona', formato === 'estante' ? 'Planta' : 'Zona')}
          {campo('rack_desde', formato === 'estante' ? 'Estante desde' : 'Rack desde')}
          {campo('rack_hasta', formato === 'estante' ? 'Estante hasta' : 'Rack hasta')}
          {campo('niveles', 'Niveles')}
          {campo('posiciones', 'Posiciones por nivel')}
          <button className="btn primary" disabled={!(total > 0)}>Crear {total > 0 ? total : ''} ubicaciones</button>
        </form>
        <form className="linea" onSubmit={crearUna}>
          <label className="field">
            <span>Ubicación suelta (andén, piso, cuarentena)</span>
            <input value={una.codigo} onChange={(e) => setUna({ ...una, codigo: e.target.value })} placeholder="MUELLE-1" required />
          </label>
          <label className="field corto">
            <span>Zona</span>
            <input value={una.zona} onChange={(e) => setUna({ ...una, zona: e.target.value })} required />
          </label>
          <label className="field">
            <span>Tipo</span>
            <select value={una.tipo} onChange={(e) => setUna({ ...una, tipo: e.target.value })}>
              <option value="RECEPCION">Recepción</option>
              <option value="PISO">Piso</option>
              <option value="RACK">Rack</option>
            </select>
          </label>
          <button className="btn">Crear</button>
        </form>
        {lista.data && faltanProceso.length > 0 && (
          <div className="linea">
            <button type="button" className="btn" onClick={crearProceso}>Crear zonas de proceso</button>
            <span className="muted note">{faltanProceso.map(([c]) => c).join(', ')}: lo que está en recibo, apartado, por salir o en revisión, sin ocupar un estante.</span>
          </div>
        )}
        <Aviso texto={error} />
        <Aviso tono="ok" texto={aviso} />
      </Card>

      <Card
        title={`Ubicaciones${lista.data ? ` · ${lista.data.length}` : ''}`}
        right={
          <label className="field">
            <span className="sr">Buscar ubicación</span>
            <input value={filtro} onChange={(e) => setFiltro(e.target.value)} placeholder="Buscar código" />
          </label>
        }
      >
        <Aviso texto={lista.error} />
        {lista.data && visibles.length === 0 && <p className="empty">Sin ubicaciones.</p>}
        {visibles.length > 0 && (
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Código</th><th>Zona</th><th>Tipo</th><th className="r">Piezas</th><th>Estado</th><th /></tr>
              </thead>
              <tbody>
                {visibles.slice(0, 300).map((u) => (
                  <tr key={u.id}>
                    <td className="mono">{u.codigo}</td>
                    <td>{u.zona}</td>
                    <td>{u.tipo === 'RECEPCION' ? 'Recepción' : u.tipo === 'PISO' ? 'Piso' : 'Rack'}</td>
                    <td className="r mono">{num(u.piezas)}</td>
                    <td><Pill value={u.activa ? 'activa' : 'inactiva'} /></td>
                    <td className="r">
                      <button className="btn ghost" onClick={() => correr(async () => {
                        const r = await api.activarUbicacion(u.id, !u.activa);
                        return `${r.codigo} ${r.activa ? 'activada' : 'desactivada'}.`;
                      })}>
                        {u.activa ? 'Desactivar' : 'Activar'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {visibles.length > 300 && <p className="muted note">Mostrando 300 de {visibles.length}; usa el buscador.</p>}
          </div>
        )}
      </Card>
    </>
  );
}

/* ───────────────────────────── Existencias ───────────────────────────── */

const POR_PAGINA = 50;

export function Existencias({ sucursal }: { sucursal: Sucursal }) {
  const [q, setQ] = useState('');
  const [buscar, setBuscar] = useState('');
  const [pagina, setPagina] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => { setBuscar(q); setPagina(0); }, 250);
    return () => clearTimeout(t);
  }, [q]);
  const res = useCarga(
    () => api.existencias({ branch_id: sucursal.id, q: buscar, limit: POR_PAGINA, offset: pagina * POR_PAGINA }),
    [sucursal.id, buscar, pagina],
  );
  const total = res.data?.total ?? 0;

  return (
    <Card
      right={
        <label className="field">
          <span className="sr">Buscar</span>
          <div className="con-camara">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ubicación, SKU o producto" />
            <BotonCamara onCodigo={setQ} titulo="Buscar por código" />
          </div>
        </label>
      }
    >
      <p className="muted note">
        Dónde está cada pieza según el WMS. La existencia total de la sucursal la lleva Atlas ONE.
      </p>
      <Aviso texto={res.error} />
      {res.data && total === 0 && <p className="empty">Sin existencias registradas. Empieza en Recepción.</p>}
      {res.data && total > 0 && (
        <>
          <div className="scroll">
            <table>
              <thead>
                <tr><th>Ubicación</th><th>Producto</th><th>SKU</th><th className="r">Cantidad</th><th>Último movimiento</th></tr>
              </thead>
              <tbody>
                {res.data.items.map((e: Existencia) => (
                  <tr key={`${e.ubicacion_id}-${e.variant_id}`}>
                    <td className="mono">{e.ubicacion}</td>
                    <td>{e.nombre}</td>
                    <td className="mono">{e.sku ?? '—'}</td>
                    <td className="r mono strong">{num(e.cantidad)}</td>
                    <td className="muted">{fecha(e.updated_at)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span className="muted">{pagina * POR_PAGINA + 1}–{Math.min((pagina + 1) * POR_PAGINA, total)} de {total}</span>
            <button className="btn" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
            <button className="btn" disabled={(pagina + 1) * POR_PAGINA >= total} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
          </div>
        </>
      )}
    </Card>
  );
}

/* ───────────────────────────── Inventario ───────────────────────────── */

/** Todos los productos de la sucursal con su existencia en Atlas ONE y dónde están según el WMS. */
export function Inventario({ sucursal }: { sucursal: Sucursal }) {
  const [q, setQ] = useState('');
  const [buscar, setBuscar] = useState('');
  const [todas, setTodas] = useState(false);
  const [pagina, setPagina] = useState(0);
  useEffect(() => {
    const t = setTimeout(() => { setBuscar(q); setPagina(0); }, 300);
    return () => clearTimeout(t);
  }, [q]);
  const res = useCarga(
    () => api.inventario({ branch_id: sucursal.id, q: buscar, todas: todas ? 1 : undefined, limit: POR_PAGINA, offset: pagina * POR_PAGINA }),
    [sucursal.id, buscar, todas, pagina],
  );
  const total = res.data?.total ?? 0;

  return (
    <Card
      title={res.data ? `${num(total)} ${total === 1 ? 'producto' : 'productos'}` : 'Productos'}
      right={
        <>
          <label className="check">
            <input type="checkbox" checked={todas} onChange={(e) => { setTodas(e.target.checked); setPagina(0); }} />
            Incluir sin existencia
          </label>
          <label className="field">
            <span className="sr">Buscar</span>
            <div className="con-camara">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Producto, SKU o código de barras" />
              <BotonCamara onCodigo={setQ} titulo="Buscar por código" />
            </div>
          </label>
        </>
      }
    >
      <p className="muted note">
        La existencia es la de Atlas ONE en {sucursal.nombre}. «Apartado» son piezas de salidas por autorizar. La ubicación es donde el WMS las tiene acomodadas.
      </p>
      <Aviso texto={res.error} />
      {res.data && total === 0 && <p className="empty">{buscar ? 'Ningún producto coincide con la búsqueda.' : 'Esta sucursal no tiene productos con existencia.'}</p>}
      {res.data && total > 0 && (
        <>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Producto</th><th>Talla</th><th>Color</th><th>SKU</th><th>Código de barras</th>
                  <th className="r">Existencia</th><th className="r">Apartado</th><th className="r">Disponible</th><th>Ubicación</th>
                </tr>
              </thead>
              <tbody>
                {res.data.items.map((p: ProductoInventario) => (
                  <tr key={p.variant_id}>
                    <td>{p.nombre}</td>
                    <td>{p.talla ?? '—'}</td>
                    <td>{p.color ?? '—'}</td>
                    <td className="mono">{p.sku ?? '—'}</td>
                    <td className="mono muted">{p.barcode ?? '—'}</td>
                    <td className="r mono strong">{num(p.existencia)}</td>
                    <td className="r mono muted">{p.apartado ? num(p.apartado) : '—'}</td>
                    <td className="r mono">{num(p.disponible)}</td>
                    <td className="mono">
                      {p.ubicaciones.length ? p.ubicaciones.map((u) => `${u.ubicacion} (${num(u.cantidad)})`).join(', ') : <span className="muted">Sin ubicar</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span className="muted">{num(pagina * POR_PAGINA + 1)}–{num(Math.min((pagina + 1) * POR_PAGINA, total))} de {num(total)}</span>
            <button className="btn" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
            <button className="btn" disabled={(pagina + 1) * POR_PAGINA >= total} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
          </div>
        </>
      )}
    </Card>
  );
}
