import { buscarUbicacion } from './ubicacion';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { BotonCamara } from './camara';
import { api, type DiaBitacora, type DocumentoBitacora, type LineaBitacora, type Persona, type Sucursal, type Ubicacion, type Variante } from '../api/wms';
import { Card, Pill } from '../components/ui';
import { Libreta } from './libreta';
import { useSesion } from './sesion';

/*
 * Bitácora de bodega: la tarjeta de papel F-WMS-01 (una por persona y por día,
 * salidas a la izquierda y entradas a la derecha) capturada en pantalla. Al
 * registrar, cada lado mueve la existencia en Atlas ONE.
 */
const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fechaLarga = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const OFICINA = ['GERENTE', 'ADMINISTRADOR', 'DUEÑO'];
const ROL: Record<string, string> = {
  DUEÑO: 'Dueño', ADMINISTRADOR: 'Administración', GERENTE: 'Gerencia', BODEGUERO: 'Bodega', CAJERO: 'Caja', VENDEDOR: 'Ventas',
  SOPORTE_OPERATIVO: 'Soporte',
};
const OTRA = 'otra';
const TIPOS_SALIDA = [
  ['USO_INTERNO', 'Uso interno'],
  ['MERMA', 'Merma'],
  ['DEVOLUCION_PROVEEDOR', 'Devolución a proveedor'],
] as const;
type Lado = 'entradas' | 'salidas';

const K_MODO = 'wms_bitacora_modo';

/** Dos maneras de llevar la bitácora: la libreta (apuntes gruesos) o la tarjeta con producto exacto. */
export function Bitacora({ sucursal }: { sucursal: Sucursal }) {
  const [modo, setModo] = useState<'libreta' | 'tarjeta'>(() => (localStorage.getItem(K_MODO) === 'tarjeta' ? 'tarjeta' : 'libreta'));
  const elegir = (m: 'libreta' | 'tarjeta') => {
    localStorage.setItem(K_MODO, m);
    setModo(m);
  };
  return (
    <>
      <div className="form-row bit-modo">
        <div className="seg" role="group" aria-label="Manera de registrar">
          <button className={modo === 'libreta' ? 'on' : ''} aria-pressed={modo === 'libreta'} onClick={() => elegir('libreta')}>Libreta</button>
          <button className={modo === 'tarjeta' ? 'on' : ''} aria-pressed={modo === 'tarjeta'} onClick={() => elegir('tarjeta')}>Tarjeta con producto</button>
        </div>
        <span className="muted">{modo === 'libreta' ? 'Qué es, marca y piezas, escrito con libertad. Solo registro.' : 'Producto exacto. Mueve la existencia en Atlas ONE.'}</span>
      </div>
      {modo === 'libreta' ? <Libreta sucursal={sucursal} /> : <Tarjetas sucursal={sucursal} />}
    </>
  );
}

