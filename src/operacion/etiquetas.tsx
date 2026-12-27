import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { BotonCamara } from './camara';
import { api, type EtiquetaVista, type ProductoInventario, type Sucursal, type Ubicacion } from '../api/wms';
import { K_ETIQUETAR } from './productos';
import { COPIAS_MAX, K_DISENO } from './etiquetar';
import { useSesion } from './sesion';
import { Card } from '../components/ui';
import { barras } from './code128';
import { AGENTE, agente, COLA_VALIDA, guardarImpresora, leerImpresora, type Impresora } from './impresora';
import { descripcion, EtiquetaNoCabe, LIMITES, normalizar, paraBarras, zplAlineacion, zplGuardar, zplLote, zplPrueba, type Papel } from './zpl';

/**
 * Etiquetas propias del WMS: de producto (nombre, talla, color y código de
 * barras) y de ubicación. No llevan precio ni usan el módulo de etiquetas de
 * Atlas ONE, así que las imprime cualquier rol de bodega. Salen en ZPL directo
 * a la Zebra por el Agente de Impresión de Atlas ONE, o por la impresión del
 * navegador; la impresora y el rollo se configuran por computadora.
 */
/** Topes del módulo de etiquetas de Atlas ONE. */
const MAX_ATLAS = 500;
const COPIAS_ATLAS = COPIAS_MAX;
type Diseno = 'bodega' | 'atlas';

/** La etiqueta de Atlas ONE tal como él la compone: mismos elementos que su ZPL. */
function EtiquetaAtlas({ v }: { v: EtiquetaVista }) {
  return (
    <svg className="etiqueta et-atlas" viewBox={`0 0 ${v.width} ${v.height}`} role="img" aria-label="Etiqueta de Atlas ONE">
      {v.elements.map((el, i) => {
        if (el.type === 'text') {
          const derecha = el.align === 'R' && el.width != null;
          return <text key={i} x={derecha ? el.x + el.width! : el.x} y={el.y + el.height * 0.8} fontSize={el.height} textAnchor={derecha ? 'end' : 'start'}>{el.text}</text>;
        }
        const m = Math.max(1, el.module_width);
        const rects: [number, number][] = [];
        for (let k = 0, ini = -1; k <= el.bits.length; k++) {
          const barra = el.bits[k] === '1';
          if (barra && ini < 0) ini = k;
          if (!barra && ini >= 0) { rects.push([ini, k - ini]); ini = -1; }
        }
        return (
          <g key={i}>
            {rects.map(([x, w]) => <rect key={x} x={el.x + x * m} y={el.y} width={w * m} height={el.height} shapeRendering="crispEdges" />)}
            <text x={el.x + (el.bits.length * m) / 2} y={el.y + el.height + 18} fontSize={18} textAnchor="middle">{el.interpretation}</text>
          </g>
        );
      })}
    </svg>
  );
}

const ROLLOS = [[51, 25], [51, 51], [76, 51], [100, 50], [100, 150]] as const;
const MAX = 1000;
const num = (n: number) => n.toLocaleString('es-MX');

interface Etiqueta { clave: string; titulo: string; detalle: string; codigo: string; grande?: boolean; marca?: string; sku?: string }

function Barras({ codigo }: { codigo: string }) {
  const b = useMemo(() => {
    try {
      return barras(codigo);
    } catch {
      return null;
    }
  }, [codigo]);
  if (!b) return <span className="et-sin">Sin código imprimible</span>;
  // 10 módulos de silencio a cada lado.
  return (
    <svg className="et-barras" viewBox={`-10 0 ${b.ancho + 20} 10`} preserveAspectRatio="none" shapeRendering="crispEdges" role="img" aria-label={`Código de barras ${codigo}`}>
      {b.rects.map(([x, w]) => <rect key={x} x={x} y={0} width={w} height={10} />)}
    </svg>
  );
}

