import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as PE } from 'react';
import { api, type Conteo, type ElementoPlano, type PlantaPlano, type Sucursal, type Ubicacion } from '../api/wms';
import { K_ABRIR_CONTEO } from './conteo';
import { Card } from '../components/ui';
import { K_ETIQUETAR_ESTANTE } from './etiquetas';

/**
 * Croquis de la bodega, sin escala: por planta, sus estantes y las referencias
 * (escalera, escritorio). Cada estante se enlaza con sus ubicaciones por
 * planta y código (P01 + E04 → P01-E04-N02-P03) y se pinta según lo que guarda.
 */

/** El croquis de arranque de una bodega de dos plantas con diez estantes. */
const e = (codigo: string, x: number, y: number, w: number, h: number, tipo: ElementoPlano['tipo'] = 'estante'): ElementoPlano => ({ tipo, codigo, x, y, w, h });
export const CROQUIS_DIEZ: PlantaPlano[] = [
  {
    codigo: 'P01',
    nombre: 'Primer piso',
    elementos: [
      e('E01', 0, 0, 8, 35), e('E02', 9, 0, 32, 8), e('Escalera', 43, 0, 15, 9, 'escalera'), e('E07', 61, 0, 10, 40),
      e('E03', 20, 16, 9, 22), e('E04', 34, 14, 9, 23), e('E05', 44, 14, 9, 23), e('E06', 34, 41, 37, 8),
      e('Escritorio', 0, 39, 9, 10, 'escritorio'), e('Escritorio', 20, 39, 9, 10, 'escritorio'),
    ],
  },
  { codigo: 'PB', nombre: 'Planta baja', elementos: [e('E08', 0, 0, 8, 40), e('E09', 9, 0, 17, 8), e('E10', 27, 0, 8, 49)] },
];

const MARGEN = 2;
const TIPOS: Record<ElementoPlano['tipo'], string> = { estante: 'Estante', escalera: 'Escalera', escritorio: 'Escritorio', referencia: 'Referencia' };
const natural = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const copia = (p: PlantaPlano[]): PlantaPlano[] => p.map((x) => ({ ...x, elementos: x.elementos.map((y) => ({ ...y })) }));

type Herramienta = 'elegir' | ElementoPlano['tipo'];
type Caja = Pick<ElementoPlano, 'x' | 'y' | 'w' | 'h'>;
/** El siguiente código de estante libre en toda la bodega: no se repiten entre plantas. */
function estanteLibre(b: PlantaPlano[]) {
  const usados = new Set(b.flatMap((x) => x.elementos.filter((y) => y.tipo === 'estante').map((y) => y.codigo)));
  let n = 1;
  while (usados.has(`E${String(n).padStart(2, '0')}`)) n++;
  return `E${String(n).padStart(2, '0')}`;
}

interface Resumen { ubicaciones: Ubicacion[]; piezas: number }
type Sel = { planta: number; elemento: number } | null;

