import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BotonCamara } from './camara';
import { useTema } from './tema';
import { api, type Existencia, type PlantaPlano, type Sucursal, type Ubicacion } from '../api/wms';
import { Card, Icon } from '../components/ui';

/**
 * Bodega en 3D: cada ubicación es una caja y el color dice cuántas piezas tiene.
 * Si la bodega tiene croquis (pantalla Plano), cada estante se levanta en su
 * lugar, planta por planta; lo que no está en el croquis se acomoda por zona,
 * rack, nivel y posición. Se dibuja en un canvas 2D con
 * proyección propia (sin WebGL ni librerías) para que corra en cualquier
 * computadora o teléfono de la bodega.
 */

const ALTO = 0.8;
const FONDO = 1;
const PASO = 2.4; // de un rack al siguiente (rack + pasillo)
const HOLGURA = 0.05;
const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const natural = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });

/** Croquis → mundo: una unidad del croquis y el alto de un nivel de estante. */
const K = 0.3;
const ALTO_ESTANTE = 1.1;

interface Caja { u: Ubicacion; x: number; y: number; z: number; dx: number; dz: number; h: number; nivel: number }
interface Piso { texto: string; x0: number; x1: number; z0: number; z1: number }
interface Rotulo { texto: string; x: number; y: number; z: number; encima: boolean }
/** Lo que el croquis dibuja en el piso: estantes sin ubicaciones y referencias. */
interface Huella { tipo: 'sin' | 'escalera' | 'escritorio' | 'referencia'; texto: string; x0: number; x1: number; z0: number; z1: number }
type Punto = [number, number];

/**
 * Acomoda las ubicaciones en el espacio. Primero las plantas del croquis, una
 * junto a otra, con cada estante en su lugar; después, lo que el croquis no
 * tiene: zonas a lo ancho, racks hacia el fondo, niveles hacia arriba.
 */