function Hoja({ e, papel }: { e: Etiqueta; papel: Papel }) {
  return (
    <div className={`etiqueta${e.grande ? ' et-ubicacion' : ''}`}>
      {e.marca && <b className="et-marca">{e.marca}</b>}
      {/* Como en el papel: el código de la ubicación en un renglón, tan grande como quepa. */}
      <b className="et-titulo" style={e.grande ? { fontSize: `min(calc(var(--et-h) * 0.26), calc((var(--et-w) - 4mm) / ${Math.max(e.titulo.length, 4) * 0.62}))`, whiteSpace: 'nowrap', display: 'block' } : undefined}>{e.titulo}</b>
      {e.detalle && <span className="et-detalle">{e.detalle}</span>}
      <Barras codigo={paraBarras(e, papel)} />
      {e.sku && e.sku !== e.codigo ? <span className="et-codigo et-pie"><span>{e.codigo}</span><span>{e.sku}</span></span> : <span className="et-codigo">{e.codigo}</span>}
    </div>
  );
}

/** Lo que manda el Plano («Imprimir etiquetas del estante»): «P01|E04». */
export const K_ETIQUETAR_ESTANTE = 'wms_etiquetar_estante';

export function Etiquetas({ sucursal }: { sucursal: Sucursal }) {
  const [delPlano] = useState(() => sessionStorage.getItem(K_ETIQUETAR_ESTANTE) ?? '');
  useEffect(() => { sessionStorage.removeItem(K_ETIQUETAR_ESTANTE); }, []);
  const [tipo, setTipo] = useState<'productos' | 'ubicaciones'>(delPlano ? 'ubicaciones' : 'productos');
  const [imp, setImp] = useState<Impresora>(leerImpresora);
  const [configurando, setConfigurando] = useState(false);
  const [estado, setEstado] = useState<{ tono: 'ok' | 'err'; texto: string } | null>(null);
  const [imprimiendo, setImprimiendo] = useState(false);
  const tam = { w: imp.papel.ancho_mm, h: imp.papel.alto_mm, nombre: `${imp.papel.ancho_mm} × ${imp.papel.alto_mm} mm` };
  const [productos, setProductos] = useState<{ p: ProductoInventario; copias: string }[]>(() => {
    // Lo que mandó la pantalla de Productos («Imprimir etiquetas»).
    try {
      const l = JSON.parse(sessionStorage.getItem(K_ETIQUETAR) ?? '[]') as ProductoInventario[];
      sessionStorage.removeItem(K_ETIQUETAR);
      return l.map((p) => ({ p, copias: String(Math.min(Math.max(Math.floor(p.existencia), 1), COPIAS_ATLAS)) }));
    } catch {
      return [];
    }
  });
  const { sesion } = useSesion();
  // Atlas ONE no le abre su módulo de etiquetas (con precio) al bodeguero.
  const puedeAtlas = sesion?.usuario.role !== 'BODEGUERO';
  const [diseno, setDisenoRaw] = useState<Diseno>(() => (puedeAtlas && localStorage.getItem(K_DISENO) !== 'bodega' ? 'atlas' : 'bodega'));
  const setDiseno = (d: Diseno) => { setDisenoRaw(d); localStorage.setItem(K_DISENO, d); };
  const atlasOn = tipo === 'productos' && diseno === 'atlas';
  const [vistas, setVistas] = useState<Record<string, EtiquetaVista | string>>({});
  const papelClave = JSON.stringify(imp.papel);
  const idsClave = productos.map((x) => x.p.variant_id).join(',');
  useEffect(() => {
    if (!atlasOn || !idsClave) return;
    let vivo = true;
    setVistas({});
    for (const id of idsClave.split(',').slice(0, 40))
      api.etiquetaVista(id, JSON.parse(papelClave)).then(
        (v) => vivo && setVistas((m) => ({ ...m, [id]: v })),
        (e: Error) => vivo && setVistas((m) => ({ ...m, [id]: e.message })),
      );
    return () => { vivo = false; };
  }, [atlasOn, idsClave, papelClave]);
  const copiasDe = (c: string, tope: number) => Math.min(Math.max(Math.floor(Number(c)) || 0, 0), tope);
  const lote = productos.map(({ p, copias }) => ({ p, n: copiasDe(copias, COPIAS_ATLAS), v: vistas[p.variant_id] })).filter((x) => x.n > 0);
  const totalAtlas = lote.reduce((s, x) => s + x.n, 0);
  const [ubis, setUbis] = useState<Ubicacion[]>([]);
  const [alcance, setAlcance] = useState(delPlano);

  useEffect(() => {
    api.ubicaciones(sucursal.id, true).then(setUbis, () => {});
  }, [sucursal.id]);

  const zonas = useMemo(() => {
    const cmp = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
    return [...new Set(ubis.map((u) => u.zona))].sort(cmp).map((z) => ({ zona: z, racks: [...new Set(ubis.filter((u) => u.zona === z && u.rack).map((u) => u.rack!))].sort(cmp) }));
  }, [ubis]);

  const etiquetas = useMemo<Etiqueta[]>(() => {
    if (tipo === 'ubicaciones') {
      if (alcance === '') return [];
      const [zona, rack] = alcance === '*' ? [] : alcance.split('|');
      return ubis
        .filter((u) => (!zona || u.zona === zona) && (!rack || u.rack === rack))
        .map((u) => ({ clave: `u${u.id}`, titulo: u.codigo, detalle: sucursal.nombre, codigo: u.codigo, grande: true }));
    }
    return productos.flatMap(({ p, copias }) => {
      const e = { marca: p.marca ?? '', titulo: p.producto ?? p.nombre, detalle: [p.talla && `Talla ${p.talla}`, p.color].filter(Boolean).join(' · '), codigo: p.barcode || p.sku || '', sku: p.sku ?? '' };
      return Array.from({ length: Math.min(Math.max(Math.floor(Number(copias)) || 0, 0), MAX) }, (_, i) => ({ ...e, clave: `${p.variant_id}-${i}` }));
    });
  }, [tipo, alcance, ubis, productos, sucursal.nombre]);
  const sinCodigo = tipo === 'productos' ? productos.filter(({ p }) => !p.barcode && !p.sku) : [];
  const total = atlasOn ? totalAtlas : etiquetas.length;
  const demasiadas = atlasOn ? totalAtlas > MAX_ATLAS : etiquetas.length > MAX;

  const imprimir = async () => {
    setEstado(null);
    if (imp.modo === 'navegador') return window.print();
    if (!imp.cola) { setConfigurando(true); return setEstado({ tono: 'err', texto: 'Elige la impresora de etiquetas de esta computadora.' }); }
    setImprimiendo(true);
    try {
      if (atlasOn) {
        const r = await api.etiquetasAtlas(lote.map((x) => ({ variant_id: x.p.variant_id, copias: x.n })), imp.papel);
        if (!r.etiquetas) throw new Error(`Atlas ONE no pudo componer ninguna etiqueta: ${r.omitidas.map((o) => `${o.sku || 'producto'} (${o.motivo.toLowerCase()})`).join(', ')}.`);
        await agente.imprimirBase64(imp.cola, r.content_base64);
        const omit = r.omitidas.length ? ` Sin imprimir: ${r.omitidas.map((o) => `${o.sku || 'producto'} (${o.motivo.toLowerCase()})`).join(', ')}.` : '';
        return setEstado({ tono: r.omitidas.length ? 'err' : 'ok', texto: `${num(r.etiquetas)} ${r.etiquetas === 1 ? 'etiqueta enviada' : 'etiquetas enviadas'} a ${imp.cola}.${omit}` });
      }
      await agente.imprimir(imp.cola, zplLote(etiquetas, imp.papel));
      setEstado({ tono: 'ok', texto: `${num(etiquetas.length)} ${etiquetas.length === 1 ? 'etiqueta enviada' : 'etiquetas enviadas'} a ${imp.cola}.` });
    } catch (e) {
      setEstado({ tono: 'err', texto: (e as Error).message });
    } finally {
      setImprimiendo(false);
    }
  };

  return (
    <>
      <Card
        title="Qué se etiqueta"
        right={
          <div className="seg" role="group" aria-label="Tipo de etiqueta">
            <button className={tipo === 'productos' ? 'on' : ''} aria-pressed={tipo === 'productos'} onClick={() => setTipo('productos')}>Productos</button>
            <button className={tipo === 'ubicaciones' ? 'on' : ''} aria-pressed={tipo === 'ubicaciones'} onClick={() => setTipo('ubicaciones')}>Ubicaciones</button>
          </div>
        }
      >
        {tipo === 'productos' ? (
          <>
            <BuscarProducto
              sucursal={sucursal}
              onElegir={(p) => setProductos((l) => (l.some((x) => x.p.variant_id === p.variant_id) ? l : [...l, { p, copias: '1' }]))}
            />
            <div className="form-row">
              <span className="muted">Diseño</span>
              <div className="seg" role="group" aria-label="Diseño de la etiqueta">
                <button type="button" className={diseno === 'atlas' ? 'on' : ''} aria-pressed={diseno === 'atlas'} disabled={!puedeAtlas} onClick={() => setDiseno('atlas')}>Atlas ONE, con precio</button>
                <button type="button" className={diseno === 'bodega' ? 'on' : ''} aria-pressed={diseno === 'bodega'} onClick={() => setDiseno('bodega')}>Bodega, sin precio</button>
              </div>
              {!puedeAtlas && <span className="muted note">La etiqueta con precio la imprime gerencia, administración o dueño: Atlas ONE no le muestra precios al bodeguero.</span>}
            </div>
            {!productos.length && <p className="empty">{diseno === 'atlas' ? 'Busca los productos que quieres etiquetar. Sale la misma etiqueta que en Atlas ONE: marca, nombre, talla, código de barras y precio.' : 'Busca los productos que quieres etiquetar. La etiqueta lleva nombre, talla, color y código de barras; no lleva precio.'}</p>}
            {productos.length > 0 && (
              <ul className="contados">
                {productos.map(({ p, copias }, i) => {
                  const poner = (c: string) => setProductos((l) => l.map((x, k) => (k === i ? { ...x, copias: c } : x)));
                  return (
                    <li key={p.variant_id}>
                      <span className="contado-nombre">
                        {p.nombre}
                        <small className="mono muted">{[p.talla, p.color, p.barcode || p.sku || 'sin código'].filter(Boolean).join(' · ')}</small>
                      </span>
                      <span className="paso">
                        <input inputMode="numeric" value={copias} onChange={(e) => poner(e.target.value.replace(/\D/g, ''))} aria-label={`Etiquetas de ${p.nombre}`} />
                        {p.existencia > 0 && <button type="button" className="btn" onClick={() => poner(String(Math.floor(p.existencia)))} title="Una por pieza en existencia">× {num(Math.floor(p.existencia))}</button>}
                        <button type="button" className="btn ghost" onClick={() => setProductos((l) => l.filter((_, k) => k !== i))}>Quitar</button>
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
            {sinCodigo.length > 0 && <p className="err" role="alert">Sin código de barras ni SKU en Atlas ONE: {sinCodigo.map(({ p }) => p.nombre).join(', ')}. Su etiqueta saldría sin barras.</p>}
          </>
        ) : (
          <label className="field">
            <span>Ubicaciones</span>
            <select value={alcance} onChange={(e) => setAlcance(e.target.value)}>
              <option value="">Elige cuáles…</option>
              <option value="*">Todas ({ubis.length})</option>
              {zonas.map((z) => (
                <optgroup key={z.zona} label={`Zona ${z.zona}`}>
                  <option value={z.zona}>Zona {z.zona} completa</option>
                  {z.racks.map((r) => <option key={r} value={`${z.zona}|${r}`}>Rack {z.zona}-{r}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
        )}
      </Card>

      <Card
        title="Impresora de etiquetas"
        right={<button className="btn" onClick={() => setConfigurando(!configurando)} aria-expanded={configurando}>{configurando ? 'Cerrar' : 'Configurar'}</button>}
      >
        <p className="muted">
          {imp.modo === 'agente'
            ? (imp.cola ? <>Zebra <b className="mono">{imp.cola}</b> por el Agente de Impresión</> : 'Agente de Impresión: falta elegir la impresora')
            : 'Diálogo de impresión del navegador'}
          {' · '}rollo de {descripcion(imp.papel)}
        </p>
        {configurando && <Configuracion imp={imp} onCambio={(i) => { setImp(i); guardarImpresora(i); }} />}
      </Card>

      <Card
        title={`Vista previa · ${num(total)} ${total === 1 ? 'etiqueta' : 'etiquetas'}`}
        right={
          <>
            <button className="btn primary" disabled={!total || demasiadas || imprimiendo} onClick={imprimir}>
              {imprimiendo ? 'Enviando…' : imp.modo === 'agente' ? 'Imprimir en la Zebra' : 'Imprimir'}
            </button>
          </>
        }
      >
        {demasiadas && <p className="err" role="alert">Son {num(total)} etiquetas; el máximo por impresión es {num(atlasOn ? MAX_ATLAS : MAX)}.</p>}
        {estado && <p className={estado.tono} role={estado.tono === 'err' ? 'alert' : 'status'}>{estado.texto}</p>}
        {!total && <p className="empty">Aquí verás las etiquetas antes de imprimir.</p>}
        {atlasOn && total > 0 && (
          <>
            {imp.modo === 'navegador' && <p className="muted note">En el diálogo de impresión elige la impresora de etiquetas, tamaño de papel {tam.nombre}, sin márgenes y escala 100%.</p>}
            <div className="et-previa" style={{ '--et-w': `${tam.w}mm`, '--et-h': `${tam.h}mm` } as React.CSSProperties}>
              {lote.slice(0, 12).map(({ p, n, v }) => (
                <figure className="et-fig" key={p.variant_id}>
                  {typeof v === 'object' ? <EtiquetaAtlas v={v} /> : <div className="etiqueta et-sin">{v ?? 'Componiendo…'}</div>}
                  <figcaption className="muted">× {num(n)}</figcaption>
                </figure>
              ))}
            </div>
            {lote.some((x) => typeof x.v === 'string') && <p className="err" role="alert">Atlas ONE no puede componer alguna etiqueta (arriba dice por qué); esas no saldrán.</p>}
          </>
        )}
        {!atlasOn && etiquetas.length > 0 && (
          <>
            {imp.modo === 'navegador' && (
              <p className="muted note">
                En el diálogo de impresión elige la impresora de etiquetas, tamaño de papel {tam.nombre}, sin márgenes y escala 100%.
              </p>
            )}
            <div className="et-previa" style={{ '--et-w': `${tam.w}mm`, '--et-h': `${tam.h}mm` } as React.CSSProperties}>
              {etiquetas.slice(0, 12).map((e) => <Hoja key={e.clave} e={e} papel={imp.papel} />)}
            </div>
            {etiquetas.length > 12 && <p className="muted note">Se muestran 12 de {num(etiquetas.length)}.</p>}
          </>
        )}
      </Card>

      {/* Lo que sale a la impresora: fuera de la app, una etiqueta por hoja. */}
      {createPortal(
        <div id="impresion" style={{ '--et-w': `${tam.w}mm`, '--et-h': `${tam.h}mm` } as React.CSSProperties}>
          <style>{`@page { size: ${tam.w}mm ${tam.h}mm; margin: 0; }`}</style>
          {atlasOn
            ? (demasiadas ? [] : lote).flatMap(({ p, n, v }) => (typeof v === 'object' ? Array.from({ length: n }, (_, i) => <EtiquetaAtlas key={`${p.variant_id}-${i}`} v={v} />) : []))
            : (demasiadas ? [] : etiquetas).map((e) => <Hoja key={e.clave} e={e} papel={imp.papel} />)}
        </div>,
        document.body,
      )}
    </>
  );
}

function BuscarProducto({ sucursal, onElegir }: { sucursal: Sucursal; onElegir: (p: ProductoInventario) => void }) {
  const [q, setQ] = useState('');
  const [op, setOp] = useState<ProductoInventario[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    const texto = q.trim();
    if (texto.length < 2) return setOp([]);
    let vivo = true;
    const t = setTimeout(() => {
      api.inventario({ branch_id: sucursal.id, q: texto, todas: 1, limit: 12 }).then(
        (r) => {
          if (!vivo) return;
          // El escáner manda el código completo: si es de un solo producto, entra directo.
          const exacto = r.items.filter((p) => p.barcode === texto);
          if (exacto.length === 1) { onElegir(exacto[0]); setQ(''); return setOp([]); }
          setOp(r.items);
          setError(r.items.length ? '' : `Ningún producto coincide con «${texto}».`);
        },
        (e: Error) => vivo && setError(e.message),
      );
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, sucursal.id]);
  return (
    <div className="linea">
      <label className="field buscador">
        <span>Producto (nombre, SKU o código de barras)</span>
        <div className="con-camara">
          <input value={q} onChange={(e) => { setQ(e.target.value); setError(''); }} placeholder="Escribe o escanea" autoComplete="off" aria-label="Producto a etiquetar" />
          <BotonCamara onCodigo={(c) => { setQ(c); setError(''); }} titulo="Escanear producto" />
        </div>
        {op.length > 0 && (
          <ul className="opciones">
            {op.map((p) => (
              <li key={p.variant_id}>
                <button type="button" onClick={() => { onElegir(p); setQ(''); setOp([]); }}>
                  {[p.nombre, p.talla, p.color].filter(Boolean).join(' · ')} <span className="mono muted">{p.sku ?? ''}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </label>
      {error && <p className="err" role="alert">{error}</p>}
    </div>
  );
}

/** Impresora y rollo de esta computadora, con prueba y calibración. */
function Configuracion({ imp, onCambio }: { imp: Impresora; onCambio: (i: Impresora) => void }) {
  const [conexion, setConexion] = useState<'buscando' | 'si' | 'no'>('buscando');
  const [colas, setColas] = useState<string[]>([]);
  const [aviso, setAviso] = useState<{ tono: 'ok' | 'err'; texto: string } | null>(null);
  const [ocupado, setOcupado] = useState(false);
  // Los campos se escriben como texto y se validan al salir, para poder borrar y teclear.
  const [campos, setCampos] = useState<Record<string, string>>({});
  const p = imp.papel;
  const papel = (cambio: Partial<Papel>) => onCambio({ ...imp, papel: normalizar({ ...p, ...cambio }) });

  const buscar = async () => {
    setConexion('buscando');
    setAviso(null);
    if (!(await agente.disponible())) return setConexion('no');
    setConexion('si');
    setColas([]);
    try {
      setColas(await agente.impresoras());
    } catch (e) {
      setAviso({ tono: 'err', texto: (e as Error).message });
    }
  };
  useEffect(() => {
    if (imp.modo === 'agente') void buscar();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imp.modo]);

  const mandar = async (zpl: () => string, hecho: string) => {
    if (!imp.cola) return setAviso({ tono: 'err', texto: 'Elige primero la impresora.' });
    setOcupado(true);
    setAviso(null);
    try {
      await agente.imprimir(imp.cola, zpl());
      setAviso({ tono: 'ok', texto: hecho });
    } catch (e) {
      setAviso({ tono: 'err', texto: e instanceof EtiquetaNoCabe ? e.message : (e as Error).message });
    } finally {
      setOcupado(false);
    }
  };

  const numero = (clave: keyof Papel, etiqueta: string, ayuda: string, opcional = false) => (
    <label className="field">
      <span>{etiqueta}</span>
      <input
        inputMode="decimal" value={campos[clave] ?? (p[clave] ?? '')} placeholder={opcional ? 'La de la impresora' : undefined} title={ayuda}
        onChange={(e) => setCampos({ ...campos, [clave]: e.target.value.replace(',', '.') })}
        onBlur={() => {
          if (campos[clave] === undefined) return;
          papel({ [clave]: campos[clave] === '' ? (opcional ? null : p[clave]) : Number(campos[clave]) } as Partial<Papel>);
          setCampos(({ [clave]: _, ...resto }) => resto);
        }}
      />
      <small className="muted">{ayuda}</small>
    </label>
  );
  const rollo = ROLLOS.find(([w, h]) => w === p.ancho_mm && h === p.alto_mm);
  const colasVistas = imp.cola && !colas.includes(imp.cola) ? [imp.cola, ...colas] : colas;

  return (
    <div className="pila config-impresora">
      <div className="form-grid">
        <label className="field">
          <span>Cómo se imprime</span>
          <select value={imp.modo} onChange={(e) => onCambio({ ...imp, modo: e.target.value as Impresora['modo'] })}>
            <option value="agente">Directo a la Zebra (Agente de Impresión de Atlas ONE)</option>
            <option value="navegador">Diálogo de impresión del navegador</option>
          </select>
        </label>
        {imp.modo === 'agente' && (
          <label className="field">
            <span>Impresora de etiquetas</span>
            <select value={imp.cola} onChange={(e) => onCambio({ ...imp, cola: COLA_VALIDA.test(e.target.value) ? e.target.value : '' })} disabled={conexion !== 'si' && !imp.cola}>
              <option value="">{conexion === 'buscando' ? 'Buscando impresoras…' : colas.length ? 'Elige la impresora…' : 'Sin impresoras detectadas'}</option>
              {colasVistas.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
        )}
      </div>
      {imp.modo === 'agente' && conexion === 'si' && <p className="ok" role="status">Agente de Impresión conectado · {colas.length} {colas.length === 1 ? 'impresora' : 'impresoras'} en esta computadora.</p>}
      {imp.modo === 'agente' && conexion === 'no' && (
        <div className="err" role="alert">
          No hay conexión con el Agente de Impresión en esta computadora.
          <ol>
            <li>Abre el agente (el mismo que imprime los tickets de Atlas ONE).</li>
            <li>Abre <a className="enlace" href={AGENTE} target="_blank" rel="noreferrer">{AGENTE}</a> una vez y acepta la advertencia del certificado.</li>
            <li>Si el agente ya está abierto, en Chrome permite el <strong>Acceso a la red local</strong> para este sitio (<span className="mono">{location.origin}</span>), en el icono junto a la dirección. Se da por sitio y por computadora: el de Atlas ONE no cuenta para el WMS.</li>
          </ol>
          <button className="btn" onClick={buscar}>Reintentar</button>
        </div>
      )}

      <div className="form-grid">
        <label className="field">
          <span>Rollo</span>
          <select value={rollo ? rollo.join('x') : 'otro'} onChange={(e) => { if (e.target.value !== 'otro') { const [w, h] = e.target.value.split('x').map(Number); papel({ ancho_mm: w, alto_mm: h }); } }}>
            {ROLLOS.map(([w, h]) => <option key={`${w}x${h}`} value={`${w}x${h}`}>{w} × {h} mm</option>)}
            <option value="otro">Otra medida</option>
          </select>
        </label>
        {numero('ancho_mm', 'Ancho (mm)', `De ${LIMITES.ancho[0]} a ${LIMITES.ancho[1]}`)}
        {numero('alto_mm', 'Alto (mm)', `De ${LIMITES.alto[0]} a ${LIMITES.alto[1]}`)}
        {imp.modo === 'agente' && (
          <>
            <label className="field">
              <span>Resolución</span>
              <select value={p.dpi} onChange={(e) => papel({ dpi: Number(e.target.value) as 203 | 300 })}>
                <option value={203}>203 dpi (la más común)</option>
                <option value={300}>300 dpi</option>
              </select>
            </label>
            <label className="field">
              <span>Tipo de rollo</span>
              <select value={p.medio} onChange={(e) => papel({ medio: e.target.value as Papel['medio'] })}>
                <option value="gap">Etiquetas con separación</option>
                <option value="marca">Con marca negra</option>
                <option value="continuo">Continuo</option>
              </select>
            </label>
            {numero('dx', 'Mover a la derecha (puntos)', 'Negativo mueve a la izquierda')}
            {numero('dy', 'Mover hacia abajo (puntos)', 'Negativo mueve hacia arriba')}
            {numero('tono', 'Tono', `De ${LIMITES.tono[0]} a ${LIMITES.tono[1]}; más alto, más oscuro`, true)}
            {numero('velocidad', 'Velocidad', `De ${LIMITES.velocidad[0]} a ${LIMITES.velocidad[1]} pulgadas por segundo`, true)}
          </>
        )}
      </div>

      {imp.modo === 'agente' && (
        <>
          <div className="form-row">
            <button className="btn" disabled={ocupado} onClick={() => mandar(() => zplPrueba(p), 'Etiqueta de prueba enviada.')}>Etiqueta de prueba</button>
            <button className="btn" disabled={ocupado} onClick={() => mandar(() => zplAlineacion(p), 'Etiqueta de alineación enviada: el marco debe salir completo y al borde.')}>Probar alineación</button>
            <button className="btn" disabled={ocupado} onClick={() => window.confirm('Se guardará en la Zebra el tamaño, el tipo de rollo y el desplazamiento. ¿Continuar?') && mandar(() => zplGuardar(p), 'Medidas guardadas en la impresora.')}>Guardar medidas en la Zebra</button>
          </div>
          <p className="muted note">Si el marco de alineación sale cortado o corrido, ajusta el desplazamiento o las medidas y vuelve a probar. Esta configuración se guarda en esta computadora.</p>
        </>
      )}
      {aviso && <p className={aviso.tono} role={aviso.tono === 'err' ? 'alert' : 'status'}>{aviso.texto}</p>}
    </div>
  );
}