export function PlanoBodega({ sucursal }: { sucursal: Sucursal }) {
  const [plantas, setPlantas] = useState<PlantaPlano[] | null>(null);
  const [ubis, setUbis] = useState<Ubicacion[]>([]);
  const [conteos, setConteos] = useState<Conteo[]>([]);
  const [borrador, setBorrador] = useState<PlantaPlano[] | null>(null);
  const [sel, setSel] = useState<Sel>(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  /** Con «elegir» se mueven los elementos; con un tipo, se dibuja arrastrando sobre la cuadrícula. */
  const [herramienta, setHerramienta] = useState<Herramienta>('elegir');
  const [historia, setHistoria] = useState<PlantaPlano[][]>([]);
  const [futuro, setFuturo] = useState<PlantaPlano[][]>([]);
  const marca = useRef({ clave: '', t: 0 });

  const cargar = useCallback(() => {
    api.plano(sucursal.id).then((p) => setPlantas(p.plantas), (x: Error) => setError(x.message));
    api.ubicaciones(sucursal.id).then(setUbis, () => {});
    api.conteos(sucursal.id).then(setConteos, () => {});
  }, [sucursal.id]);
  useEffect(cargar, [cargar]);

  /** Lo que guarda cada estante: «P01|E04» → sus ubicaciones y piezas. */
  const porEstante = useMemo(() => {
    const m = new Map<string, Resumen>();
    for (const u of ubis) {
      if (!u.rack) continue;
      const k = `${u.zona}|${u.rack}`;
      const r = m.get(k) ?? { ubicaciones: [], piezas: 0 };
      r.ubicaciones.push(u);
      r.piezas += u.piezas;
      m.set(k, r);
    }
    return m;
  }, [ubis]);
  const tope = useMemo(() => Math.max(1, ...[...porEstante.values()].map((r) => r.piezas)), [porEstante]);

  const avance = useMemo(() => {
    const estantes = (plantas ?? []).flatMap((x) => x.elementos.filter((y) => y.tipo === 'estante').map((y) => `${x.codigo}|${y.codigo}`));
    return { total: estantes.length, conUbicaciones: estantes.filter((k) => porEstante.has(k)).length };
  }, [plantas, porEstante]);

  const editando = borrador !== null;
  const vista = borrador ?? plantas ?? [];
  const anchoMayor = Math.max(30, ...vista.flatMap((p) => p.elementos.map((x) => x.x + x.w)));
  const elegido = sel && vista[sel.planta]?.elementos[sel.elemento] ? { planta: vista[sel.planta], el: vista[sel.planta].elementos[sel.elemento] } : null;

  /**
   * Cambia el borrador y deja el estado anterior para Deshacer. Los cambios
   * seguidos con la misma clave (teclear un nombre, un arrastre) cuentan como uno.
   */
  const cambiar = (fn: (p: PlantaPlano[]) => void, clave = '') => {
    if (!borrador) return;
    const ahora = Date.now();
    const junta = !!clave && clave === marca.current.clave && (clave.startsWith('!') || ahora - marca.current.t < 1200);
    marca.current = { clave, t: ahora };
    if (!junta) {
      setHistoria((h) => [...h.slice(-79), borrador]);
      setFuturo([]);
    }
    const c = copia(borrador);
    fn(c);
    setBorrador(c);
  };
  const deshacer = () => {
    if (!borrador || !historia.length) return;
    marca.current.clave = '';
    setFuturo((x) => [borrador, ...x]);
    setBorrador(historia[historia.length - 1]);
    setHistoria((h) => h.slice(0, -1));
    setSel(null);
  };
  const rehacer = () => {
    if (!borrador || !futuro.length) return;
    marca.current.clave = '';
    setHistoria((h) => [...h, borrador]);
    setBorrador(futuro[0]);
    setFuturo((x) => x.slice(1));
    setSel(null);
  };
  const editar = (inicio: PlantaPlano[]) => { setBorrador(inicio); setHistoria([]); setFuturo([]); setHerramienta('elegir'); setSel(null); setAviso(''); };
  const salir = () => { setBorrador(null); setHistoria([]); setFuturo([]); setSel(null); };
  // Ctrl+Z y Ctrl+Y mientras se edita (fuera de los campos de texto, que tienen su propio deshacer).
  const atajos = useRef({ deshacer, rehacer });
  atajos.current = { deshacer, rehacer };
  const editandoAhora = borrador !== null;
  useEffect(() => {
    if (!editandoAhora) return;
    const tecla = (ev: KeyboardEvent) => {
      if (!(ev.ctrlKey || ev.metaKey) || ev.target instanceof HTMLInputElement) return;
      const k = ev.key.toLowerCase();
      if (k === 'z' && !ev.shiftKey) { ev.preventDefault(); atajos.current.deshacer(); }
      else if (k === 'y' || (k === 'z' && ev.shiftKey)) { ev.preventDefault(); atajos.current.rehacer(); }
    };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [editandoAhora]);
  const guardar = async (lo: PlantaPlano[], texto: string) => {
    setOcupado(true);
    setError('');
    try {
      setPlantas((await api.guardarPlano(sucursal.id, lo)).plantas);
      salir();
      setAviso(texto);
    } catch (x) {
      setError((x as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  /** Agrega un elemento: con el rectángulo dibujado o, sin él, debajo de lo que ya hay. */
  const agregar = (planta: number, tipo: ElementoPlano['tipo'], caja?: Caja) =>
    cambiar((b) => {
      const p = b[planta];
      const abajo = Math.max(0, ...p.elementos.map((x) => x.y + x.h));
      p.elementos.push({ tipo, codigo: tipo === 'estante' ? estanteLibre(b) : TIPOS[tipo], ...(caja ?? { x: 0, y: Math.min(abajo + 1, 380), w: tipo === 'estante' ? 20 : 10, h: 8 }) });
      setSel({ planta, elemento: p.elementos.length - 1 });
    });
  const quitar = (planta: number, elemento: number) => { cambiar((b) => { b[planta].elementos.splice(elemento, 1); }); setSel(null); };
  const duplicar = (planta: number, elemento: number) =>
    cambiar((b) => {
      const p = b[planta], o = p.elementos[elemento];
      // La copia va junto al original, donde quepa.
      const alLado = o.x + o.w + 1 + o.w <= 400;
      p.elementos.push({ ...o, codigo: o.tipo === 'estante' ? estanteLibre(b) : o.codigo, x: alLado ? o.x + o.w + 1 : o.x, y: alLado ? o.y : Math.min(o.y + o.h + 1, 400 - o.h) });
      setSel({ planta, elemento: p.elementos.length - 1 });
    });
  const girar = (planta: number, elemento: number) =>
    cambiar((b) => {
      const o = b[planta].elementos[elemento];
      [o.w, o.h] = [o.h, o.w];
      o.x = Math.min(o.x, 400 - o.w);
      o.y = Math.min(o.y, 400 - o.h);
    });
  /** Un número del panel: entero y dentro del lienzo. */
  const medida = (planta: number, elemento: number, campo: 'x' | 'y' | 'w' | 'h', texto: string) => {
    const n = Math.round(Number(texto));
    if (!Number.isFinite(n)) return;
    cambiar((b) => {
      const o = b[planta].elementos[elemento];
      const min = campo === 'w' || campo === 'h' ? 2 : 0;
      const max = campo === 'x' ? 400 - o.w : campo === 'y' ? 400 - o.h : campo === 'w' ? 400 - o.x : 400 - o.y;
      o[campo] = Math.min(max, Math.max(min, n));
    }, `medida-${campo}`);
  };

  if (!plantas) return error ? <p className="err" role="alert">{error}</p> : <p className="empty">Cargando el plano…</p>;

  if (!vista.length)
    return (
      <Card title="Plano de la bodega">
        {error && <p className="err" role="alert">{error}</p>}
        <p className="muted note">Esta bodega todavía no tiene croquis. El croquis muestra dónde está cada estante y qué guarda; no cambia las ubicaciones ni la mercancía.</p>
        <div className="form-row">
          <button className="btn primary" disabled={ocupado} onClick={() => guardar(CROQUIS_DIEZ, 'Croquis de arranque cargado. Ajusta lo que no coincida con la bodega.')}>
            Usar el croquis de dos plantas (P01: E01–E07, PB: E08–E10)
          </button>
          <button className="btn" disabled={ocupado} onClick={() => { editar([{ codigo: 'P01', nombre: 'Primer piso', elementos: [] }]); setHerramienta('estante'); }}>Empezar en blanco</button>
        </div>
      </Card>
    );

  return (
    <div className="plano">
      <Card
        title={editando ? 'Editar el croquis' : 'Plano de la bodega'}
        right={
          editando ? (
            <div className="form-row">
              <button className="btn" disabled={ocupado || !historia.length} onClick={deshacer} title="Ctrl+Z">Deshacer</button>
              <button className="btn" disabled={ocupado || !futuro.length} onClick={rehacer} title="Ctrl+Y">Rehacer</button>
              <button className="btn" disabled={ocupado} onClick={() => { if (!historia.length || window.confirm('¿Salir sin guardar los cambios del croquis?')) { salir(); setError(''); } }}>Cancelar</button>
              <button className="btn primary" disabled={ocupado} onClick={() => borrador && guardar(borrador, 'Croquis guardado.')}>Guardar croquis</button>
            </div>
          ) : (
            <button className="btn" onClick={() => editar(copia(plantas))}>Editar croquis</button>
          )
        }
      >
        {aviso && <p className="ok" role="status">{aviso}</p>}
        {error && <p className="err" role="alert">{error}</p>}
        {editando && (
          <div className="seg pl-herramientas" role="group" aria-label="Herramienta">
            <button className={herramienta === 'elegir' ? 'on' : ''} aria-pressed={herramienta === 'elegir'} onClick={() => setHerramienta('elegir')}>Mover y ajustar</button>
            {(Object.keys(TIPOS) as ElementoPlano['tipo'][]).map((t) => (
              <button key={t} className={herramienta === t ? 'on' : ''} aria-pressed={herramienta === t} onClick={() => { setHerramienta(t); setSel(null); }}>Dibujar {TIPOS[t].toLowerCase()}</button>
            ))}
          </div>
        )}
        <p className="muted note">
          {!editando
            ? `Croquis sin escala. Toca un estante para ver sus niveles y lo que guarda.${avance.total ? ` ${avance.conUbicaciones} de ${avance.total} estantes con ubicaciones dadas de alta.` : ''}`
            : herramienta === 'elegir'
              ? 'Arrastra un elemento para moverlo y su esquina inferior derecha para cambiarle el tamaño; con las flechas se mueve y con Mayús + flechas cambia de tamaño. Es un croquis sin escala.'
              : `Arrastra sobre la cuadrícula de una planta para dibujar ${herramienta === 'estante' ? 'un estante' : herramienta === 'referencia' ? 'una referencia' : `${herramienta === 'escalera' ? 'una' : 'un'} ${herramienta}`}. Puedes dibujar varios seguidos.`}
        </p>
        {!editando && (
          <div className="pl-leyenda" aria-hidden="true">
            <span><i className="pl-m sin" />Sin ubicaciones dadas de alta</span>
            <span><i className="pl-m vacio" />Vacío</span>
            <span><i className="pl-m poco" />Con piezas</span>
            <span><i className="pl-m mucho" />El más lleno</span>
          </div>
        )}
      </Card>

      <div className="pl-plantas">
        {vista.map((p, i) => (
          <Card
            key={i}
            title={`${p.codigo} · ${p.nombre}`}
            right={editando ? (
              <div className="form-row">
                <button className="btn" onClick={() => agregar(i, 'estante')}>+ Estante</button>
                {p.elementos.length > 0 && <button className="btn" onClick={() => window.confirm(`¿Vaciar la planta ${p.codigo} para redibujarla? Se quitan sus ${p.elementos.length} elementos del croquis; las ubicaciones no se tocan.`) && (setSel(null), cambiar((b) => { b[i].elementos = []; }))}>Vaciar planta</button>}
              </div>
            ) : undefined}
          >
            {editando && (
              <div className="form-row pl-planta-ed">
                <label className="field corto"><span>Código de planta</span><input value={p.codigo} maxLength={10} onChange={(ev) => cambiar((b) => { b[i].codigo = ev.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''); }, `planta-codigo-${i}`)} /></label>
                <label className="field"><span>Nombre</span><input value={p.nombre} maxLength={40} onChange={(ev) => cambiar((b) => { b[i].nombre = ev.target.value; }, `planta-nombre-${i}`)} /></label>
                {vista.length > 1 && <button className="btn" onClick={() => window.confirm(`¿Quitar la planta ${p.codigo} del croquis? Sus ubicaciones no se tocan.`) && (setSel(null), cambiar((b) => { b.splice(i, 1); }))}>Quitar planta</button>}
              </div>
            )}
            <Dibujo
              planta={p}
              editando={editando}
              sel={sel?.planta === i ? sel.elemento : null}
              resumen={(el) => porEstante.get(`${p.codigo}|${el.codigo}`)}
              tope={tope}
              anchoMayor={anchoMayor}
              onElegir={(j) => setSel(j === null ? null : { planta: i, elemento: j })}
              herramienta={herramienta}
              onMover={(j, cambio, clave) => cambiar((b) => { Object.assign(b[i].elementos[j], cambio); }, clave)}
              onInicio={() => { marca.current.clave = ''; }}
              onCrear={(caja) => herramienta !== 'elegir' && agregar(i, herramienta, caja)}
              onQuitar={(j) => quitar(i, j)}
            />
            {!p.elementos.length && <p className="empty">{editando ? 'Planta vacía. Elige «Dibujar estante» y arrastra sobre la cuadrícula.' : 'Sin elementos.'}</p>}
          </Card>
        ))}
      </div>
      {editando && (
        <div className="form-row">
          <button className="btn" onClick={() => cambiar((b) => { b.push({ codigo: `P${String(b.length + 1).padStart(2, '0')}`, nombre: 'Planta nueva', elementos: [] }); })}>+ Planta</button>
        </div>
      )}

      {elegido && editando && sel && (
        <Card title={`${TIPOS[elegido.el.tipo]} seleccionado`}>
          <div className="form-row">
            <label className="field"><span>{elegido.el.tipo === 'estante' ? 'Código del estante' : 'Texto'}</span>
              <input
                value={elegido.el.codigo}
                maxLength={elegido.el.tipo === 'estante' ? 10 : 24}
                onChange={(ev) => cambiar((b) => { const x = b[sel.planta].elementos[sel.elemento]; x.codigo = x.tipo === 'estante' ? ev.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '') : ev.target.value; }, 'codigo')}
              />
            </label>
            <label className="field"><span>Tipo</span>
              <select value={elegido.el.tipo} onChange={(ev) => cambiar((b) => { b[sel.planta].elementos[sel.elemento].tipo = ev.target.value as ElementoPlano['tipo']; })}>
                {Object.entries(TIPOS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </label>
          </div>
          <div className="form-row pl-medidas">
            {([['x', 'Izquierda'], ['y', 'Arriba'], ['w', 'Ancho'], ['h', 'Fondo']] as const).map(([c, t]) => (
              <label className="field" key={c}><span>{t}</span>
                <input type="number" inputMode="numeric" min={c === 'w' || c === 'h' ? 2 : 0} max={400} value={elegido.el[c]} onChange={(ev) => medida(sel.planta, sel.elemento, c, ev.target.value)} />
              </label>
            ))}
            <button className="btn" onClick={() => girar(sel.planta, sel.elemento)}>Girar</button>
            <button className="btn" onClick={() => duplicar(sel.planta, sel.elemento)}>Duplicar</button>
            <button className="btn" onClick={() => quitar(sel.planta, sel.elemento)}>Quitar del croquis</button>
          </div>
          {elegido.el.tipo === 'estante' && <p className="muted note">Sus ubicaciones son las de la planta {elegido.planta.codigo} con estante {elegido.el.codigo || '…'}, por ejemplo <span className="mono">{elegido.planta.codigo}-{elegido.el.codigo || 'E01'}-N01-P01</span>. Quitarlo del croquis no borra ubicaciones.</p>}
        </Card>
      )}
      {elegido && !editando && elegido.el.tipo === 'estante' && (
        <Estante sucursal={sucursal} planta={elegido.planta} el={elegido.el} r={porEstante.get(`${elegido.planta.codigo}|${elegido.el.codigo}`)} conteos={conteos} onCerrar={() => setSel(null)} onCambio={() => api.ubicaciones(sucursal.id).then(setUbis, () => {})} />
      )}
    </div>
  );
}

/** Una planta dibujada. En edición, los elementos se arrastran sobre una cuadrícula. */
function Dibujo({ planta, editando, sel, resumen, tope, anchoMayor, herramienta, onElegir, onMover, onInicio, onCrear, onQuitar }: {
  herramienta: Herramienta;
  /** Empieza un arrastre: lo que siga cuenta como un solo cambio. */
  onInicio: () => void;
  onCrear: (caja: Caja) => void;
  onQuitar: (j: number) => void;
  planta: PlantaPlano; editando: boolean; sel: number | null; tope: number;
  /** Ancho de la planta más ancha: todas se dibujan a la misma escala. */
  anchoMayor: number;
  resumen: (el: ElementoPlano) => Resumen | undefined;
  onElegir: (j: number | null) => void;
  onMover: (j: number, cambio: Partial<ElementoPlano>, clave: string) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const arrastre = useRef<{ j: number; modo: 'mover' | 'medir'; dx: number; dy: number } | null>(null);
  /** El rectángulo que se está dibujando. */
  const [trazo, setTrazo] = useState<(Caja & { x0: number; y0: number }) | null>(null);
  const dibujando = editando && herramienta !== 'elegir';
  // Al editar siempre queda cuadrícula libre a la derecha y abajo para seguir dibujando.
  const ancho = editando ? Math.min(400, Math.max(72, ...planta.elementos.map((x) => x.x + x.w + 14))) : Math.max(30, ...planta.elementos.map((x) => x.x + x.w));
  const alto = editando ? Math.min(400, Math.max(50, ...planta.elementos.map((x) => x.y + x.h + 10))) : Math.max(20, ...planta.elementos.map((x) => x.y + x.h));

  const punto = (ev: PE) => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(ev.clientX, ev.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const tomar = (ev: PE, j: number, modo: 'mover' | 'medir') => {
    if (dibujando) return; // el trazo empieza en el lienzo, aunque sea encima de otro elemento
    onElegir(j);
    if (!editando) return;
    ev.stopPropagation();
    onInicio();
    const p = punto(ev), el = planta.elementos[j];
    arrastre.current = { j, modo, dx: p.x - el.x, dy: p.y - el.y };
    try { svg.current!.setPointerCapture(ev.pointerId); } catch { /* el puntero ya se soltó */ }
  };
  const mover = (ev: PE) => {
    const lim = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
    if (trazo) {
      const p = punto(ev), x1 = lim(p.x, 0, 400), y1 = lim(p.y, 0, 400);
      setTrazo({ x0: trazo.x0, y0: trazo.y0, x: Math.min(trazo.x0, x1), y: Math.min(trazo.y0, y1), w: Math.abs(x1 - trazo.x0), h: Math.abs(y1 - trazo.y0) });
      return;
    }
    const a = arrastre.current;
    if (!a) return;
    const p = punto(ev), el = planta.elementos[a.j];
    if (a.modo === 'mover') onMover(a.j, { x: lim(p.x - a.dx, 0, 400 - el.w), y: lim(p.y - a.dy, 0, 400 - el.h) }, '!arrastre');
    else onMover(a.j, { w: lim(p.x - el.x, 2, 400 - el.x), h: lim(p.y - el.y, 2, 400 - el.y) }, '!arrastre');
  };
  const soltar = (ev: PE) => {
    arrastre.current = null;
    if (!trazo) return;
    setTrazo(null);
    if (ev.type === 'pointerup' && trazo.w >= 2 && trazo.h >= 2) onCrear({ x: trazo.x, y: trazo.y, w: trazo.w, h: trazo.h });
  };
  const empezar = (ev: PE) => {
    if (!editando) return;
    onElegir(null);
    if (!dibujando) return;
    const p = punto(ev), x0 = Math.min(400, Math.max(0, Math.round(p.x))), y0 = Math.min(400, Math.max(0, Math.round(p.y)));
    setTrazo({ x0, y0, x: x0, y: y0, w: 0, h: 0 });
    try { svg.current!.setPointerCapture(ev.pointerId); } catch { /* el puntero ya se soltó */ }
  };

  return (
    <svg
      ref={svg}
      className={`pl-dibujo${editando ? ' ed' : ''}${dibujando ? ' trazar' : ''}`}
      viewBox={`${-MARGEN} ${-MARGEN} ${ancho + 2 * MARGEN} ${alto + 2 * MARGEN}`}
      style={{ width: editando ? '100%' : `${Math.min(100, ((ancho + 2 * MARGEN) / (anchoMayor + 2 * MARGEN)) * 100)}%` }}
      role="group"
      aria-label={`Croquis de ${planta.nombre}`}
      onPointerMove={mover}
      onPointerUp={soltar}
      onPointerCancel={soltar}
      onPointerDown={empezar}
    >
      <defs>
        <pattern id="pl-rayas" width="1.6" height="1.6" patternUnits="userSpaceOnUse"><path d="M0 0.8h1.6" className="pl-raya" /></pattern>
        <pattern id="pl-cuadricula" width="5" height="5" patternUnits="userSpaceOnUse"><path d="M5 0H0V5" className="pl-linea" /></pattern>
      </defs>
      {editando && <rect x={-MARGEN} y={-MARGEN} width={ancho + 2 * MARGEN} height={alto + 2 * MARGEN} fill="url(#pl-cuadricula)" />}
      {planta.elementos.map((el, j) => {
        const r = el.tipo === 'estante' ? resumen(el) : undefined;
        const nivel = el.tipo !== 'estante' ? el.tipo : !r ? 'sin' : r.piezas <= 0 ? 'vacio' : r.piezas >= tope * 0.6 ? 'mucho' : 'poco';
        const corto = Math.min(el.w, el.h), largo = Math.max(el.w, el.h);
        const vertical = el.h > el.w * 1.4;
        const detalle = r ? `${r.ubicaciones.length} ubic. · ${num(r.piezas)} pzas` : '';
        const cabeDetalle = !editando && !!detalle && largo >= 15 && corto >= 6;
        const letra = el.tipo === 'estante' ? Math.max(1.6, Math.min(corto * (cabeDetalle ? 0.38 : 0.5), largo / 3.2, 4.2)) : Math.max(1.2, Math.min(corto * 0.3, largo / (el.codigo.length * 0.62), 2));
        const cx = el.x + el.w / 2, cy = el.y + el.h / 2;
        const describe = el.tipo === 'estante' ? `Estante ${el.codigo}, ${r ? `${r.ubicaciones.length} ubicaciones, ${num(r.piezas)} piezas` : 'sin ubicaciones dadas de alta'}` : el.codigo;
        return (
          <g
            key={j}
            className={`pl-el ${nivel}${sel === j ? ' sel' : ''}`}
            role={el.tipo === 'estante' || editando ? 'button' : undefined}
            tabIndex={el.tipo === 'estante' || editando ? 0 : undefined}
            aria-label={describe}
            aria-pressed={el.tipo === 'estante' || editando ? sel === j : undefined}
            onPointerDown={(ev) => (el.tipo === 'estante' || editando) && tomar(ev, j, 'mover')}
            onKeyDown={(ev) => {
              if (ev.key === 'Enter' || ev.key === ' ') { ev.preventDefault(); onElegir(sel === j ? null : j); }
              if (!editando) return;
              const paso = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[ev.key];
              if (paso && ev.shiftKey) { ev.preventDefault(); onMover(j, { w: Math.min(400 - el.x, Math.max(2, el.w + paso[0])), h: Math.min(400 - el.y, Math.max(2, el.h + paso[1])) }, 'teclas-medir'); }
              else if (paso) { ev.preventDefault(); onMover(j, { x: Math.min(400 - el.w, Math.max(0, el.x + paso[0])), y: Math.min(400 - el.h, Math.max(0, el.y + paso[1])) }, 'teclas-mover'); }
              else if (ev.key === 'Delete' || ev.key === 'Backspace') { ev.preventDefault(); onQuitar(j); }
            }}
          >
            <rect x={el.x} y={el.y} width={el.w} height={el.h} rx={0.8} />
            {el.tipo === 'escalera' && <rect x={el.x} y={el.y} width={el.w} height={el.h} rx={0.8} fill="url(#pl-rayas)" className="pl-encima" />}
            <g transform={vertical ? `rotate(-90 ${cx} ${cy})` : undefined}>
              <text x={cx} y={cy + (cabeDetalle ? -letra * 0.3 : 0)} fontSize={letra} className="pl-codigo" textAnchor="middle" dominantBaseline="central">{el.codigo}</text>
              {cabeDetalle && <text x={cx} y={cy + letra * 0.7} fontSize={Math.min(1.4, letra * 0.45)} className="pl-detalle" textAnchor="middle" dominantBaseline="central">{detalle}</text>}
            </g>
            {editando && sel === j && <rect className="pl-asa" x={el.x + el.w - 1.6} y={el.y + el.h - 1.6} width={2.4} height={2.4} rx={0.5} onPointerDown={(ev) => tomar(ev, j, 'medir')} />}
          </g>
        );
      })}
      {trazo && trazo.w > 0 && trazo.h > 0 && <rect className="pl-trazo" x={trazo.x} y={trazo.y} width={trazo.w} height={trazo.h} rx={0.8} />}
    </svg>
  );
}

/** Un estante visto de frente: niveles de abajo hacia arriba, posiciones de izquierda a derecha. */
const fechaCorta = (iso: string) => new Date(iso).toLocaleDateString('es-MX', { day: 'numeric', month: 'short' });

function Estante({ sucursal, planta, el, r, conteos, onCerrar, onCambio }: { sucursal: Sucursal; planta: PlantaPlano; el: ElementoPlano; r: Resumen | undefined; conteos: Conteo[]; onCerrar: () => void; onCambio: () => void }) {
  const [abiertaId, setAbiertaId] = useState<number | null>(null);
  const [contenido, setContenido] = useState<{ nombre: string; sku: string | null; cantidad: number }[] | null>(null);
  const [alta, setAlta] = useState({ niveles: '4', posiciones: '3' });
  const [ampliando, setAmpliando] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState('');
  const abierta = r?.ubicaciones.find((u) => u.id === abiertaId) ?? null;
  const base = `${planta.codigo}-${el.codigo}`;
  const mayor = (k: 'nivel' | 'posicion') => Math.max(0, ...(r?.ubicaciones ?? []).map((u) => Number(u[k]) || 0));
  const hayN = mayor('nivel');
  const hayP = mayor('posicion');

  useEffect(() => {
    setAbiertaId(null);
    setAmpliando(false);
    setError('');
    setAviso('');
  }, [planta.codigo, el.codigo]);
  useEffect(() => {
    setContenido(null);
    if (abiertaId === null) return;
    let vivo = true;
    api.existencias({ branch_id: sucursal.id, ubicacion_id: abiertaId, limit: 200 }).then(
      (x) => vivo && setContenido(x.items.map((i) => ({ nombre: i.nombre, sku: i.sku, cantidad: i.cantidad }))),
      () => vivo && setContenido([]),
    );
    return () => { vivo = false; };
  }, [abiertaId, sucursal.id]);

  const hacer = async (fn: () => Promise<string>) => {
    setError('');
    setAviso('');
    setOcupado(true);
    try {
      setAviso(await fn());
      onCambio();
    } catch (x) {
      setError((x as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  const n = Math.floor(Number(alta.niveles)) || 0;
  const p = Math.floor(Number(alta.posiciones)) || 0;
  const valido = n >= 1 && n <= 20 && p >= 1 && p <= 50;
  const yaHay = new Set((r?.ubicaciones ?? []).map((u) => u.codigo));
  const dd = (x: number) => String(x).padStart(2, '0');
  let nuevas = 0;
  if (valido) for (let a = 1; a <= n; a++) for (let b = 1; b <= p; b++) if (!yaHay.has(`${base}-N${dd(a)}-P${dd(b)}`)) nuevas++;
  const darDeAlta = (ev: { preventDefault: () => void }) => {
    ev.preventDefault();
    hacer(async () => {
      const x = await api.crearEstante({ branch_id: sucursal.id, zona: planta.codigo, rack: el.codigo, niveles: n, posiciones: p });
      setAmpliando(false);
      return `Se ${x.creadas === 1 ? 'creó 1 ubicación' : `crearon ${x.creadas} ubicaciones`} en ${base}.`;
    });
  };
  // Los conteos propios de este estante («Rack P01-E04»), del más nuevo al más viejo.
  const suyos = conteos.filter((c) => c.alcance === `Rack ${planta.codigo}-${el.codigo}`).sort((a, b) => b.id - a.id);
  const enCurso = suyos.find((c) => c.estado === 'ABIERTO' || c.estado === 'CERRADO');
  const ultimo = suyos.find((c) => c.estado === 'APLICADO');
  const abrirConteo = (id: number) => {
    sessionStorage.setItem(K_ABRIR_CONTEO, String(id));
    location.hash = '#/conteo';
  };
  const contar = async () => {
    if (enCurso) return abrirConteo(enCurso.id);
    setError('');
    setAviso('');
    setOcupado(true);
    try {
      abrirConteo((await api.crearConteo({ branch_id: sucursal.id, zona: planta.codigo, rack: el.codigo, a_ciegas: true })).id);
    } catch (x) {
      setError((x as Error).message);
      setOcupado(false);
    }
  };
  const imprimir = () => {
    sessionStorage.setItem(K_ETIQUETAR_ESTANTE, `${planta.codigo}|${el.codigo}`);
    location.hash = '#/etiquetas';
  };
  const formulario = (
    <form className="linea" onSubmit={darDeAlta}>
      <label className="field corto">
        <span>Niveles</span>
        <input value={alta.niveles} onChange={(x) => setAlta({ ...alta, niveles: x.target.value })} inputMode="numeric" aria-describedby="pl-alta-nota" />
      </label>
      <label className="field corto">
        <span>Posiciones por nivel</span>
        <input value={alta.posiciones} onChange={(x) => setAlta({ ...alta, posiciones: x.target.value })} inputMode="numeric" aria-describedby="pl-alta-nota" />
      </label>
      <button className="btn primary" disabled={ocupado || !valido || !nuevas}>{nuevas ? `Crear ${nuevas} ${nuevas === 1 ? 'ubicación' : 'ubicaciones'}` : 'Nada que crear'}</button>
      {r && <button type="button" className="btn" onClick={() => setAmpliando(false)}>Cancelar</button>}
    </form>
  );
  const nota = (
    <p className="muted note" id="pl-alta-nota">
      {!valido
        ? 'De 1 a 20 niveles y de 1 a 50 posiciones por nivel.'
        : <>De <span className="mono">{base}-N01-P01</span> a <span className="mono">{base}-N{dd(n)}-P{dd(p)}</span>{r ? '. Las que ya existen se quedan como están.' : '.'}</>}
    </p>
  );
  const mensajes = (
    <>
      {error && <p className="err" role="alert">{error}</p>}
      {aviso && <p className="ok" role="status">{aviso}</p>}
    </>
  );

  const titulo = `${base} · ${planta.nombre}`;
  if (!r)
    return (
      <Card title={titulo} right={<button className="btn" onClick={onCerrar}>Cerrar</button>}>
        <p className="muted note">Este estante todavía no tiene ubicaciones. Cuenta sus niveles de abajo hacia arriba y las posiciones de cada nivel de izquierda a derecha, mirando el frente, y dalas de alta aquí.</p>
        {formulario}
        {nota}
        {mensajes}
      </Card>
    );
  const niveles = [...new Set(r.ubicaciones.map((u) => u.nivel ?? ''))].sort(natural).reverse();
  const posiciones = [...new Set(r.ubicaciones.map((u) => u.posicion ?? ''))].sort(natural);
  const en = (nv: string, ps: string) => r.ubicaciones.find((u) => (u.nivel ?? '') === nv && (u.posicion ?? '') === ps);
  const activas = r.ubicaciones.filter((u) => u.activa).length;
  return (
    <Card title={titulo} right={<button className="btn" onClick={onCerrar}>Cerrar</button>}>
      <p className="muted note">{r.ubicaciones.length} ubicaciones{activas < r.ubicaciones.length ? ` (${r.ubicaciones.length - activas} sin uso)` : ''} · {num(r.piezas)} piezas. Visto de frente: el nivel 1 es el de abajo. Toca una posición para ver lo que guarda.</p>
      <div className="scroll">
        <table className="pl-frente">
          <tbody>
            {niveles.map((nv) => (
              <tr key={nv}>
                <th scope="row">N{nv.padStart(2, '0')}</th>
                {posiciones.map((ps) => {
                  const u = en(nv, ps);
                  return (
                    <td key={ps}>
                      {u ? (
                        <button className={`pl-celda${u.piezas > 0 ? ' llena' : ''}${abiertaId === u.id ? ' on' : ''}${u.activa ? '' : ' inactiva'}`} onClick={() => setAbiertaId(abiertaId === u.id ? null : u.id)} aria-pressed={abiertaId === u.id} aria-label={`${u.codigo}, ${u.activa ? `${num(u.piezas)} piezas` : 'sin uso'}`}>
                          <span className="mono">P{ps.padStart(2, '0')}</span>
                          <b>{u.activa ? num(u.piezas) : '—'}</b>
                        </button>
                      ) : <span className="pl-celda hueco" />}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {abierta && (
        <div className="pl-contenido">
          <div className="pl-contenido-cab">
            <h3 className="sub"><span className="mono">{abierta.codigo}</span>{abierta.activa ? '' : ' · sin uso'}</h3>
            <button
              className="btn"
              disabled={ocupado}
              onClick={() => hacer(async () => {
                const u = await api.activarUbicacion(abierta.id, !abierta.activa);
                return u.activa ? `${u.codigo} vuelve a estar en uso.` : `${u.codigo} queda sin uso: no sale en etiquetas ni en conteos.`;
              })}
            >
              {abierta.activa ? 'Marcar sin uso' : 'Volver a usar'}
            </button>
          </div>
          {!contenido && <p className="muted">Cargando…</p>}
          {contenido && !contenido.length && <p className="empty">Vacía.</p>}
          {contenido && contenido.length > 0 && (
            <ul className="pl-lista">
              {contenido.map((c, i) => <li key={i}><span>{c.nombre} <span className="mono muted">{c.sku ?? ''}</span></span><b>{num(c.cantidad)}</b></li>)}
            </ul>
          )}
        </div>
      )}
      {ampliando ? (
        <>
          <h3 className="sub">Agregar niveles o posiciones</h3>
          {formulario}
          {nota}
        </>
      ) : (
        <div className="form-row">
          <button className="btn primary" disabled={!activas} onClick={imprimir}>Imprimir etiquetas del estante</button>
          <button className="btn" disabled={ocupado || !activas} onClick={contar}>{enCurso ? `Seguir el conteo ${enCurso.folio}` : 'Contar este estante'}</button>
          <button className="btn" onClick={() => { setAlta({ niveles: String(hayN || 4), posiciones: String(hayP || 3) }); setAmpliando(true); setAviso(''); }}>Agregar niveles o posiciones</button>
        </div>
      )}
      <p className="muted note">
        {enCurso
          ? `Conteo ${enCurso.folio} ${enCurso.estado === 'ABIERTO' ? 'en curso' : 'cerrado, por aplicar'}: ${enCurso.contadas} de ${enCurso.ubicaciones} ubicaciones contadas.`
          : ultimo
            ? `Último conteo del estante: ${ultimo.folio}, aplicado el ${fechaCorta(ultimo.aplicado_at ?? ultimo.created_at)}${ultimo.aplicado_por ? ` por ${ultimo.aplicado_por}` : ''}.`
            : 'Este estante todavía no se ha contado por separado. El conteo es a ciegas: se escanea cada posición y lo que guarda.'}
      </p>
      {mensajes}
    </Card>
  );
}