function Tarjetas({ sucursal }: { sucursal: Sucursal }) {
  const { sesion } = useSesion();
  const [fecha, setFecha] = useState<string | undefined>(undefined);
  const [dia, setDia] = useState<Awaited<ReturnType<typeof api.bitacora>> | null>(null);
  const [errorDia, setErrorDia] = useState('');
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([]);

  const cargar = useCallback(() => {
    setErrorDia('');
    api.bitacora(sucursal.id, fecha).then(setDia, (e: Error) => setErrorDia(e.message));
  }, [sucursal.id, fecha]);
  useEffect(cargar, [cargar]);
  useEffect(() => {
    api.ubicaciones(sucursal.id, true).then(setUbicaciones, () => setUbicaciones([]));
  }, [sucursal.id]);

  const puedeAutorizar = OFICINA.includes(sesion?.usuario.role ?? '');

  return (
    <>
      <Captura sucursal={sucursal} ubicaciones={ubicaciones} dia={dia} onRegistrada={cargar} />

      {dia && dia.por_autorizar.length > 0 && (
        <Card title={`Salidas por autorizar · ${dia.por_autorizar.length}`}>
          <p className="muted note">
            Atlas ONE no descuenta una salida hasta que la autoriza gerencia, administración o el dueño. Mientras tanto las piezas quedan apartadas.
            {!puedeAutorizar && ' Tu usuario no puede autorizar: pídeselo a un responsable.'}
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Folio</th>
                  <th>Persona</th>
                  <th>Producto</th>
                  <th className="r">Pares</th>
                  <th>Capturó</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dia.por_autorizar.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.folio}<br /><span className="muted">{d.atlas_folio}</span></td>
                    <td>{d.persona}<br /><span className="muted">{d.fecha}</span></td>
                    <td>
                      {d.lineas.map((l) => <div key={l.id}>{l.nombre} <span className="mono muted">× {num(l.cantidad)}</span></div>)}
                      {d.error && <div className="err">{d.error}</div>}
                    </td>
                    <td className="r mono">{num(d.piezas)}</td>
                    <td>{d.usuario}</td>
                    <td className="r">{puedeAutorizar && <Resolver doc={d} onListo={cargar} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      <Card
        title="Tarjetas del día"
        right={
          <label className="field en-linea">
            <span className="sr">Fecha</span>
            <input type="date" value={fecha ?? dia?.fecha ?? ''} max={dia?.hoy} onChange={(e) => setFecha(e.target.value || undefined)} />
          </label>
        }
      >
        {errorDia && <p className="err" role="alert">{errorDia}</p>}
        {dia && dia.tarjetas.length === 0 && <p className="empty">Sin entradas ni salidas registradas el {fechaLarga(dia.fecha)}.</p>}
        {dia?.tarjetas.map((t) => (
          <article className="tarjeta" key={t.persona}>
            <header className="tarjeta-cabeza">
              <span className="eyebrow">Tarjeta de persona</span>
              <h3>{t.persona}</h3>
              <span className="muted">{fechaLarga(dia.fecha)} · {sucursal.nombre}</span>
            </header>
            <div className="tarjeta-lados">
              <LadoDia titulo="Salidas" docs={t.documentos.filter((d) => d.lado === 'SALIDA')} total={t.total_salidas} onCambio={cargar} />
              <LadoDia titulo="Entradas" docs={t.documentos.filter((d) => d.lado === 'ENTRADA')} total={t.total_entradas} onCambio={cargar} />
            </div>
          </article>
        ))}
      </Card>
    </>
  );
}

/* ───────────────────────────── Captura ───────────────────────────── */

function Captura({
  sucursal, ubicaciones, dia, onRegistrada,
}: { sucursal: Sucursal; ubicaciones: Ubicacion[]; dia: DiaBitacora | null; onRegistrada: () => void }) {
  const hoy = dia?.hoy;
  const personas = dia?.personas ?? [];
  const personal = dia?.personal ?? [];
  /** Id del empleado elegido, OTRA para escribir el nombre, o '' sin elegir. */
  const [elegida, setElegida] = useState('');
  const [persona, setPersona] = useState('');
  // Sin directorio todavía, el nombre se escribe.
  const aMano = personal.length === 0 || elegida === OTRA;
  // Primero la gente de esta sucursal, luego el resto de la organización.
  const [aqui, otras] = useMemo(() => {
    const a: Persona[] = [], o: Persona[] = [];
    for (const p of personal) (p.branch_id === sucursal.id ? a : o).push(p);
    return [a, o];
  }, [personal, sucursal.id]);
  const [lineas, setLineas] = useState<Record<Lado, LineaBitacora[]>>({ entradas: [], salidas: [] });
  const [tipoSalida, setTipoSalida] = useState<string>('USO_INTERNO');
  const [motivo, setMotivo] = useState('');
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [resultado, setResultado] = useState<DocumentoBitacora[] | null>(null);

  const total = (l: Lado) => lineas[l].reduce((s, x) => s + x.cantidad, 0);
  const hay = lineas.entradas.length + lineas.salidas.length > 0;
  const agregar = (l: Lado) => (x: LineaBitacora) => setLineas((p) => ({ ...p, [l]: [...p[l], x] }));
  const quitar = (l: Lado, i: number) => setLineas((p) => ({ ...p, [l]: p[l].filter((_, j) => j !== i) }));

  const registrar = async () => {
    if (aMano ? !persona.trim() : !elegida) return setError(aMano ? 'Escribe el nombre de la persona.' : 'Elige a la persona.');
    setEnviando(true);
    setError('');
    try {
      const docs = await api.registrarTarjeta(clave, {
        branch_id: sucursal.id,
        persona: aMano ? persona.trim() : '',
        persona_id: aMano ? undefined : Number(elegida),
        entradas: lineas.entradas,
        salidas: lineas.salidas,
        tipo_salida: tipoSalida,
        motivo: motivo.trim() || undefined,
      });
      setResultado(docs);
      // Quedó guardada (aplicada, por autorizar o por reintentar): la tarjeta se limpia.
      setLineas({ entradas: [], salidas: [] });
      setPersona('');
      setElegida('');
      setMotivo('');
      setClave(crypto.randomUUID());
      onRegistrada();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card title="Tarjeta de persona" right={<span className="muted">Una por persona y por día</span>}>
      <div className="form-grid">
        <div className="field">
          <label htmlFor="bitacora-persona"><span>Persona</span></label>
          {personal.length > 0 && (
            <select id="bitacora-persona" value={elegida} onChange={(e) => setElegida(e.target.value)}>
              <option value="">Elige a la persona…</option>
              {aqui.length > 0 && (
                <optgroup label={sucursal.nombre}>
                  {aqui.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {ROL[p.rol] ?? p.rol}</option>)}
                </optgroup>
              )}
              {otras.length > 0 && (
                <optgroup label={aqui.length ? 'Resto de la organización' : 'Personal'}>
                  {otras.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {ROL[p.rol] ?? p.rol}</option>)}
                </optgroup>
              )}
              <option value={OTRA}>Otra persona (escribir nombre)…</option>
            </select>
          )}
          {aMano && (
            <>
              <input
                id={personal.length ? undefined : 'bitacora-persona'}
                value={persona} onChange={(e) => setPersona(e.target.value)} maxLength={120} list="bitacora-personas" autoComplete="off"
                placeholder="Nombre de quien entrega o se lleva" aria-label="Nombre de la persona" autoFocus={elegida === OTRA}
              />
              <datalist id="bitacora-personas">{personas.map((p) => <option key={p} value={p} />)}</datalist>
            </>
          )}
          {dia && <NotaPersonal dia={dia} onActualizado={onRegistrada} />}
        </div>
        <div className="field">
          <span>Fecha</span>
          <output className="dato">{hoy ? fechaLarga(hoy) : '—'}</output>
        </div>
        <div className="field">
          <span>Bodega / tienda</span>
          <output className="dato">{sucursal.nombre}</output>
        </div>
      </div>

      <div className="tarjeta-lados">
        {/* Salidas a la izquierda y entradas a la derecha, como se pidió en bodega. */}
        {(['salidas', 'entradas'] as const).map((l) => (
          <section className={`lado lado-${l}`} key={l}>
            <h3>{l === 'entradas' ? 'Entradas' : 'Salidas'}</h3>
            {/* key: al registrar se limpia también el renglón a medio capturar. */}
            <AgregarRenglon key={clave + l} lado={l} branchId={sucursal.id} ubicaciones={ubicaciones} onAgregar={agregar(l)} />
            {lineas[l].length > 0 && (
              <table>
                <thead>
                  <tr>
                    <th>Producto / talla / color</th>
                    <th>Ubicación</th>
                    <th className="r">Pares</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {lineas[l].map((x, i) => (
                    <tr key={i}>
                      <td>{x.nombre}{x.sku && <> <span className="mono muted">{x.sku}</span></>}</td>
                      <td className="mono">{x.ubicacion ?? '—'}</td>
                      <td className="r mono">{num(x.cantidad)}</td>
                      <td className="r">
                        <button className="btn ghost" onClick={() => quitar(l, i)} aria-label={`Quitar ${x.nombre}`}>Quitar</button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <p className="lado-total">
              <span className="eyebrow">Total {l}</span> <b className="mono">{num(total(l))}</b>
            </p>
            {l === 'salidas' && lineas.salidas.length > 0 && (
              <div className="form-grid">
                <label className="field">
                  <span>Tipo de salida</span>
                  <select value={tipoSalida} onChange={(e) => setTipoSalida(e.target.value)}>
                    {TIPOS_SALIDA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                  </select>
                </label>
                <label className="field">
                  <span>Motivo (opcional)</span>
                  <input value={motivo} onChange={(e) => setMotivo(e.target.value)} maxLength={200} placeholder="Para piso, pedido de cliente…" />
                </label>
              </div>
            )}
          </section>
        ))}
      </div>

      <div className="form-row">
        <button className="btn primary" disabled={!hay || enviando} onClick={registrar}>
          {enviando ? 'Registrando en Atlas ONE…' : 'Registrar tarjeta'}
        </button>
        {hay && <span className="muted">Las entradas suman a la existencia de Atlas ONE al registrar; las salidas descuentan cuando se autorizan.</span>}
        {error && <p className="err" role="alert">{error}</p>}
      </div>
      {resultado?.map((d) => <Resultado key={d.id} d={d} />)}
    </Card>
  );
}

/** De dónde sale la lista de personas y cómo ponerla al día. */
function NotaPersonal({ dia, onActualizado }: { dia: DiaBitacora; onActualizado: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const actualizar = async () => {
    setOcupado(true);
    setError('');
    try {
      await api.actualizarPersonal();
      onActualizado();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  if (dia.puede_actualizar_personal)
    return (
      <small className="muted">
        {dia.personal.length} personas de Atlas ONE.{' '}
        <button type="button" className="enlace" disabled={ocupado} onClick={actualizar}>{ocupado ? 'Actualizando…' : 'Actualizar lista'}</button>
        {error && <span className="err"> {error}</span>}
      </small>
    );
  if (dia.personal.length === 0)
    return <small className="muted">Para elegir de una lista, un administrador o el dueño debe abrir la Bitácora una vez: el WMS copia de ahí al personal.</small>;
  return null;
}

function Resultado({ d }: { d: DocumentoBitacora }) {
  const que = `${d.lado === 'ENTRADA' ? 'Entrada' : 'Salida'} ${d.folio} de ${d.persona} (${num(d.piezas)} pares)`;
  if (d.estado === 'APLICADA')
    return <p className="ok" role="status">{que}: aplicada en Atlas ONE como {d.atlas_folio}.{d.error ? ` ${d.error}` : ''}</p>;
  if (d.estado === 'POR_AUTORIZAR')
    return <p className="info" role="status">{que}: quedó por autorizar ({d.atlas_folio}). Las piezas están apartadas y se descuentan cuando un responsable la autorice.</p>;
  return <p className="err" role="alert">{que}: no se aplicó. {d.error ?? d.estado} Está abajo, en las tarjetas del día, para reintentar o descartar.</p>;
}

function AgregarRenglon({
  lado, branchId, ubicaciones, onAgregar,
}: { lado: Lado; branchId: number; ubicaciones: Ubicacion[]; onAgregar: (l: LineaBitacora) => void }) {
  const [q, setQ] = useState('');
  const [opciones, setOpciones] = useState<Variante[]>([]);
  const [variante, setVariante] = useState<Variante | null>(null);
  const [cantidad, setCantidad] = useState('');
  const [ubicacion, setUbicacion] = useState('');
  const [error, setError] = useState('');
  const cantidadRef = useRef<HTMLInputElement>(null);
  const buscarRef = useRef<HTMLInputElement>(null);
  const lista = useMemo(() => `bitacora-ubic-${lado}`, [lado]);

  useEffect(() => {
    if (variante || q.trim().length < 2) return setOpciones([]);
    const t = setTimeout(() => api.catalogo(branchId, q.trim()).then(setOpciones, (e: Error) => setError(e.message)), 250);
    return () => clearTimeout(t);
  }, [q, variante, branchId]);

  const elegir = (v: Variante) => {
    setVariante(v);
    setQ(`${v.nombre}${v.sku ? ` · ${v.sku}` : ''}`);
    setOpciones([]);
    setError('');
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
    if (!(n > 0) || Math.round(n * 100) !== n * 100) return setError('Pares: mayor a cero.');
    if (lado === 'salidas' && n > variante.existencia) return setError(`Atlas ONE solo tiene ${num(variante.existencia)} de ese producto en esta sucursal.`);
    const codigo = ubicacion.trim().toUpperCase();
    const u = codigo ? buscarUbicacion(ubicaciones, codigo) : undefined;
    if (codigo && !u) return setError(`No existe la ubicación «${ubicacion}». Déjala vacía si no aplica.`);
    onAgregar({ variant_id: variante.variant_id, sku: variante.sku, nombre: variante.nombre, cantidad: n, ubicacion_id: u?.id ?? null, ubicacion: u?.codigo ?? null });
    setVariante(null);
    setQ('');
    setCantidad('');
    setTimeout(() => buscarRef.current?.focus());
  };

  return (
    <form className="linea" onSubmit={agregar}>
      <div className="buscador field">
        <span>Producto (nombre, SKU o código de barras)</span>
        <div className="con-camara">
        <input
          ref={buscarRef}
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
          aria-label={`Producto de ${lado}`}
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
        <span>Pares</span>
        <input ref={cantidadRef} inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value)} aria-label={`Pares de ${lado}`} />
      </label>
      {ubicaciones.length > 0 && (
        <label className="field corto">
          <span>Ubicación</span>
          <input value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} list={lista} placeholder="Opcional" autoComplete="off" aria-label={`Ubicación de ${lado}`} />
          <datalist id={lista}>{ubicaciones.map((u) => <option key={u.id} value={u.codigo} />)}</datalist>
        </label>
      )}
      <button className="btn">Agregar</button>
      {error && <p className="err" role="alert">{error}</p>}
    </form>
  );
}

/* ───────────────────────────── Día ───────────────────────────── */

function LadoDia({ titulo, docs, total, onCambio }: { titulo: string; docs: DocumentoBitacora[]; total: number; onCambio: () => void }) {
  return (
    <section className={`lado lado-${titulo.toLowerCase()}`}>
      <h3>{titulo}</h3>
      {docs.length === 0 && <p className="muted note">Sin {titulo.toLowerCase()}.</p>}
      {docs.map((d) => (
        <div className="doc" key={d.id}>
          <div className="doc-cabeza">
            <span className="mono">{d.folio}</span>
            <Pill value={d.estado} />
            {d.atlas_folio && <span className="muted mono">{d.atlas_folio}</span>}
            {d.lado === 'SALIDA' && d.tipo_salida && <span className="muted">{TIPOS_SALIDA.find(([v]) => v === d.tipo_salida)?.[1]}{d.motivo ? ` · ${d.motivo}` : ''}</span>}
          </div>
          <table>
            <tbody>
              {d.lineas.map((l) => (
                <tr key={l.id} className={d.estado === 'RECHAZADA' ? 'tachado' : undefined}>
                  <td>{l.nombre}{l.sku && <> <span className="mono muted">{l.sku}</span></>}</td>
                  <td className="mono">{l.ubicacion ?? ''}</td>
                  <td className="r mono">{num(l.cantidad)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.error && <p className={d.estado === 'APLICADA' ? 'info' : 'err'}>{d.error}</p>}
          <p className="muted note">
            Capturó {d.usuario ?? '—'}{d.autorizo ? ` · autorizó ${d.autorizo}` : ''}
          </p>
          {(d.estado === 'ERROR' || d.estado === 'PENDIENTE') && (
            <div className="form-row">
              <Accion texto="Reintentar" ocupado="Reintentando…" hacer={() => api.reintentarBitacora(d.id)} onListo={onCambio} />
              <Accion texto="Descartar" ocupado="Descartando…" hacer={() => api.descartarBitacora(d.id)} onListo={onCambio} fantasma />
            </div>
          )}
        </div>
      ))}
      <p className="lado-total">
        <span className="eyebrow">Total {titulo.toLowerCase()}</span> <b className="mono">{num(total)}</b>
      </p>
    </section>
  );
}

function Resolver({ doc, onListo }: { doc: DocumentoBitacora; onListo: () => void }) {
  return (
    <div className="form-row fin">
      <Accion texto="Autorizar" ocupado="Autorizando…" hacer={() => api.autorizarBitacora(doc.id)} onListo={onListo} primario />
      <Accion
        texto="Rechazar"
        ocupado="Rechazando…"
        fantasma
        hacer={async () => {
          const nota = window.prompt(`¿Por qué se rechaza ${doc.folio}?`);
          if (!nota?.trim()) return;
          await api.rechazarBitacora(doc.id, nota.trim());
        }}
        onListo={onListo}
      />
    </div>
  );
}

function Accion({
  texto, ocupado, hacer, onListo, primario, fantasma,
}: { texto: string; ocupado: string; hacer: () => Promise<unknown>; onListo: () => void; primario?: boolean; fantasma?: boolean }) {
  const [activo, setActivo] = useState(false);
  return (
    <button
      className={`btn${primario ? ' primary' : ''}${fantasma ? ' ghost' : ''}`}
      disabled={activo}
      onClick={async () => {
        setActivo(true);
        try {
          await hacer();
          onListo();
        } catch (e) {
          alert((e as Error).message);
          onListo();
        } finally {
          setActivo(false);
        }
      }}
    >
      {activo ? ocupado : texto}
    </button>
  );
}
