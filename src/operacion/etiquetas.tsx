import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { api, type ProductoInventario, type Sucursal, type Ubicacion } from '../api/wms';
import { Card } from '../components/ui';
import { barras } from './code128';

/**
 * Etiquetas propias del WMS: de producto (nombre, talla, color y código de
 * barras) y de ubicación. No llevan precio ni usan el módulo de etiquetas de
 * Atlas ONE, así que las imprime cualquier rol de bodega. Salen por la
 * impresión del navegador, con la hoja del tamaño de la etiqueta.
 */
const TAMANOS = [
  { id: '51x25', nombre: '51 × 25 mm', w: 51, h: 25 },
  { id: '76x51', nombre: '76 × 51 mm', w: 76, h: 51 },
  { id: '100x50', nombre: '100 × 50 mm', w: 100, h: 50 },
] as const;
const MAX = 1000;
const num = (n: number) => n.toLocaleString('es-MX');

interface Etiqueta { clave: string; titulo: string; detalle: string; codigo: string; grande?: boolean }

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

function Hoja({ e }: { e: Etiqueta }) {
  return (
    <div className={`etiqueta${e.grande ? ' et-ubicacion' : ''}`}>
      <b className="et-titulo">{e.titulo}</b>
      {e.detalle && <span className="et-detalle">{e.detalle}</span>}
      <Barras codigo={e.codigo} />
      <span className="et-codigo">{e.codigo}</span>
    </div>
  );
}

export function Etiquetas({ sucursal }: { sucursal: Sucursal }) {
  const [tipo, setTipo] = useState<'productos' | 'ubicaciones'>('productos');
  const [tam, setTam] = useState<(typeof TAMANOS)[number]>(TAMANOS[0]);
  const [productos, setProductos] = useState<{ p: ProductoInventario; copias: string }[]>([]);
  const [ubis, setUbis] = useState<Ubicacion[]>([]);
  const [alcance, setAlcance] = useState('');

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
      const e = { titulo: p.nombre, detalle: [p.talla && `Talla ${p.talla}`, p.color].filter(Boolean).join(' · '), codigo: p.barcode || p.sku || '' };
      return Array.from({ length: Math.min(Math.max(Math.floor(Number(copias)) || 0, 0), MAX) }, (_, i) => ({ ...e, clave: `${p.variant_id}-${i}` }));
    });
  }, [tipo, alcance, ubis, productos, sucursal.nombre]);
  const sinCodigo = tipo === 'productos' ? productos.filter(({ p }) => !p.barcode && !p.sku) : [];
  const demasiadas = etiquetas.length > MAX;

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
            {!productos.length && <p className="empty">Busca los productos que quieres etiquetar. La etiqueta lleva nombre, talla, color y código de barras; no lleva precio.</p>}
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
        title={`Vista previa · ${num(etiquetas.length)} ${etiquetas.length === 1 ? 'etiqueta' : 'etiquetas'}`}
        right={
          <>
            <label className="field">
              <span className="sr">Tamaño</span>
              <select aria-label="Tamaño" value={tam.id} onChange={(e) => setTam(TAMANOS.find((t) => t.id === e.target.value)!)}>
                {TAMANOS.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
              </select>
            </label>
            <button className="btn primary" disabled={!etiquetas.length || demasiadas} onClick={() => window.print()}>Imprimir</button>
          </>
        }
      >
        {demasiadas && <p className="err" role="alert">Son {num(etiquetas.length)} etiquetas; el máximo por impresión es {num(MAX)}.</p>}
        {!etiquetas.length && <p className="empty">Aquí verás las etiquetas antes de imprimir.</p>}
        {etiquetas.length > 0 && (
          <>
            <p className="muted note">
              En el diálogo de impresión elige la impresora de etiquetas, tamaño de papel {tam.nombre}, sin márgenes y escala 100%.
            </p>
            <div className="et-previa" style={{ '--et-w': `${tam.w}mm`, '--et-h': `${tam.h}mm` } as React.CSSProperties}>
              {etiquetas.slice(0, 12).map((e) => <Hoja key={e.clave} e={e} />)}
            </div>
            {etiquetas.length > 12 && <p className="muted note">Se muestran 12 de {num(etiquetas.length)}.</p>}
          </>
        )}
      </Card>

      {/* Lo que sale a la impresora: fuera de la app, una etiqueta por hoja. */}
      {createPortal(
        <div id="impresion" style={{ '--et-w': `${tam.w}mm`, '--et-h': `${tam.h}mm` } as React.CSSProperties}>
          <style>{`@page { size: ${tam.w}mm ${tam.h}mm; margin: 0; }`}</style>
          {(demasiadas ? [] : etiquetas).map((e) => <Hoja key={e.clave} e={e} />)}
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
        <input value={q} onChange={(e) => { setQ(e.target.value); setError(''); }} placeholder="Escribe o escanea" autoComplete="off" aria-label="Producto a etiquetar" />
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
