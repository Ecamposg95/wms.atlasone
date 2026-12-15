import { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { BotonCamara } from './camara';
import { api, type ProductoInventario, type Sucursal, type Ubicacion } from '../api/wms';
import { Card } from '../components/ui';
import { barras } from './code128';
import { AGENTE, agente, COLA_VALIDA, comandoColaRaw, guardarImpresora, nombreColaRaw, leerImpresora, type EstadoCola, type Impresora } from './impresora';
import { descripcion, EtiquetaNoCabe, LIMITES, normalizar, zplAlineacion, zplGuardar, zplLote, zplPrueba, type Papel } from './zpl';

/**
 * Etiquetas propias del WMS: de producto (nombre, talla, color y código de
 * barras) y de ubicación. No llevan precio ni usan el módulo de etiquetas de
 * Atlas ONE, así que las imprime cualquier rol de bodega. Salen en ZPL directo
 * a la Zebra por el Agente de Impresión de Atlas ONE, o por la impresión del
 * navegador; la impresora y el rollo se configuran por computadora.
 */
const ROLLOS = [[51, 25], [51, 51], [76, 51], [100, 50], [100, 150]] as const;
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
  const [imp, setImp] = useState<Impresora>(leerImpresora);
  const [configurando, setConfigurando] = useState(false);
  const [estado, setEstado] = useState<{ tono: 'ok' | 'err'; texto: string } | null>(null);
  const [imprimiendo, setImprimiendo] = useState(false);
  const tam = { w: imp.papel.ancho_mm, h: imp.papel.alto_mm, nombre: `${imp.papel.ancho_mm} × ${imp.papel.alto_mm} mm` };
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

  const imprimir = async () => {
    setEstado(null);
    if (imp.modo === 'navegador') return window.print();
    if (!imp.cola) { setConfigurando(true); return setEstado({ tono: 'err', texto: 'Elige la impresora de etiquetas de esta computadora.' }); }
    setImprimiendo(true);
    try {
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
        title={`Vista previa · ${num(etiquetas.length)} ${etiquetas.length === 1 ? 'etiqueta' : 'etiquetas'}`}
        right={
          <>
            <button className="btn primary" disabled={!etiquetas.length || demasiadas || imprimiendo} onClick={imprimir}>
              {imprimiendo ? 'Enviando…' : imp.modo === 'agente' ? 'Imprimir en la Zebra' : 'Imprimir'}
            </button>
          </>
        }
      >
        {demasiadas && <p className="err" role="alert">Son {num(etiquetas.length)} etiquetas; el máximo por impresión es {num(MAX)}.</p>}
        {estado && <p className={estado.tono} role={estado.tono === 'err' ? 'alert' : 'status'}>{estado.texto}</p>}
        {!etiquetas.length && <p className="empty">Aquí verás las etiquetas antes de imprimir.</p>}
        {etiquetas.length > 0 && (
          <>
            {imp.modo === 'navegador' && (
              <p className="muted note">
                En el diálogo de impresión elige la impresora de etiquetas, tamaño de papel {tam.nombre}, sin márgenes y escala 100%.
              </p>
            )}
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

  // ¿La cola elegida es raw? Solo avisa; imprimir sigue permitido.
  const [estadoCola, setEstadoCola] = useState<EstadoCola | null>(null);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    setEstadoCola(null);
    if (imp.modo !== 'agente' || conexion !== 'si' || !imp.cola) return;
    let vigente = true;
    void agente.estadoCola(imp.cola).then((e) => { if (vigente) setEstadoCola(e); });
    return () => { vigente = false; };
  }, [imp.modo, imp.cola, conexion, revision]);

  const colaRaw = nombreColaRaw(colas, imp.cola);
  const crearColaRaw = async () => {
    if (!estadoCola?.uri) return;
    setOcupado(true);
    setAviso(null);
    try {
      const nueva = await agente.crearColaRaw(colaRaw, estadoCola.uri);
      onCambio({ ...imp, cola: nueva });
      setAviso({ tono: 'ok', texto: `Se creó la cola ${nueva} en modo raw y quedó elegida. Imprime la etiqueta de prueba para comprobarla.` });
      setColas(await agente.impresoras().catch(() => colas));
    } catch (e) {
      setAviso({ tono: 'err', texto: (e as Error).message });
    } finally {
      setOcupado(false);
      setRevision((n) => n + 1);
    }
  };

  const reanudar = async () => {
    setOcupado(true);
    setAviso(null);
    try {
      await agente.reanudar(imp.cola);
      setAviso({ tono: 'ok', texto: `La cola ${imp.cola} se reanudó.` });
    } catch (e) {
      setAviso({ tono: 'err', texto: (e as Error).message });
    } finally {
      setOcupado(false);
      setRevision((n) => n + 1);
    }
  };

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
      {imp.modo === 'agente' && conexion === 'si' && estadoCola?.raw === false && (
        <div className="err" role="alert">
          La cola <b className="mono">{imp.cola}</b> no está en modo <i>raw</i>: tiene controlador, y la Zebra puede imprimir el ZPL como texto o no imprimir nada.
          {estadoCola.uri ? (
            <>
              {' '}El agente puede crear una cola raw, <b className="mono">{colaRaw}</b>, con la misma conexión y dejarla elegida. La cola actual no se borra.
              <div style={{ display: 'flex', gap: 8, margin: '6px 0' }}>
                <button className="btn" onClick={crearColaRaw} disabled={ocupado}>{ocupado ? 'Creando la cola…' : 'Crear la cola raw'}</button>
                <button className="btn" onClick={buscar} disabled={ocupado}>Volver a revisar</button>
              </div>
              Si el agente no tiene permiso, quien administra la computadora puede crearla a mano:
            </>
          ) : (
            <> Pide a quien administra la computadora que cree una cola raw con la conexión de la Zebra:</>
          )}
          <pre className="mono" style={{ whiteSpace: 'pre-wrap', wordBreak: 'break-all', margin: '6px 0' }}>{comandoColaRaw(colaRaw, estadoCola.uri)}</pre>
          {!estadoCola.uri && <button className="btn" onClick={buscar}>Volver a revisar</button>}
        </div>
      )}
      {imp.modo === 'agente' && conexion === 'si' && estadoCola?.pausada && (
        <div className="err" role="alert">
          La cola <b className="mono">{imp.cola}</b> está pausada o no acepta trabajos: lo que se mande se queda en espera y no sale ninguna etiqueta. Al reanudarla también sale lo que estaba en espera: revisa antes de volver a mandar.
          <div style={{ marginTop: 6 }}>
            <button className="btn" onClick={reanudar} disabled={ocupado}>{ocupado ? 'Reanudando…' : 'Reanudar'}</button>
          </div>
        </div>
      )}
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
