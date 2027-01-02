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
/** Hasta cuántas personas de la sucursal caben como botones antes de volver a la lista. */
const GENTE_A_LA_VISTA = 10;
const moverDia = (iso: string, d: number) => {
  const f = new Date(`${iso}T12:00:00Z`);
  f.setUTCDate(f.getUTCDate() + d);
  return f.toISOString().slice(0, 10);
};
const Flecha = ({ arriba }: { arriba?: boolean }) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {arriba ? <path d="M12 19V5m0 0-6 6m6-6 6 6" /> : <path d="M12 5v14m0 0-6-6m6 6 6-6" />}
  </svg>
);
const Palomita = () => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="m5 12.5 4.5 4.5L19 7.5" />
  </svg>
);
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

  /** Apunte que espera el «sí» para anularse: se pregunta en el mismo renglón. */
  const [porAnular, setPorAnular] = useState<number | null>(null);
  const anular = async (a: ApunteLibreta) => {
    setPorAnular(null);
    try {
      await api.anularApunte(a.id);
    } catch (e) {
      setError((e as Error).message);
    }
    cargar();
  };

  const esHoy = !dia || dia.fecha === dia.hoy;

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
        title={!dia || esHoy ? 'Apuntes de hoy' : 'Apuntes de otro día'}
        right={dia && (
          <div className="lib-dias">
            <button type="button" className="btn" onClick={() => setFecha(moverDia(dia.fecha, -1))} aria-label="Día anterior">‹</button>
            <label className="field en-linea">
              <span className="sr">Fecha</span>
              <input type="date" value={dia.fecha} max={dia.hoy} onChange={(e) => setFecha(e.target.value && e.target.value !== dia.hoy ? e.target.value : undefined)} />
            </label>
            <button type="button" className="btn" disabled={esHoy} onClick={() => { const s = moverDia(dia.fecha, 1); setFecha(s >= dia.hoy ? undefined : s); }} aria-label="Día siguiente">›</button>
          </div>
        )}
      >
        {error && <p className="err" role="alert">{error}</p>}
        {dia && !esHoy && (
          <p className="info lib-otro-dia">
            Estás viendo el {fechaLarga(dia.fecha)}.{' '}
            <button type="button" className="enlace" onClick={() => setFecha(undefined)}>Volver a hoy</button>
          </p>
        )}
        {dia && (
          <div className="lib-totales">
            <p className="lib-total lib-salida"><span className="lib-total-rotulo"><Flecha arriba /> Salieron</span> <span><b className="mono" id="lib-total-salidas">{dia.total_salidas}</b> <small>{dia.total_salidas === 1 ? 'pieza' : 'piezas'}</small></span></p>
            <p className="lib-total lib-entrada"><span className="lib-total-rotulo"><Flecha /> Entraron</span> <span><b className="mono" id="lib-total-entradas">{dia.total_entradas}</b> <small>{dia.total_entradas === 1 ? 'pieza' : 'piezas'}</small></span></p>
          </div>
        )}
        {dia && dia.apuntes.length === 0 && (
          <p className="empty">{esHoy ? 'Todavía no hay apuntes hoy. El primero que hagas aparece aquí.' : `No se apuntó nada el ${fechaLarga(dia.fecha)}.`}</p>
        )}
        {dia && dia.resumen.length > 0 && (
          <>
          <h3 className="lib-subtitulo">Resumen por tipo</h3>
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
          </>
        )}
        {dia && dia.apuntes.length > 0 && (
          <>
          <h3 className="lib-subtitulo">Renglón por renglón</h3>
          <ul className="lib-apuntes">
            {dia.apuntes.map((a) => (
              <li key={a.id} className={`lib-apunte${a.anulado_at ? ' anulado' : ''}`}>
                <span className={`lib-signo ${a.sentido === 'ENTRADA' ? 'lib-entrada' : 'lib-salida'}`}><Flecha arriba={a.sentido === 'SALIDA'} /> {a.sentido === 'ENTRADA' ? 'Entró' : 'Salió'}</span>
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
                {!a.anulado_at && porAnular !== a.id && (
                  <button className="btn ghost" onClick={() => setPorAnular(a.id)} aria-label={`Anular apunte de ${a.cantidad} ${a.prenda}`}>Anular</button>
                )}
                {porAnular === a.id && (
                  <div className="lib-confirmar" role="group" aria-label="Confirmar anulación">
                    <span>¿Anular este apunte? Queda tachado en la libreta.</span>
                    <button className="btn primary" onClick={() => anular(a)}>Sí, anular</button>
                    <button className="btn" onClick={() => setPorAnular(null)}>No, dejarlo</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
          </>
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
  /** Sin elegir al abrir: en papel nadie apunta sin decidir antes en qué columna va. */
  const [sentido, setSentido] = useState<Sentido | null>(null);
  const [que, setQue] = useState('');
  const queRef = useRef<HTMLInputElement>(null);
  const [marca, setMarca] = useState('');
  const [marcaOtra, setMarcaOtra] = useState('');
  const [cantidad, setCantidad] = useState('1');
  /** Id del empleado elegido del directorio, OTRA para escribir el nombre, o '' sin elegir. */
  const [elegida, setElegida] = useState('');
  const [persona, setPersona] = useState('');
  const [nota, setNota] = useState('');
  const [conNota, setConNota] = useState(false);
  /** La lista con el resto de la organización, abierta desde «Otra persona…». */
  const [otraAbierta, setOtraAbierta] = useState(false);
  /** Último apunte escrito a mano, para poder deshacerlo de inmediato. */
  const [ultimo, setUltimo] = useState<ApunteLibreta | null>(null);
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
  // Si la gente de la sucursal es poca, va como botones; el resto queda tras «Otra persona…».
  const conBotones = aqui.length > 0 && aqui.length <= GENTE_A_LA_VISTA;
  const enLista = conBotones ? otras : personal;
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
    // Al empezar el siguiente renglón, el aviso del anterior ya no estorba.
    if (v.trim()) setUltimo(null);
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
  const deshacer = async () => {
    if (!ultimo) return;
    setEnviando(true);
    setError('');
    try {
      await api.anularApunte(ultimo.id);
      setUltimo(null);
      setHecho('Listo, se deshizo ese apunte. Queda tachado abajo.');
      onApuntado(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const apuntar = async (e: FormEvent) => {
    e.preventDefault();
    setHecho('');
    setUltimo(null);
    if (!sentido) return setError('Primero toca arriba si es una salida o una entrada.');
    if (!laPrenda) return setError('Falta escribir qué es.');
    if (!valida) return setError('Falta la cantidad: escribe cuántas piezas son.');
    setDocs(null);
    let ubi: Ubicacion | undefined;
    if (producto) {
      if (!nombrePersona) return setError(sentido === 'SALIDA' ? 'Falta elegir a quién se le registra la salida.' : 'Falta elegir quién entrega.');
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
      setUltimo(a);
      // Se queda el sentido y la persona: suele venir más de un renglón de la misma entrega.
      setQue('');
      setMarca('');
      setMarcaOtra('');
      setCantidad('1');
      setNota('');
      setConNota(false);
      setClave(crypto.randomUUID());
      onApuntado(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  const personaChip = (p: Persona) => (
    <button
      type="button" key={p.id} className={`chip${elegida === String(p.id) ? ' on' : ''}`} aria-pressed={elegida === String(p.id)}
      onClick={() => { setElegida(elegida === String(p.id) ? '' : String(p.id)); setOtraAbierta(false); }}
    >
      {p.nombre}
    </button>
  );
  const otraElegida = otraAbierta || elegida === OTRA || enLista.some((p) => String(p.id) === elegida);
  const sinLista = personal.length === 0;

  return (
    <Card title="Libreta de bodega" right={<span className="muted">{dia ? fechaLarga(dia.hoy) : ''}</span>}>
      <form className="lib-form" onSubmit={apuntar}>
        <fieldset className="lib-campo">
          <legend className="lib-pregunta">¿Salió o entró?</legend>
          <div className="lib-sentido" role="group" aria-label="Entrada o salida">
            <button type="button" className={`lib-salida${sentido === 'SALIDA' ? ' on' : ''}`} aria-pressed={sentido === 'SALIDA'} onClick={() => { setSentido('SALIDA'); setError(''); }}>
              <Flecha arriba />
              <span className="lib-sentido-titulo">Salida</span>
              <span className="lib-sentido-nota">Sale de la bodega</span>
            </button>
            <button type="button" className={`lib-entrada${sentido === 'ENTRADA' ? ' on' : ''}`} aria-pressed={sentido === 'ENTRADA'} onClick={() => { setSentido('ENTRADA'); setError(''); }}>
              <Flecha />
              <span className="lib-sentido-titulo">Entrada</span>
              <span className="lib-sentido-nota">Llega a la bodega</span>
            </button>
          </div>
        </fieldset>

        <fieldset className="lib-campo">
          <legend className="lib-pregunta">
            {sentido === 'SALIDA' ? '¿A quién se le registra la salida?' : sentido === 'ENTRADA' ? '¿Quién entrega?' : '¿A nombre de quién?'}
            {!producto && <span className="lib-opcional"> opcional</span>}
          </legend>
          {conBotones && (
            <div className="chips" role="group" aria-label="Personas de la sucursal">
              {aqui.map(personaChip)}
              <button
                type="button" className={`chip${otraElegida ? ' on' : ''}`} aria-pressed={otraElegida}
                onClick={() => {
                  if (otraElegida) { setOtraAbierta(false); setElegida(''); }
                  else if (enLista.length) { setOtraAbierta(true); setElegida(''); }
                  else setElegida(OTRA);
                }}
              >
                Otra persona…
              </button>
            </div>
          )}
          {!sinLista && (!conBotones || (otraElegida && enLista.length > 0)) && (
            <select id="lib-persona" aria-label="Persona" value={elegida} onChange={(e) => setElegida(e.target.value)}>
              <option value="">Elige a la persona…</option>
              {conBotones ? (
                enLista.map((p) => <option key={p.id} value={p.id}>{p.nombre} · {ROL[p.rol] ?? p.rol}</option>)
              ) : (
                <>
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
                </>
              )}
              <option value={OTRA}>No está en la lista: escribir el nombre…</option>
            </select>
          )}
          {aMano && (
            <>
              <input
                id={sinLista ? 'lib-persona' : undefined} value={persona} onChange={(e) => setPersona(e.target.value)} maxLength={120}
                list="lib-personas" autoComplete="off" placeholder="Nombre de la persona, proveedor o tienda" aria-label="Nombre de la persona" autoFocus={elegida === OTRA}
              />
              <datalist id="lib-personas">{[...new Set([...(dia?.personas ?? []), ...(bit?.personas ?? [])])].map((p) => <option key={p} value={p} />)}</datalist>
            </>
          )}
          {bit && <NotaPersonal dia={bit} onActualizado={onPersonal} />}
        </fieldset>

        <fieldset className="lib-campo">
          <legend className="lib-pregunta">¿Qué es?</legend>
          <input ref={queRef} value={que} onChange={(e) => escribir(e.target.value)} maxLength={120} list="lib-frecuentes" autoComplete="off" placeholder="Escríbelo como en la libreta: tenis Air Force blancos…" aria-label="Qué es" />
          <datalist id="lib-frecuentes">{(dia?.frecuentes ?? []).map((p) => <option key={p} value={p} />)}</datalist>
          {producto && (
            <p className="info lib-producto" role="status">
              Producto del catálogo: <b>{producto.nombre}</b> {producto.sku && <span className="mono">{producto.sku}</span>} · hay {producto.existencia}. Al registrar se mueve la existencia en Atlas ONE.{' '}
              <button type="button" className="enlace" onClick={() => { setProducto(null); setError(''); }}>Dejarlo solo como apunte</button>
            </p>
          )}
          {opciones.length > 0 && (
            <div className="lib-catalogo">
              <span className="lib-ayuda">¿Es uno de estos productos del catálogo? Tócalo para descontarlo o sumarlo en Atlas ONE.</span>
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
            <>
              <span className="lib-ayuda">Lo que ya se ha apuntado. Toca uno para repetirlo:</span>
              <div className="chips" role="group" aria-label="Ya apuntados">
                {frecuentes.map((p) => (
                  <button type="button" key={p} className={`chip${laPrenda === p ? ' on' : ''}`} aria-pressed={laPrenda === p} onClick={() => escribir(laPrenda === p ? '' : p)}>{p}</button>
                ))}
              </div>
            </>
          )}
          {!producto && palabras.length > 0 && (
            <>
              <span className="lib-ayuda">O empieza con una palabra y sigue escribiendo:</span>
              <div className="chips lib-palabras" role="group" aria-label="Palabras para empezar">
                {palabras.map((p) => (
                  <button type="button" key={p} className="chip" onClick={() => sumar(p)}>{p}</button>
                ))}
              </div>
            </>
          )}
        </fieldset>

        {!producto && (
        <fieldset className="lib-campo">
          <legend className="lib-pregunta">¿De qué marca?<span className="lib-opcional"> opcional</span></legend>
          <div className="chips">
            {aLaVista.map((m) => (
              <button type="button" key={m} className={`chip${marca === m ? ' on' : ''}`} aria-pressed={marca === m} onClick={() => setMarca(marca === m ? '' : m)}>{m}</button>
            ))}
            <button type="button" className={`chip${marca === OTRA ? ' on' : ''}`} aria-pressed={marca === OTRA} onClick={() => setMarca(marca === OTRA ? '' : OTRA)}>Otra marca…</button>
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
          <legend className="lib-pregunta">¿Cuántas piezas?</legend>
          <div className="lib-paso">
            <button type="button" className="btn" onClick={() => paso(-1)} aria-label="Una menos">−</button>
            <input inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/\D/g, ''))} onFocus={(e) => e.target.select()} aria-label="Piezas" />
            <button type="button" className="btn" onClick={() => paso(1)} aria-label="Una más">+</button>
            <button type="button" className="btn lib-salto" onClick={() => paso(5)} aria-label="Cinco más">+5</button>
            <button type="button" className="btn lib-salto" onClick={() => paso(10)} aria-label="Diez más">+10</button>
          </div>
        </fieldset>

        {producto && (sentido === 'SALIDA' || ubicaciones.length > 0) && (
          <div className="form-grid lib-extra">
            {sentido === 'SALIDA' && (
              <label className="field">
                <span>Tipo de salida</span>
                <select value={tipoSalida} onChange={(e) => setTipoSalida(e.target.value)}>
                  {TIPOS_SALIDA.map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                </select>
              </label>
            )}
            {ubicaciones.length > 0 && (
              <label className="field">
                <span>Ubicación (opcional)</span>
                <input value={ubicacion} onChange={(e) => setUbicacion(e.target.value)} list="lib-ubicaciones" autoComplete="off" placeholder="P01-E04-N02-P03" />
                <datalist id="lib-ubicaciones">{ubicaciones.map((u) => <option key={u.id} value={u.codigo} />)}</datalist>
              </label>
            )}
          </div>
        )}

        {conNota || nota ? (
          <label className="field lib-extra">
            <span>Nota (opcional)</span>
            <input value={nota} onChange={(e) => setNota(e.target.value)} maxLength={200} placeholder="Color, tallas, para qué tienda…" autoFocus={conNota && !nota} />
          </label>
        ) : (
          <button type="button" className="enlace lib-mas" onClick={() => setConNota(true)}>+ Agregar una nota (color, tallas, para qué tienda…)</button>
        )}

        <div className="lib-cierre">
          {sentido && laPrenda && valida && (
            <p className={`lib-renglon ${sentido === 'ENTRADA' ? 'lib-entrada' : 'lib-salida'}`} id="lib-renglon">
              <span className="lib-ayuda">Así queda el apunte</span>
              <span className="lib-renglon-texto">
                <span className="lib-signo"><Flecha arriba={sentido === 'SALIDA'} /> {sentido === 'ENTRADA' ? 'Entrada' : 'Salida'}</span>
                <b className="mono">{n}</b>
                <span>{producto ? producto.nombre : laPrenda}{!producto && laMarca ? ` · ${laMarca}` : ''}</span>
                {nombrePersona && <span className="muted">{sentido === 'ENTRADA' ? 'entrega' : 'se lleva'} {nombrePersona}</span>}
              </span>
            </p>
          )}
          {error && <p className="err" role="alert">{error}</p>}
          <button className="btn primary grande" disabled={enviando}>
            {enviando ? (producto ? 'Registrando en Atlas ONE…' : 'Apuntando…') : producto ? `Registrar ${sentido ? verbo : ''} en Atlas ONE`.replace('  ', ' ') : sentido ? `Apuntar ${verbo}` : 'Apuntar'}
          </button>
          {ultimo && !error && (
            <div className="lib-hecho" role="status">
              <Palomita />
              <span>
                Apuntado: {ultimo.sentido === 'ENTRADA' ? 'entraron' : 'salieron'} <b>{ultimo.cantidad}</b> {ultimo.prenda}{ultimo.marca ? ` ${ultimo.marca}` : ''}.
              </span>
              <button type="button" className="btn" disabled={enviando} onClick={deshacer}>Deshacer</button>
            </div>
          )}
          {hecho && !error && <p className="ok" role="status">{hecho}</p>}
          {docs?.map((d) => <Resultado key={d.id} d={d} />)}
        </div>
        <p className="muted note">Lo escrito a mano solo queda apuntado. Si eliges un producto del catálogo, además se mueve su existencia en Atlas ONE.</p>
      </form>
    </Card>
  );
}