function armar(ubis: Ubicacion[], plantas: PlantaPlano[], solo = '') {
  const cajas: Caja[] = [];
  const pisos: Piso[] = [];
  const rotulos: Rotulo[] = [];
  const huellas: Huella[] = [];
  const puestas = new Set<number>();
  let x0 = 0;
  let niveles = 0;
  let alto = 1;
  for (const p of plantas) {
    if (!p.elementos.length) continue;
    if (solo && p.codigo !== solo) {
      // Otra planta: sus estantes no se dibujan ni se acomodan aparte.
      for (const el of p.elementos) if (el.tipo === 'estante') for (const u of ubis) if (u.zona === p.codigo && u.rack === el.codigo) puestas.add(u.id);
      continue;
    }
    const minX = Math.min(...p.elementos.map((e) => e.x)), maxX = Math.max(...p.elementos.map((e) => e.x + e.w));
    const minY = Math.min(...p.elementos.map((e) => e.y)), maxY = Math.max(...p.elementos.map((e) => e.y + e.h));
    for (const el of p.elementos) {
      const ex = x0 + (el.x - minX) * K, ez = (el.y - minY) * K, ew = el.w * K, ed = el.h * K;
      const suyas = el.tipo === 'estante' ? ubis.filter((u) => u.zona === p.codigo && u.rack === el.codigo && u.nivel && u.posicion) : [];
      if (!suyas.length) {
        huellas.push({ tipo: el.tipo === 'estante' ? 'sin' : el.tipo, texto: el.codigo, x0: ex, x1: ex + ew, z0: ez, z1: ez + ed });
        continue;
      }
      const nivs = [...new Set(suyas.map((u) => u.nivel!))].sort(natural);
      const poss = [...new Set(suyas.map((u) => u.posicion!))].sort(natural);
      niveles = Math.max(niveles, nivs.length);
      alto = Math.max(alto, nivs.length * ALTO_ESTANTE);
      // Las posiciones se reparten a lo largo del estante.
      const aLoAncho = el.w >= el.h;
      const paso = (aLoAncho ? ew : ed) / poss.length;
      for (const u of suyas) {
        const i = poss.indexOf(u.posicion!), n = nivs.indexOf(u.nivel!);
        cajas.push({ u, x: aLoAncho ? ex + i * paso : ex, z: aLoAncho ? ez : ez + i * paso, dx: aLoAncho ? paso : ew, dz: aLoAncho ? ed : paso, y: n * ALTO_ESTANTE, h: ALTO_ESTANTE, nivel: n + 1 });
        puestas.add(u.id);
      }
      rotulos.push({ texto: el.codigo, x: ex + ew / 2, y: nivs.length * ALTO_ESTANTE + 0.3, z: ez + ed / 2, encima: true });
    }
    const ancho = (maxX - minX) * K, fondo = (maxY - minY) * K;
    pisos.push({ texto: `${p.codigo} · ${p.nombre}`, x0: x0 - 1, x1: x0 + ancho + 1, z0: -1, z1: fondo + 1 });
    x0 += ancho + 4.5;
  }
  const resto = solo ? [] : ubis.filter((u) => !puestas.has(u.id));
  for (const zona of [...new Set(resto.map((u) => u.zona))].sort(natural)) {
    const deZona = resto.filter((u) => u.zona === zona);
    const enRack = deZona.filter((u) => u.rack && u.nivel && u.posicion);
    const sueltas = deZona.filter((u) => !(u.rack && u.nivel && u.posicion));
    const racks = [...new Set(enRack.map((u) => u.rack!))].sort(natural);
    const posiciones = [...new Set(enRack.map((u) => u.posicion!))].sort(natural);
    const nivs = [...new Set(enRack.map((u) => u.nivel!))].sort(natural);
    niveles = Math.max(niveles, nivs.length);
    alto = Math.max(alto, nivs.length * ALTO);
    const ancho = Math.max(posiciones.length, Math.min(sueltas.length, 6), 2);
    // El rack 01 queda al frente.
    const zRack = (i: number) => (racks.length - 1 - i) * PASO;
    for (const u of enRack)
      cajas.push({ u, x: x0 + posiciones.indexOf(u.posicion!), y: nivs.indexOf(u.nivel!) * ALTO, z: zRack(racks.indexOf(u.rack!)), dx: 1, dz: FONDO, h: ALTO, nivel: nivs.indexOf(u.nivel!) + 1 });
    racks.forEach((r, i) => rotulos.push({ texto: `Rack ${r}`, x: x0 - 0.35, y: 0, z: zRack(i) + FONDO / 2, encima: false }));
    // Piso, recepción y demás sin rack: losas al frente.
    const zFrente = Math.max(racks.length, 0) * PASO;
    sueltas.forEach((u, i) => cajas.push({ u, x: x0 + (i % ancho), y: 0, z: zFrente + Math.floor(i / ancho) * 1.3, dx: 1, dz: FONDO, h: 0.28, nivel: 0 }));
    const filas = Math.ceil(sueltas.length / ancho);
    const z1 = filas ? zFrente + (filas - 1) * 1.3 + FONDO : (racks.length - 1) * PASO + FONDO;
    pisos.push({ texto: `ZONA ${zona}`, x0: x0 - 0.6, x1: x0 + ancho + 0.6, z0: -0.6, z1: z1 + 0.6 });
    x0 += ancho + 3;
  }
  let max = { x: 1, z: 1 }, min = { x: 0, z: 0 };
  for (const p of pisos) {
    max = { x: Math.max(max.x, p.x1), z: Math.max(max.z, p.z1) };
    min = { x: Math.min(min.x, p.x0), z: Math.min(min.z, p.z0) };
  }
  const centro = { x: (min.x + max.x) / 2, y: alto / 2, z: (min.z + max.z) / 2 };
  const radio = Math.hypot(max.x - min.x, alto, max.z - min.z) / 2;
  return { cajas, pisos, rotulos, huellas, niveles, centro, radio };
}

type Rgb = [number, number, number];
const mezcla = (a: Rgb, b: Rgb, t: number): Rgb => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const css = (c: Rgb, sombra = 1, alfa = 1) => `rgba(${c.map((v) => Math.min(255, Math.round(v * sombra))).join(',')},${alfa})`;
/** Colores del lienzo por tema (el canvas no lee variables de CSS). Más piezas = más contraste con el fondo. */
const PALETAS = {
  claro: { poco: [214, 218, 242] as Rgb, mucho: [46, 43, 95] as Rgb, ember: [242, 98, 42] as Rgb, vacio: [244, 244, 249] as Rgb, piso: '#f8f8fb', pisoLinea: '#c9cbd9', zona: '#55546b', rotulo: '#62617a', elegida: '#17162b', hallada: '#b53a09', vaciaLinea: 'rgba(23,22,43,.5)', borde: 0.55, escritorio: 'rgba(242,98,42,.14)', escritorioLinea: 'rgba(181,58,9,.5)', referencia: 'rgba(23,22,43,.05)' },
  oscuro: { poco: [58, 56, 112] as Rgb, mucho: [154, 166, 224] as Rgb, ember: [255, 106, 31] as Rgb, vacio: [36, 35, 43] as Rgb, piso: '#161514', pisoLinea: '#34322f', zona: '#a8a29a', rotulo: '#8a837b', elegida: '#f5f2ee', hallada: '#ffd3a8', vaciaLinea: 'rgba(245,242,238,.45)', borde: 1.35, escritorio: 'rgba(255,106,31,.16)', escritorioLinea: 'rgba(255,161,74,.55)', referencia: 'rgba(245,242,238,.05)' },
};

