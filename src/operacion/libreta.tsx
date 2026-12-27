import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { api, type ApunteLibreta, type DiaBitacora, type DiaLibreta, type DocumentoBitacora, type Persona, type Sucursal, type Ubicacion, type Variante } from '../api/wms';
import { Card } from '../components/ui';
import { NotaPersonal, ROL, Resultado, TIPOS_SALIDA, Tarjetas } from './bitacora';
import { buscarUbicacion } from './ubicacion';

/*
 * Libreta de bodega: lo que se apuntaba a mano, en pantalla. Entró o salió,
 * qué es (escrito con libertad), de qué marca si se sabe y cuántas piezas.
 * Lo que se escribe se recuerda y se ofrece como botón la siguiente vez.
 *
 * Es la única captura de la Bitácora: si al escribir se elige un producto del
 * catálogo, el renglón además mueve la existencia en Atlas ONE (lo que antes
 * hacía la tarjeta con producto) y aparece abajo, en las tarjetas del día. Es un registro grueso: no mueve
 * existencia en Atlas ONE ni en las ubicaciones.
 */
const fechaLarga = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-MX', { hour: '2-digit', minute: '2-digit', timeZone: 'America/Mexico_City' });
const OTRA = '__otra__';
const MARCAS_A_LA_VISTA = 14;
const FRECUENTES_A_LA_VISTA = 12;
type Sentido = 'ENTRADA' | 'SALIDA';

/** Bitácora de bodega: la libreta arriba y, debajo, lo que se registró con producto. */
export function Bitacora({ sucursal }: { sucursal: Sucursal }) {
  const [fecha, setFecha] = useState<string | undefined>(undefined);
  const [recarga, setRecarga] = useState(0);
  return (
    <>
      <Libreta sucursal={sucursal} fecha={fecha} setFecha={setFecha} onProducto={() => setRecarga((v) => v + 1)} />
      <Tarjetas sucursal={sucursal} fecha={fecha} recarga={recarga} />
    </>
  );
}