function dentro(p: Punto, poli: Punto[]) {
  let d = false;
  for (let i = 0, j = poli.length - 1; i < poli.length; j = i++) {
    const [xi, yi] = poli[i], [xj, yj] = poli[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) d = !d;
  }
  return d;
}

const CAMARA = { yaw: 0.62, pitch: 0.5, zoom: 1, px: 0, py: 0 };

export default function Bodega3D({ sucursal }: { sucursal: Sucursal }) {
  const [ubis, setUbis] = useState<Ubicacion[] | null>(null);
  const [plantas, setPlantas] = useState<PlantaPlano[] | null>(null);
  const [error, setError] = useState('');
  const [sel, setSel] = useState<number | null>(null);
  const [nivel, setNivel] = useState(0);
  /** Planta a la vista; '' = toda la bodega. En teléfono se abre en la primera planta. */
  const [planta, setPlanta] = useState('');
  const [q, setQ] = useState('');
  const [halladas, setHalladas] = useState<Set<number> | null>(null);
  const [sobre, setSobre] = useState<{ u: Ubicacion; x: number; y: number } | null>(null);

  useEffect(() => {
    api.ubicaciones(sucursal.id, false).then(setUbis, (e: Error) => setError(e.message));
    // Sin croquis (o si no se pudo leer) la bodega se arma por zona y rack.
    api.plano(sucursal.id).then((p) => {
      setPlantas(p.plantas);
      const dibujadas = p.plantas.filter((x) => x.elementos.length);
      if (dibujadas.length > 1 && window.matchMedia('(max-width: 700px)').matches) setPlanta(dibujadas[0].codigo);
    }, () => setPlantas([]));
  }, [sucursal.id]);

  const modelo = useMemo(() => armar(ubis ?? [], plantas ?? [], planta), [ubis, plantas, planta]);
  // Si lo elegido o lo encontrado está en otra planta, la vista va hacia allá.
  useEffect(() => {
    if (!planta) return;
    const aLaVista = (id: number) => modelo.cajas.some((c) => c.u.id === id);
    if (sel !== null && !aLaVista(sel)) {
      const zona = ubis?.find((u) => u.id === sel)?.zona;
      setPlanta(zona !== planta && plantas?.some((p) => p.codigo === zona && p.elementos.length) ? zona! : '');
    } else if (halladas?.size && ![...halladas].some(aLaVista)) setPlanta('');
  }, [sel, halladas, planta, modelo, ubis, plantas]);
  const maxPiezas = useMemo(() => Math.max(1, ...(ubis ?? []).map((u) => u.piezas)), [ubis]);

  // Búsqueda: por código de ubicación (aquí mismo) y por producto o SKU (en el servidor).
  useEffect(() => {
    const texto = q.trim();
    if (!texto) return setHalladas(null);
    let vivo = true;
    const t = setTimeout(async () => {
      const ids = new Set((ubis ?? []).filter((u) => u.codigo.includes(texto.toUpperCase())).map((u) => u.id));
      try {
        const r = await api.existencias({ branch_id: sucursal.id, q: texto, limit: 200 });
        for (const e of r.items) ids.add(e.ubicacion_id);
      } catch {
        /* queda la coincidencia por código */
      }
      if (vivo) setHalladas(ids);
    }, 300);
    return () => { vivo = false; clearTimeout(t); };
  }, [q, ubis, sucursal.id]);

  /* ── Dibujo ── */
  const lienzo = useRef<HTMLCanvasElement>(null);
  const cam = useRef({ ...CAMARA });
  const pintadas = useRef<{ c: Caja; caras: Punto[][] }[]>([]);
  const estado = useRef({ sel, nivel, halladas, maxPiezas, modelo });
  estado.current = { sel, nivel, halladas, maxPiezas, modelo };
  const cuadro = useRef(0);

  const pintar = useCallback(() => {
    cancelAnimationFrame(cuadro.current);
    cuadro.current = requestAnimationFrame(() => {
      const cv = lienzo.current;
      const ctx = cv?.getContext('2d');
      if (!cv || !ctx) return;
      const pal = PALETAS[document.documentElement.dataset.tema === 'oscuro' ? 'oscuro' : 'claro'];
      const dpr = window.devicePixelRatio || 1;
      const w = cv.clientWidth, h = cv.clientHeight;
      if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
        cv.width = Math.round(w * dpr);
        cv.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      const { sel, nivel, halladas, maxPiezas, modelo } = estado.current;
      const { yaw, pitch, zoom, px, py } = cam.current;
      const cY = Math.cos(yaw), sY = Math.sin(yaw), cP = Math.cos(pitch), sP = Math.sin(pitch);
      // La bodega es más ancha que alta: se ajusta a lo ancho y a lo alto por separado.
      const escala = Math.min(w / (1.95 * modelo.radio), h / (1.2 * modelo.radio)) * zoom;
      const { centro } = modelo;
      /** Mundo → [pantalla x, pantalla y, cercanía a la cámara]. */
      const P = (x: number, y: number, z: number): [number, number, number] => {
        x -= centro.x; y -= centro.y; z -= centro.z;
        const x1 = x * cY + z * sY, z1 = -x * sY + z * cY;
        return [w / 2 + px + x1 * escala, h / 2 + py - (y * cP - z1 * sP) * escala, y * sP + z1 * cP];
      };
      const poli = (pts: Punto[]) => {
        ctx.beginPath();
        pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1])));
        ctx.closePath();
      };
      const p2 = (x: number, y: number, z: number): Punto => { const p = P(x, y, z); return [p[0], p[1]]; };

      // Pisos y rótulos.
      ctx.lineWidth = 1;
      ctx.font = "11px 'JetBrains Mono', ui-monospace, monospace";
      for (const s of modelo.pisos) {
        poli([p2(s.x0, 0, s.z0), p2(s.x1, 0, s.z0), p2(s.x1, 0, s.z1), p2(s.x0, 0, s.z1)]);
        ctx.fillStyle = pal.piso;
        ctx.fill();
        ctx.strokeStyle = pal.pisoLinea;
        ctx.stroke();
        const [tx, ty] = p2(s.x0 + (s.x1 - s.x0) * 0.72, 0, s.z1 + 1.4);
        ctx.fillStyle = pal.zona;
        ctx.textAlign = 'center';
        // Sin salirse del lienzo.
        const mitad = ctx.measureText(s.texto.toUpperCase()).width / 2 + 6;
        ctx.fillText(s.texto.toUpperCase(), Math.min(Math.max(tx, mitad), Math.max(mitad, w - mitad)), ty);
      }
      // Huellas del croquis: estantes sin ubicaciones (punteados) y referencias.
      for (const hu of modelo.huellas) {
        poli([p2(hu.x0, 0, hu.z0), p2(hu.x1, 0, hu.z0), p2(hu.x1, 0, hu.z1), p2(hu.x0, 0, hu.z1)]);
        ctx.setLineDash(hu.tipo === 'sin' ? [4, 3] : []);
        ctx.fillStyle = hu.tipo === 'escritorio' ? pal.escritorio : pal.referencia;
        ctx.fill();
        ctx.strokeStyle = hu.tipo === 'escritorio' ? pal.escritorioLinea : pal.vaciaLinea;
        ctx.stroke();
        ctx.setLineDash([]);
        if (hu.tipo === 'escalera') {
          // Peldaños a lo largo.
          const aLoAncho = hu.x1 - hu.x0 >= hu.z1 - hu.z0, n = Math.max(3, Math.round((aLoAncho ? hu.x1 - hu.x0 : hu.z1 - hu.z0) / 0.55));
          ctx.globalAlpha = 0.5;
          for (let i = 1; i < n; i++) {
            const t = i / n;
            const a = aLoAncho ? p2(hu.x0 + (hu.x1 - hu.x0) * t, 0, hu.z0) : p2(hu.x0, 0, hu.z0 + (hu.z1 - hu.z0) * t);
            const b = aLoAncho ? p2(hu.x0 + (hu.x1 - hu.x0) * t, 0, hu.z1) : p2(hu.x1, 0, hu.z0 + (hu.z1 - hu.z0) * t);
            ctx.beginPath(); ctx.moveTo(a[0], a[1]); ctx.lineTo(b[0], b[1]); ctx.stroke();
          }
          ctx.globalAlpha = 1;
        }
        const [tx, ty] = p2((hu.x0 + hu.x1) / 2, 0, (hu.z0 + hu.z1) / 2);
        ctx.fillStyle = hu.tipo === 'sin' ? pal.zona : pal.rotulo;
        ctx.textAlign = 'center';
        ctx.fillText(hu.tipo === 'sin' ? hu.texto : hu.texto.toUpperCase(), tx, ty + 4);
      }
      ctx.fillStyle = pal.rotulo;
      // El rótulo del rack va del lado desde el que se mira.
      for (const r of modelo.rotulos) {
        if (r.encima) continue;
        const [tx, ty] = p2(r.x, 0, r.z);
        ctx.textAlign = 'right';
        ctx.fillText(r.texto.toUpperCase(), tx - 4, ty + 4);
      }

      // Cajas, de la más lejana a la más cercana.
      const visibles = modelo.cajas
        .filter((c) => !nivel || c.nivel === 0 || c.nivel === nivel)
        .map((c) => ({ c, prof: P(c.x + c.dx / 2, c.y + c.h / 2, c.z + c.dz / 2)[2] }))
        .sort((a, b) => a.prof - b.prof);
      const lista: { c: Caja; caras: Punto[][] }[] = [];
      for (const { c } of visibles) {
        const x0 = c.x + HOLGURA, x1 = c.x + c.dx - HOLGURA, y0 = c.y, y1 = c.y + c.h - HOLGURA, z0 = c.z + HOLGURA, z1 = c.z + c.dz - HOLGURA;
        const xc = sY < 0 ? x1 : x0; // cara lateral que da a la cámara
        const zc = cY > 0 ? z1 : z0;
        const caras: Punto[][] = [
          [p2(xc, y0, z0), p2(xc, y0, z1), p2(xc, y1, z1), p2(xc, y1, z0)],
          [p2(x0, y0, zc), p2(x1, y0, zc), p2(x1, y1, zc), p2(x0, y1, zc)],
          [p2(x0, y1, z0), p2(x1, y1, z0), p2(x1, y1, z1), p2(x0, y1, z1)],
        ];
        const elegida = c.u.id === sel;
        const hallada = halladas?.has(c.u.id);
        const color = elegida || hallada ? pal.ember : c.u.piezas > 0 ? mezcla(pal.poco, pal.mucho, Math.sqrt(c.u.piezas / maxPiezas)) : pal.vacio;
        const vacia = !(c.u.piezas > 0) && !elegida && !hallada;
        ctx.globalAlpha = (halladas && !hallada && !elegida ? 0.22 : 1) * (c.u.activa ? 1 : 0.45) * (vacia ? 0.34 : 1);
        ctx.setLineDash(c.u.activa ? [] : [3, 3]);
        ctx.lineWidth = elegida ? 2 : 1;
        ctx.strokeStyle = elegida ? pal.elegida : hallada ? pal.hallada : vacia ? pal.vaciaLinea : css(color, pal.borde);
        [0.74, 0.87, 1].forEach((sombra, i) => {
          poli(caras[i]);
          ctx.fillStyle = css(vacia ? pal.vacio : color, vacia ? 0.9 + i * 0.05 : sombra);
          ctx.fill();
          ctx.stroke();
        });
        lista.push({ c, caras });
      }
      ctx.globalAlpha = 1;
      ctx.setLineDash([]);
      // El código de cada estante, encima de él y siempre legible.
      ctx.font = "500 12px 'JetBrains Mono', ui-monospace, monospace";
      ctx.textAlign = 'center';
      ctx.lineJoin = 'round';
      for (const r of modelo.rotulos) {
        if (!r.encima) continue;
        const [tx, ty] = p2(r.x, nivel ? nivel * ALTO_ESTANTE + 0.3 : r.y, r.z);
        ctx.lineWidth = 4;
        ctx.strokeStyle = pal.piso;
        ctx.strokeText(r.texto, tx, ty);
        ctx.fillStyle = pal.elegida;
        ctx.fillText(r.texto, tx, ty);
      }
      pintadas.current = lista;
    });
  }, []);

  const tema = useTema();
  useEffect(pintar, [pintar, ubis, plantas, planta, sel, nivel, halladas, tema]);
  useEffect(() => {
    const cv = lienzo.current;
    if (!cv) return;
    const ro = new ResizeObserver(pintar);
    ro.observe(cv);
    // La rueda acerca y aleja (no pasivo para que no se mueva la página).
    const rueda = (e: WheelEvent) => {
      e.preventDefault();
      acercar(Math.exp(-e.deltaY * 0.0015));
    };
    cv.addEventListener('wheel', rueda, { passive: false });
    document.fonts?.ready.then(pintar);
    return () => { ro.disconnect(); cv.removeEventListener('wheel', rueda); cancelAnimationFrame(cuadro.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pintar, ubis === null || plantas === null]);

  const acercar = (f: number) => {
    cam.current.zoom = Math.min(10, Math.max(0.4, cam.current.zoom * f));
    pintar();
  };
  const girar = (d: number) => { cam.current.yaw += d; pintar(); };
  const restablecer = () => { cam.current = { ...CAMARA }; pintar(); };

  const cajaEn = (x: number, y: number) => {
    for (let i = pintadas.current.length - 1; i >= 0; i--)
      if (pintadas.current[i].caras.some((cara) => dentro([x, y], cara))) return pintadas.current[i].c;
    return null;
  };

  // Un dedo o el ratón gira; con Mayús o dos dedos se desplaza; pellizco acerca.
  const dedos = useRef(new Map<number, Punto>());
  const gesto = useRef({ movido: false, dist: 0, medio: [0, 0] as Punto });
  const local = (e: React.PointerEvent): Punto => {
    const r = lienzo.current!.getBoundingClientRect();
    return [e.clientX - r.left, e.clientY - r.top];
  };
  const alBajar = (e: React.PointerEvent) => {
    lienzo.current!.setPointerCapture(e.pointerId);
    dedos.current.set(e.pointerId, local(e));
    gesto.current.movido = dedos.current.size > 1;
    if (dedos.current.size === 2) {
      const [a, b] = [...dedos.current.values()];
      gesto.current.dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      gesto.current.medio = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
    }
    setSobre(null);
  };
  const alMover = (e: React.PointerEvent) => {
    const p = local(e);
    const antes = dedos.current.get(e.pointerId);
    if (!antes) {
      if (e.pointerType !== 'mouse') return;
      const c = cajaEn(p[0], p[1]);
      setSobre((s) => (c ? (s?.u.id === c.u.id && Math.abs(s.x - p[0]) < 6 && Math.abs(s.y - p[1]) < 6 ? s : { u: c.u, x: p[0], y: p[1] }) : null));
      return;
    }
    dedos.current.set(e.pointerId, p);
    const dx = p[0] - antes[0], dy = p[1] - antes[1];
    if (dedos.current.size === 2) {
      const [a, b] = [...dedos.current.values()];
      const dist = Math.hypot(a[0] - b[0], a[1] - b[1]);
      const medio: Punto = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
      if (gesto.current.dist) cam.current.zoom = Math.min(10, Math.max(0.4, (cam.current.zoom * dist) / gesto.current.dist));
      cam.current.px += medio[0] - gesto.current.medio[0];
      cam.current.py += medio[1] - gesto.current.medio[1];
      gesto.current.dist = dist;
      gesto.current.medio = medio;
    } else if (e.shiftKey || e.buttons === 2 || e.buttons === 4) {
      cam.current.px += dx;
      cam.current.py += dy;
    } else {
      cam.current.yaw += dx * 0.008;
      cam.current.pitch = Math.min(1.45, Math.max(0.12, cam.current.pitch + dy * 0.006));
    }
    if (Math.abs(dx) + Math.abs(dy) > 2) gesto.current.movido = true;
    pintar();
  };
  const alSubir = (e: React.PointerEvent) => {
    const estaba = dedos.current.delete(e.pointerId);
    if (estaba && !gesto.current.movido && e.type === 'pointerup') {
      const p = local(e);
      setSel(cajaEn(p[0], p[1])?.u.id ?? null);
    }
  };
  const tecla = (e: React.KeyboardEvent) => {
    const m: Record<string, () => void> = {
      ArrowLeft: () => girar(-0.15), ArrowRight: () => girar(0.15),
      ArrowUp: () => { cam.current.pitch = Math.min(1.45, cam.current.pitch + 0.1); pintar(); },
      ArrowDown: () => { cam.current.pitch = Math.max(0.12, cam.current.pitch - 0.1); pintar(); },
      '+': () => acercar(1.2), '-': () => acercar(1 / 1.2), '0': restablecer,
    };
    if (m[e.key]) { e.preventDefault(); m[e.key](); }
  };

  const elegida = ubis?.find((u) => u.id === sel) ?? null;
  const total = ubis?.length ?? 0;
  const ocupadas = ubis?.filter((u) => u.piezas > 0).length ?? 0;
  const piezas = ubis?.reduce((s, u) => s + u.piezas, 0) ?? 0;

  if (error) return <Card><p className="err" role="alert">{error}</p></Card>;
  const dibujadas = (plantas ?? []).filter((p) => p.elementos.length);
  const conCroquis = dibujadas.length > 0;
  const elegirPlanta = (c: string) => { setPlanta(c); setNivel(0); cam.current = { ...CAMARA }; };
  if (!ubis || !plantas) return <Card><p className="empty">Cargando la bodega…</p></Card>;
  if (!total && !conCroquis)
    return (
      <Card>
        <p className="empty">Esta sucursal todavía no tiene ubicaciones. Dibuja el croquis en <a className="enlace" href="#/plano">Plano</a> y créalas en <a className="enlace" href="#/ubicaciones">Ubicaciones</a>; aquí verás la bodega armada.</p>
      </Card>
    );

  return (
    <>
      <div className="kpis">
        <div className="kpi"><span>Ubicaciones</span><b>{num(total)}</b></div>
        <div className="kpi"><span>Ocupadas</span><b className="indigo">{num(ocupadas)}<small>{total ? Math.round((ocupadas / total) * 100) : 0}%</small></b></div>
        <div className="kpi"><span>Piezas acomodadas</span><b>{num(piezas)}</b></div>
      </div>
      <Card
        right={
          <>
            <label className="field">
              <span className="sr">Buscar</span>
              <div className="con-camara">
                <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Producto, SKU o ubicación" />
                <BotonCamara onCodigo={setQ} titulo="Buscar por código" />
              </div>
            </label>
            <label className="field">
              <span className="sr">Ubicación</span>
              <select aria-label="Ubicación" value={sel ?? ''} onChange={(e) => setSel(e.target.value ? Number(e.target.value) : null)}>
                <option value="">Ir a una ubicación…</option>
                {ubis.map((u) => <option key={u.id} value={u.id}>{u.codigo}{u.piezas ? ` · ${num(u.piezas)}` : ''}</option>)}
              </select>
            </label>
          </>
        }
        title="Vista de la bodega"
      >
        {halladas && (
          <p className={halladas.size ? 'info' : 'err'} role="status">
            {halladas.size
              ? `«${q.trim()}» está en ${halladas.size} ${halladas.size === 1 ? 'ubicación, marcada' : 'ubicaciones, marcadas'} en naranja.`
              : `Nada acomodado coincide con «${q.trim()}».`}
          </p>
        )}
        <p className="muted note">
          {conCroquis
            ? <>Armada sobre el croquis del <a className="enlace" href="#/plano">Plano</a>: cada estante en su lugar. Los punteados todavía no tienen ubicaciones.</>
            : <>Sin croquis, los racks se acomodan en fila. Dibuja el <a className="enlace" href="#/plano">Plano</a> para ver cada estante en su lugar.</>}
        </p>
        <div className="b3d">
          <div className="b3d-lienzo">
            <canvas
              ref={lienzo} tabIndex={0} role="img"
              aria-label={`Bodega en 3D: ${total} ubicaciones, ${ocupadas} ocupadas. Usa la lista «Ubicación» para elegir una.`}
              onPointerDown={alBajar} onPointerMove={alMover} onPointerUp={alSubir} onPointerCancel={alSubir}
              onPointerLeave={() => setSobre(null)} onKeyDown={tecla} onContextMenu={(e) => e.preventDefault()}
            />
            {sobre && (
              <div className="b3d-globo" style={{ left: sobre.x, top: sobre.y }}>
                <b className="mono">{sobre.u.codigo}</b> {sobre.u.piezas ? `${num(sobre.u.piezas)} piezas` : 'vacía'}
              </div>
            )}
            {dibujadas.length > 1 && (
              <div className="seg b3d-niveles" role="group" aria-label="Planta">
                <button className={planta === '' ? 'on' : ''} aria-pressed={planta === ''} onClick={() => elegirPlanta('')}>Toda</button>
                {dibujadas.map((p) => (
                  <button key={p.codigo} className={planta === p.codigo ? 'on' : ''} aria-pressed={planta === p.codigo} title={p.nombre} onClick={() => elegirPlanta(p.codigo)}>{p.codigo}</button>
                ))}
              </div>
            )}
            {modelo.niveles > 1 && (
              <div className={`seg b3d-niveles${dibujadas.length > 1 ? ' abajo' : ''}`} role="group" aria-label="Nivel">
                <button className={nivel === 0 ? 'on' : ''} aria-pressed={nivel === 0} onClick={() => setNivel(0)}>Todos</button>
                {Array.from({ length: modelo.niveles }, (_, i) => (
                  <button key={i} className={nivel === i + 1 ? 'on' : ''} aria-pressed={nivel === i + 1} onClick={() => setNivel(i + 1)}>N{i + 1}</button>
                ))}
              </div>
            )}
            <div className="b3d-controles">
              <button className="icono" onClick={() => girar(-0.4)} aria-label="Girar a la izquierda" title="Girar"><Icon name="girar" /></button>
              <button className="icono" onClick={() => acercar(1.25)} aria-label="Acercar" title="Acercar"><Icon name="mas" /></button>
              <button className="icono" onClick={() => acercar(0.8)} aria-label="Alejar" title="Alejar"><Icon name="menos" /></button>
              <button className="btn" onClick={restablecer}>Centrar</button>
            </div>
          </div>
          <Detalle key={elegida?.id ?? 0} u={elegida} sucursal={sucursal} />
        </div>
        <div className="legend">
          <span><i className="sw sw-v" /> Vacía</span>
          <span><i className="sw sw-1" /> Pocas piezas</span>
          <span><i className="sw sw-2" /> Muchas piezas</span>
          <span><i className="sw sw-d" /> Elegida o encontrada</span>
          <span className="muted">Arrastra para girar · rueda o pellizco para acercar · Mayús o dos dedos para desplazar</span>
        </div>
      </Card>
    </>
  );
}

/** Qué hay en la ubicación elegida. */
function Detalle({ u, sucursal }: { u: Ubicacion | null; sucursal: Sucursal }) {
  const [items, setItems] = useState<Existencia[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!u || !u.piezas) return;
    api.existencias({ branch_id: sucursal.id, ubicacion_id: u.id, limit: 200 }).then((r) => setItems(r.items), (e: Error) => setError(e.message));
  }, [u, sucursal.id]);

  if (!u) return <aside className="panel hint">Toca una ubicación para ver qué tiene.</aside>;
  const TIPO: Record<string, string> = { RACK: 'Rack', PISO: 'Piso', RECEPCION: 'Recepción' };
  return (
    <aside className="panel" aria-live="polite">
      <div className="panel-head">
        <h3 className="mono b3d-codigo">{u.codigo}</h3>
        {!u.activa && <span className="pill pill-mute">Inactiva</span>}
      </div>
      <dl>
        <dt>Tipo</dt><dd>{TIPO[u.tipo] ?? u.tipo}</dd>
        <dt>Zona</dt><dd>{u.zona}</dd>
        {u.rack && <><dt>Rack</dt><dd>{u.rack}</dd></>}
        {u.nivel && <><dt>Nivel</dt><dd>{u.nivel}</dd></>}
        {u.posicion && <><dt>Posición</dt><dd>{u.posicion}</dd></>}
        <dt>Piezas</dt><dd className="strong">{num(u.piezas)}</dd>
      </dl>
      {error && <p className="err" role="alert">{error}</p>}
      {!u.piezas && <p className="muted">Está vacía.</p>}
      {u.piezas > 0 && !items && !error && <p className="muted">Cargando…</p>}
      {items && (
        <ul className="b3d-contenido">
          {items.map((e) => (
            <li key={e.variant_id}>
              <span>{e.nombre}<small className="mono muted">{e.sku ?? ''}</small></span>
              <b className="mono">{num(e.cantidad)}</b>
            </li>
          ))}
        </ul>
      )}
    </aside>
  );
}