function Libreta({
  sucursal, fecha, setFecha, onProducto,
}: { sucursal: Sucursal; fecha: string | undefined; setFecha: (f: string | undefined) => void; onProducto: () => void }) {
  const [dia, setDia] = useState<DiaLibreta | null>(null);
  const [error, setError] = useState('');
  /** Marcas del catálogo de Atlas ONE, si el rol las puede leer; si no, solo las ya apuntadas. */
  const [catalogo, setCatalogo] = useState<string[]>([]);

  const cargar = useCallback(() => {
    setError('');
    api.libreta(sucursal.id, fecha).then(setDia, (e: Error) => setError(e.message));
  }, [sucursal.id, fecha]);
  useEffect(cargar, [cargar]);
  /** De la bitácora con producto solo se usa el directorio de personal. */
  const [bit, setBit] = useState<DiaBitacora | null>(null);
  const cargarBit = useCallback(() => {
    api.bitacora(sucursal.id).then(setBit, () => setBit(null));
  }, [sucursal.id]);
  useEffect(cargarBit, [cargarBit]);
  const [ubicaciones, setUbicaciones] = useState<Ubicacion[]>([]);
  useEffect(() => {
    api.ubicaciones(sucursal.id, true).then(setUbicaciones, () => setUbicaciones([]));
  }, [sucursal.id]);
  useEffect(() => {
    api.catalogosProducto().then((c) => setCatalogo(c.marcas.map((m) => m.nombre)), () => setCatalogo([]));
  }, []);

  const anular = async (a: ApunteLibreta) => {
    if (!window.confirm(`¿Anular el apunte de ${a.cantidad} ${a.prenda}${a.marca ? ` ${a.marca}` : ''}? Queda tachado en la libreta.`)) return;
    try {
      await api.anularApunte(a.id);
    } catch (e) {
      setError((e as Error).message);
    }
    cargar();
  };

  return (
    <>
      <Apuntar
        sucursal={sucursal} dia={dia} bit={bit} ubicaciones={ubicaciones} catalogo={catalogo} onPersonal={cargarBit}
        onApuntado={(conProducto) => {
          if (fecha) setFecha(undefined);
          else cargar();
          if (conProducto) onProducto();
        }}
      />

      <Card
        title="Apuntes del día"
        right={
          <label className="field en-linea">
            <span className="sr">Fecha</span>
            <input type="date" value={fecha ?? dia?.fecha ?? ''} max={dia?.hoy} onChange={(e) => setFecha(e.target.value || undefined)} />
          </label>
        }
      >
        {error && <p className="err" role="alert">{error}</p>}
        {dia && (
          <div className="lib-totales">
            <p className="lib-total lib-salida"><span className="eyebrow">Salieron</span> <b className="mono" id="lib-total-salidas">{dia.total_salidas}</b></p>
            <p className="lib-total lib-entrada"><span className="eyebrow">Entraron</span> <b className="mono" id="lib-total-entradas">{dia.total_entradas}</b></p>
          </div>
        )}
        {dia && dia.apuntes.length === 0 && <p className="empty">Sin apuntes el {fechaLarga(dia.fecha)}.</p>}
        {dia && dia.resumen.length > 0 && (
          <table className="lib-tabla lib-resumen">
            <thead>
              <tr><th>Qué</th><th className="r">Salieron</th><th className="r">Entraron</th></tr>
            </thead>
            <tbody>
              {dia.resumen.map((r) => (
                <tr key={r.prenda}>
                  <td>{r.prenda}</td>
                  <td className="r mono">{r.salidas || '—'}</td>
                  <td className="r mono">{r.entradas || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {dia && dia.apuntes.length > 0 && (
          <ul className="lib-apuntes">
            {dia.apuntes.map((a) => (
              <li key={a.id} className={`lib-apunte${a.anulado_at ? ' anulado' : ''}`}>
                <span className={`lib-signo ${a.sentido === 'ENTRADA' ? 'lib-entrada' : 'lib-salida'}`}>{a.sentido === 'ENTRADA' ? 'Entró' : 'Salió'}</span>
                <b className="mono lib-cantidad">{a.cantidad}</b>
                <span className="lib-que">
                  <span className="lib-prenda">{a.prenda}{a.marca ? ` · ${a.marca}` : ''}</span>
                  <span className="muted">
                    {hora(a.created_at)} · {a.usuario}
                    {a.persona ? ` · ${a.sentido === 'ENTRADA' ? 'entregó' : 'se llevó'} ${a.persona}` : ''}
                    {a.nota ? ` · ${a.nota}` : ''}
                    {a.anulado_at ? ` · anulado por ${a.anulado_por}` : ''}
                  </span>
                </span>
                {!a.anulado_at && (
                  <button className="btn ghost" onClick={() => anular(a)} aria-label={`Anular apunte de ${a.cantidad} ${a.prenda}`}>Anular</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </Card>
    </>
  );
}

function Apuntar({
  sucursal, dia, bit, ubicaciones, catalogo, onApuntado, onPersonal,
}: {
  sucursal: Sucursal; dia: DiaLibreta | null; bit: DiaBitacora | null; ubicaciones: Ubicacion[]; catalogo: string[];
  onApuntado: (conProducto: boolean) => void; onPersonal: () => void;
}) {
  const [sentido, setSentido] = useState<Sentido>('ENTRADA');
  const [que, setQue] = useState('');
  const queRef = useRef<HTMLInputElement>(null);
  const [marca, setMarca] = useState('');
  const [marcaOtra, setMarcaOtra] = useState('');
  const [cantidad, setCantidad] = useState('1');
  /** Id del empleado elegido del directorio, OTRA para escribir el nombre, o '' sin elegir. */
  const [elegida, setElegida] = useState('');
  const [persona, setPersona] = useState('');
  const [nota, setNota] = useState('');
  /** Producto del catálogo elegido: el renglón mueve existencia en Atlas ONE. */
  const [producto, setProducto] = useState<Variante | null>(null);
  const [opciones, setOpciones] = useState<Variante[]>([]);
  const [ubicacion, setUbicacion] = useState('');
  const [tipoSalida, setTipoSalida] = useState<string>('USO_INTERNO');
  const [docs, setDocs] = useState<DocumentoBitacora[] | null>(null);

  const personal = bit?.personal ?? [];
  const aMano = personal.length === 0 || elegida === OTRA;
  // Primero la gente de esta sucursal, luego el resto de la organización.
  const [aqui, otras] = useMemo(() => {
    const a: Persona[] = [], o: Persona[] = [];
    for (const p of personal) (p.branch_id === sucursal.id ? a : o).push(p);
    return [a, o];
  }, [personal, sucursal.id]);
  const nombrePersona = aMano ? persona.trim() : personal.find((p) => String(p.id) === elegida)?.nombre ?? '';

  // Mientras se escribe, se busca en el catálogo por si ya es un producto definido.
  useEffect(() => {
    const q = que.trim();
    if (producto || q.length < 2) return setOpciones([]);
    let vigente = true;
    const t = setTimeout(() => api.catalogo(sucursal.id, q).then((r) => vigente && setOpciones(r.slice(0, 6)), () => vigente && setOpciones([])), 300);
    return () => {
      vigente = false;
      clearTimeout(t);
    };
  }, [que, producto, sucursal.id]);
  const escribir = (v: string) => {
    setProducto(null);
    setQue(v);
  };
  const elegirProducto = (v: Variante) => {
    setProducto(v);
    setQue(v.nombre);
    setOpciones([]);
    setError('');
  };
  const [clave, setClave] = useState(() => crypto.randomUUID());
  const [enviando, setEnviando] = useState(false);
  const [error, setError] = useState('');
  const [hecho, setHecho] = useState('');

  const frecuentes = (dia?.frecuentes ?? []).slice(0, FRECUENTES_A_LA_VISTA);
  // Palabras para empezar a escribir; las que ya son un apunte frecuente no se repiten.
  const palabras = (dia?.prendas ?? []).filter((p) => !frecuentes.includes(p));
  /** Tocar una palabra la suma a lo escrito: «Tenis» y luego se sigue con «Air Force». */
  const sumar = (p: string) => {
    setProducto(null);
    setQue((q) => (q.trim() ? `${q.trim()} ${p.toLocaleLowerCase('es')} ` : `${p} `));
    // El cursor queda al final, listo para seguir escribiendo.
    setTimeout(() => {
      const i = queRef.current;
      if (!i) return;
      i.focus();
      i.setSelectionRange(i.value.length, i.value.length);
    });
  };
  const usadas = dia?.marcas ?? [];
  // A la vista: primero las marcas ya apuntadas (las más usadas), luego las del catálogo.
  const marcas = [...usadas, ...catalogo.filter((m) => !usadas.some((u) => u.localeCompare(m, 'es', { sensitivity: 'base' }) === 0))];
  const aLaVista = marcas.slice(0, MARCAS_A_LA_VISTA);

  const laPrenda = que.replace(/\s+/g, ' ').trim();
  const laMarca = marca === OTRA ? marcaOtra.trim() : marca;
  const n = Number(cantidad);
  const valida = Number.isInteger(n) && n > 0 && n <= 99_999;
  const paso = (d: number) => setCantidad(String(Math.max(1, (Number.isInteger(n) ? n : 0) + d)));
  const verbo = sentido === 'ENTRADA' ? 'entrada' : 'salida';

  const apuntar = async (e: FormEvent) => {
    e.preventDefault();
    setHecho('');
    if (!laPrenda) return setError('Escribe qué es.');
    if (!valida) return setError('Piezas: un número entero mayor a cero.');
    setDocs(null);
    let ubi: Ubicacion | undefined;
    if (producto) {
      if (!nombrePersona) return setError(sentido === 'SALIDA' ? 'Elige a quién se le registra la salida.' : 'Elige quién entrega.');
      if (sentido === 'SALIDA' && n > producto.existencia) return setError(`Atlas ONE solo tiene ${producto.existencia} de ese producto en esta sucursal.`);
      const codigo = ubicacion.trim().toUpperCase();
      ubi = codigo ? buscarUbicacion(ubicaciones, codigo) : undefined;
      if (codigo && !ubi) return setError(`No existe la ubicación «${ubicacion}». Déjala vacía si no aplica.`);
    }
    setEnviando(true);
    setError('');
    try {
      if (producto) {
        const linea = { variant_id: producto.variant_id, sku: producto.sku, nombre: producto.nombre, cantidad: n, ubicacion_id: ubi?.id ?? null };
        const r = await api.registrarTarjeta(clave, {
          branch_id: sucursal.id,
          persona: aMano ? nombrePersona : '',
          persona_id: aMano ? undefined : Number(elegida),
          entradas: sentido === 'ENTRADA' ? [linea] : [],
          salidas: sentido === 'SALIDA' ? [linea] : [],
          tipo_salida: tipoSalida,
          motivo: nota.trim() || undefined,
        });
        setDocs(r);
        setProducto(null);
        setUbicacion('');
        setQue('');
        setCantidad('1');
        setNota('');
        setClave(crypto.randomUUID());
        onApuntado(true);
        return;
      }
      const a = await api.apuntarLibreta(clave, {
        branch_id: sucursal.id, sentido, prenda: laPrenda, marca: laMarca || undefined, cantidad: n,
        persona: nombrePersona || undefined, nota: nota.trim() || undefined,
      });
      setHecho(`Apuntado: ${a.sentido === 'ENTRADA' ? 'entraron' : 'salieron'} ${a.cantidad} ${a.prenda}${a.marca ? ` ${a.marca}` : ''}.`);
      // Se queda el sentido y la persona: suele venir más de un renglón de la misma entrega.
      setQue('');
      setMarca('');
      setMarcaOtra('');
      setCantidad('1');
      setNota('');
      setClave(crypto.randomUUID());
      onApuntado(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card title="Libreta de bodega" right={<span className="muted">{dia ? fechaLarga(dia.hoy) : ''}</span>}>
      <form className="lib-form" onSubmit={apuntar}>
        <div className="lib-sentido" role="group" aria-label="Entrada o salida">
          <button type="button" className={`lib-salida${sentido === 'SALIDA' ? ' on' : ''}`} aria-pressed={sentido === 'SALIDA'} onClick={() => setSentido('SALIDA')}>Salida</button>
          <button type="button" className={`lib-entrada${sentido === 'ENTRADA' ? ' on' : ''}`} aria-pressed={sentido === 'ENTRADA'} onClick={() => setSentido('ENTRADA')}>Entrada</button>
        </div>

        <div className="lib-campo">
          <label className="lib-rotulo" htmlFor="lib-persona">
            {sentido === 'SALIDA' ? '¿A quién se le registra la salida?' : '¿Quién entrega?'}{!producto && <span className="muted"> (opcional)</span>}
          </label>
          {personal.length > 0 && (
            <select id="lib-persona" value={elegida} onChange={(e) => setElegida(e.target.value)}>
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
                id={personal.length ? undefined : 'lib-persona'} value={persona} onChange={(e) => setPersona(e.target.value)} maxLength={120}
                list="lib-personas" autoComplete="off" placeholder="Nombre de la persona, proveedor o tienda" aria-label="Nombre de la persona" autoFocus={elegida === OTRA}
              />
              <datalist id="lib-personas">{[...new Set([...(dia?.personas ?? []), ...(bit?.personas ?? [])])].map((p) => <option key={p} value={p} />)}</datalist>
            </>
          )}
          {bit && <NotaPersonal dia={bit} onActualizado={onPersonal} />}
        </div>

        <fieldset className="lib-campo">
          <legend>¿Qué es?</legend>
          <input ref={queRef} value={que} onChange={(e) => escribir(e.target.value)} maxLength={120} list="lib-frecuentes" autoComplete="off" placeholder="Escríbelo como quieras: tenis Air Force blancos…" aria-label="Qué es" />
          <datalist id="lib-frecuentes">{(dia?.frecuentes ?? []).map((p) => <option key={p} value={p} />)}</datalist>
          {producto && (
            <p className="info lib-producto" role="status">
              Producto del catálogo: <b>{producto.nombre}</b> {producto.sku && <span className="mono">{producto.sku}</span>} · hay {producto.existencia}. Al registrar se mueve la existencia en Atlas ONE.{' '}
              <button type="button" className="enlace" onClick={() => { setProducto(null); setError(''); }}>Dejarlo solo como apunte</button>
            </p>
          )}
          {opciones.length > 0 && (
            <div className="lib-catalogo">
              <span className="eyebrow">¿Es uno de estos productos del catálogo?</span>
              <ul>
                {opciones.map((v) => (
                  <li key={v.variant_id}>
                    <button type="button" onClick={() => elegirProducto(v)}>
                      {v.nombre} <span className="mono muted">{v.sku}</span> <span className="muted">· hay {v.existencia}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {!producto && frecuentes.length > 0 && (
            <div className="chips" role="group" aria-label="Ya apuntados">
              {frecuentes.map((p) => (
                <button type="button" key={p} className={`chip${laPrenda === p ? ' on' : ''}`} aria-pressed={laPrenda === p} onClick={() => escribir(laPrenda === p ? '' : p)}>{p}</button>
              ))}
            </div>
          )}
          {!producto && (
            <div className="chips lib-palabras" role="group" aria-label="Palabras para empezar">
              {palabras.map((p) => (
                <button type="button" key={p} className="chip" onClick={() => sumar(p)}>+ {p}</button>
              ))}
            </div>
          )}
        </fieldset>

        {!producto && (
        <fieldset className="lib-campo">
          <legend>Marca <span className="muted">(opcional)</span></legend>
          <div className="chips">
            {aLaVista.map((m) => (
              <button type="button" key={m} className={`chip${marca === m ? ' on' : ''}`} aria-pressed={marca === m} onClick={() => setMarca(marca === m ? '' : m)}>{m}</button>
            ))}
            <button type="button" className={`chip${marca === OTRA ? ' on' : ''}`} aria-pressed={marca === OTRA} onClick={() => setMarca(marca === OTRA ? '' : OTRA)}>Otra…</button>
          </div>
          {marca === OTRA && (
            <>
              <input value={marcaOtra} onChange={(e) => setMarcaOtra(e.target.value)} maxLength={80} list="lib-marcas" autoComplete="off" placeholder="Escribe la marca" aria-label="Otra marca" autoFocus />
              <datalist id="lib-marcas">{marcas.map((m) => <option key={m} value={m} />)}</datalist>
            </>
          )}
        </fieldset>
        )}

        <fieldset className="lib-campo">
          <legend>¿Cuántas piezas?</legend>
          <div className="lib-paso">
            <button type="button" className="btn" onClick={() => paso(-1)} aria-label="Una menos">−</button>
            <input inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/\D/g, ''))} onFocus={(e) => e.target.select()} aria-label="Piezas" />
            <button type="button" className="btn" onClick={() => paso(1)} aria-label="Una más">+</button>
            <button type="button" className="btn ghost" onClick={() => paso(10)}>+10</button>
          </div>
        </fieldset>

        <div className="form-grid">
          {producto && sentido === 'SALIDA' && (
            <label className="field">
              <span>Tipo de salida</span>
              <select value={tipoSalida} onChange={(e) => setTipoSalida(e.target.value)}>
                {TIPOS_SALIDA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
              </select>
            </label>
          )}
          {producto && ubicaciones.length > 0 && (
            <label className="field">
              <span>Ubicación (opcional)</span>
              <input value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} list="lib-ubicaciones" autoComplete="off" placeholder="P01-E04-N02-P03" />
              <datalist id="lib-ubicaciones">{ubicaciones.map((u) => <option key={u.id} value={u.codigo} />)}</datalist>
            </label>
          )}
          <label className="field">
            <span>Nota (opcional)</span>
            <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} placeholder="Color, tallas, para qué tienda…" />
          </label>
        </div>

        <div className="form-row">
          <button className="btn primary grande" disabled={enviando}>
            {enviando ? (producto ? 'Registrando en Atlas ONE…' : 'Apuntando…') : producto && valida ? `Registrar ${verbo} de ${n} ${producto.nombre} en Atlas ONE` : laPrenda && valida ? `Apuntar ${verbo} de ${n} ${laPrenda}${laMarca ? ` ${laMarca}` : ''}` : `Apuntar ${verbo}`}
          </button>
          {error && <p className="err" role="alert">{error}</p>}
          {hecho && !error && <p className="ok" role="status">{hecho}</p>}
        </div>
        {docs?.map((d) => <Resultado key={d.id} d={d} />)}
        <p className="muted note">Lo escrito a mano solo queda apuntado. Si eliges un producto del catálogo, además se mueve su existencia en Atlas ONE.</p>
      </form>
    </Card>
  );
}
