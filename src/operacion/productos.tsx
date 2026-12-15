import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { BotonCamara } from './camara';
import { api, type Producto, type Sucursal, type VarianteProducto } from '../api/wms';
import { Card } from '../components/ui';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const pesos = (n: number) => n.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
const POR_PAGINA = 30;
/** Lo que Etiquetas recoge al abrirse: las variantes que se quieren etiquetar. */
export const K_ETIQUETAR = 'wms_etiquetar';

type Catalogos = { departamentos: { id: string; nombre: string }[]; marcas: { id: string; nombre: string }[] };
const nombreVar = (v: VarianteProducto) => [v.color, v.talla].filter(Boolean).join(' / ') || 'Única';

function etiquetar(p: Producto, variantes = p.variantes) {
  sessionStorage.setItem(
    K_ETIQUETAR,
    JSON.stringify(variantes.map((v) => ({ variant_id: v.id, nombre: p.nombre, marca: p.marca, producto: p.nombre, sku: v.sku, barcode: v.barcode, talla: v.talla, color: v.color, existencia: v.existencia, apartado: 0, disponible: v.existencia, ubicaciones: [] }))),
  );
  window.location.hash = '/etiquetas';
}

/**
 * Catálogo de productos. Vive en Atlas ONE: aquí se da de alta, se edita y se
 * archiva con los permisos que Atlas ONE le da a quien opera.
 */
export function Productos({ sucursal }: { sucursal: Sucursal }) {
  const [q, setQ] = useState('');
  const [buscado, setBuscado] = useState('');
  const [offset, setOffset] = useState(0);
  const [datos, setDatos] = useState<{ total: number; items: Producto[] } | null>(null);
  const [error, setError] = useState('');
  const [cat, setCat] = useState<Catalogos>({ departamentos: [], marcas: [] });
  const [abierto, setAbierto] = useState<Producto | 'nuevo' | null>(null);
  const [aviso, setAviso] = useState('');

  const cargar = useCallback(() => {
    api.productos({ branch_id: sucursal.id, q: buscado, limit: POR_PAGINA, offset }).then(
      (r) => { setDatos(r); setError(''); },
      (e: Error) => setError(e.message),
    );
  }, [sucursal.id, buscado, offset]);
  useEffect(cargar, [cargar]);
  useEffect(() => {
    api.catalogosProducto().then(setCat, () => {});
  }, []);
  useEffect(() => {
    const t = setTimeout(() => { if (q.trim() !== buscado) { setBuscado(q.trim()); setOffset(0); } }, 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps

  if (abierto)
    return (
      <Ficha
        key={abierto === 'nuevo' ? 'nuevo' : abierto.id}
        sucursal={sucursal} cat={cat} producto={abierto === 'nuevo' ? null : abierto} avisoInicial={aviso}
        onCambio={(p, texto) => { setAbierto(p); setAviso(texto); cargar(); }}
        onVolver={(texto) => { setAbierto(null); setAviso(texto ?? ''); cargar(); }}
      />
    );

  const sinPermiso = /solo tiene acceso a Bodega/i.test(error);
  return (
    <Card title={datos ? `${num(datos.total)} ${datos.total === 1 ? 'producto' : 'productos'}` : 'Productos'} right={!sinPermiso && <button className="btn primary" onClick={() => { setAviso(''); setAbierto('nuevo'); }}>Nuevo producto</button>}>
      {aviso && <p className="ok" role="status">{aviso}</p>}
      {sinPermiso ? (
        <p className="err" role="alert">
          Atlas ONE no le da a tu usuario acceso al catálogo: el alta y la edición de productos las hacen administración, dueño o gerencia. Tú puedes recibir, acomodar y etiquetar lo que ya existe.
        </p>
      ) : (
        <>
          <label className="field">
            <span>Buscar</span>
            <span className="con-camara">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Nombre, SKU o código de barras" aria-label="Buscar productos" />
              <BotonCamara onCodigo={(c) => setQ(c)} titulo="Buscar producto" />
            </span>
          </label>
          {error && <p className="err" role="alert">{error}</p>}
          {!datos && !error && <p className="empty">Cargando el catálogo…</p>}
          {datos && !datos.items.length && <p className="empty">{buscado ? 'Ningún producto coincide.' : 'Todavía no hay productos en el catálogo.'}</p>}
          {datos && datos.items.length > 0 && (
            <div className="scroll ancha">
              <table>
                <thead><tr><th>Producto</th><th>Tallas y colores</th><th className="r">Precio</th><th className="r">Existencia aquí</th><th aria-label="Acciones" /></tr></thead>
                <tbody>
                  {datos.items.map((p) => {
                    const precios = p.variantes.map((v) => v.precio);
                    const min = Math.min(...precios), max = Math.max(...precios);
                    return (
                      <tr key={p.id}>
                        <td><button className="enlace" onClick={() => { setAviso(''); setAbierto(p); }}>{p.nombre}</button> <span className="muted">{[p.marca, p.departamento].filter(Boolean).join(' · ')}</span></td>
                        <td>{p.variantes.length === 1 ? <span className="mono">{p.variantes[0].sku}</span> : `${p.variantes.length} variantes`}</td>
                        <td className="r mono">{p.variantes.length ? (min === max ? pesos(min) : `${pesos(min)} – ${pesos(max)}`) : '—'}</td>
                        <td className="r mono">{num(p.variantes.reduce((s, v) => s + v.existencia, 0))}</td>
                        <td className="r"><button className="btn" onClick={() => etiquetar(p)}>Etiquetas</button></td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
          {datos && datos.total > POR_PAGINA && (
            <div className="form-row entre">
              <span className="muted">{offset + 1}–{Math.min(offset + POR_PAGINA, datos.total)} de {num(datos.total)}</span>
              <span className="form-row">
                <button className="btn" disabled={!offset} onClick={() => setOffset(Math.max(offset - POR_PAGINA, 0))}>Anterior</button>
                <button className="btn" disabled={offset + POR_PAGINA >= datos.total} onClick={() => setOffset(offset + POR_PAGINA)}>Siguiente</button>
              </span>
            </div>
          )}
        </>
      )}
    </Card>
  );
}

/** La foto del teléfono pesa varios MB: se reduce a 1600 px de lado mayor en JPEG antes de mandarla. */
async function reducirFoto(archivo: File): Promise<{ media_type: string; data: string }> {
  const img = await createImageBitmap(archivo).catch(() => { throw new Error('Ese archivo no es una imagen que se pueda leer.'); });
  const k = Math.min(1, 1600 / Math.max(img.width, img.height));
  const lienzo = document.createElement('canvas');
  lienzo.width = Math.round(img.width * k);
  lienzo.height = Math.round(img.height * k);
  lienzo.getContext('2d')!.drawImage(img, 0, 0, lienzo.width, lienzo.height);
  img.close();
  // El servidor acepta hasta ~650 KB de imagen: si sale más pesada, se comprime más.
  let data = '';
  for (const q of [0.82, 0.65, 0.45]) {
    data = lienzo.toDataURL('image/jpeg', q).split(',')[1];
    if (data.length < 850_000) break;
  }
  return { media_type: 'image/jpeg', data };
}

type Var = { color: string; talla: string; sku: string; barcode: string; precio: string; costo: string };
const VAR: Var = { color: '', talla: '', sku: '', barcode: '', precio: '', costo: '' };
const aNum = (s: string) => (s.trim() === '' ? undefined : Number(s));
const varDe = (v: Var) => ({ color: v.color, talla: v.talla, sku: v.sku || undefined, barcode: v.barcode || undefined, precio: aNum(v.precio), costo: aNum(v.costo) });

function CamposVariante({ v, onCambio, conCosto, etiqueta }: { v: Var; onCambio: (v: Var) => void; conCosto: boolean; etiqueta: string }) {
  const campo = (k: keyof Var, texto: string, extra: Record<string, unknown> = {}) => (
    <label className="field">
      <span>{texto}</span>
      <input value={v[k]} onChange={(e) => onCambio({ ...v, [k]: e.target.value })} aria-label={`${texto} de ${etiqueta}`} {...extra} />
    </label>
  );
  return (
    <div className="form-grid campos">
      {campo('color', 'Color')}
      {campo('talla', 'Talla')}
      {campo('sku', 'SKU', { className: 'mono' })}
      {campo('barcode', 'Código de barras', { className: 'mono', inputMode: 'numeric' })}
      {campo('precio', 'Precio', { inputMode: 'decimal' })}
      {conCosto && campo('costo', 'Costo', { inputMode: 'decimal' })}
    </div>
  );
}

function Ficha({ sucursal, cat, producto, avisoInicial, onCambio, onVolver }: {
  sucursal: Sucursal; cat: Catalogos; producto: Producto | null; avisoInicial: string;
  onCambio: (p: Producto, aviso: string) => void; onVolver: (aviso?: string) => void;
}) {
  const p = producto;
  const [f, setF] = useState({
    nombre: p?.nombre ?? '', marca_id: p?.marca_id ?? '', departamento_id: p?.departamento_id ?? '', modelo: p?.modelo ?? '',
    unidad: p?.unidad ?? 'pza', descripcion: p?.descripcion ?? '',
  });
  const [principal, setPrincipal] = useState<Var>(VAR);
  const [extras, setExtras] = useState<Var[]>([]);
  const [editando, setEditando] = useState<{ id: string; v: Var } | null>(null);
  const [nueva, setNueva] = useState<Var | null>(null);
  const [error, setError] = useState('');
  const [aviso, setAviso] = useState(avisoInicial);
  const [ocupado, setOcupado] = useState(false);
  const veCostos = !p || p.variantes.some((v) => v.costo !== null);
  /** Avisa al catálogo y deja el aviso también aquí (la ficha sigue abierta). */
  const listo = (r: Producto, texto: string) => { onCambio(r, texto); setAviso(texto); };

  const hacer = async (fn: () => Promise<void>) => {
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      await fn();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  const dato = (k: keyof typeof f, texto: string, extra: Record<string, unknown> = {}) => (
    <label className="field">
      <span>{texto}</span>
      <input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} {...extra} />
    </label>
  );
  const selector = (k: 'marca_id' | 'departamento_id', texto: string, lista: { id: string; nombre: string }[]) => (
    <label className="field">
      <span>{texto}</span>
      <select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}>
        <option value="">Sin {texto.toLowerCase()}</option>
        {lista.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
      </select>
    </label>
  );
  // Lectura de la etiqueta del proveedor con una foto (solo en el alta).
  const [lector, setLector] = useState(false);
  const [leido, setLeido] = useState('');
  const foto = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!p) api.lectorActivo().then((r) => setLector(r.activo), () => {});
  }, [p]);
  const leerFoto = (archivo: File | undefined) =>
    archivo && hacer(async () => {
      setLeido('');
      const r = await api.leerEtiqueta(await reducirFoto(archivo));
      const marca = r.marca ? cat.marcas.find((m) => m.nombre.trim().toLowerCase() === r.marca.toLowerCase()) : undefined;
      // Lo leído llena lo que venga; lo que la etiqueta no trae se queda como estaba.
      setF((a) => ({ ...a, nombre: r.nombre || a.nombre, modelo: r.modelo || a.modelo, marca_id: marca?.id ?? a.marca_id }));
      setPrincipal((v) => ({ ...v, color: r.color || v.color, talla: r.talla || v.talla, barcode: r.codigo_barras || v.barcode }));
      setLeido(r.texto_original);
      setAviso('Etiqueta leída. Revisa los datos, elige la marca y pon el precio antes de crear.');
    });

  const sugerir = () =>
    hacer(async () => {
      const r = await api.skuSugerido({ nombre: f.nombre, marca: cat.marcas.find((m) => m.id === f.marca_id)?.nombre, modelo: f.modelo, color: principal.color, talla: principal.talla });
      if (!r.sku) throw new Error('Escribe primero el nombre del producto.');
      setPrincipal((v) => ({ ...v, sku: r.sku }));
      if (!r.available) setError(`El SKU ${r.sku} ya está ocupado; cámbialo antes de guardar.`);
    });

  const guardar = (e: FormEvent) => {
    e.preventDefault();
    void hacer(async () => {
      if (!p) {
        const precio = aNum(principal.precio), costo = aNum(principal.costo);
        if (!precio || precio <= 0) throw new Error('Escribe el precio de venta, mayor a cero.');
        if (costo === undefined || costo < 0) throw new Error('Escribe el costo (puede ser cero).');
        const creado = await api.crearProducto({
          branch_id: sucursal.id, ...f, sku: principal.sku, barcode: principal.barcode || undefined, color: principal.color, talla: principal.talla,
          precio, costo, variantes: extras.filter((v) => v.color.trim() || v.talla.trim()).map(varDe),
        });
        onCambio(creado, `Producto creado en Atlas ONE con ${creado.variantes.length} ${creado.variantes.length === 1 ? 'variante' : 'variantes'}. Entra a la bodega por Recepción o Bitácora.`);
      } else {
        listo(await api.cambiarProducto(p.id, f), 'Cambios guardados en Atlas ONE.');
      }
    });
  };
  const guardarVariante = () =>
    editando && hacer(async () => {
      const r = await api.cambiarVariante(editando.id, varDe(editando.v));
      setEditando(null);
      listo(r, 'Variante actualizada en Atlas ONE.');
    });
  const agregar = () =>
    nueva && p && hacer(async () => {
      if (!nueva.color.trim() && !nueva.talla.trim()) throw new Error('Escribe el color o la talla de la variante nueva.');
      const r = await api.agregarVariantes(p.id, [varDe(nueva)]);
      setNueva(null);
      listo(r, 'Variante agregada en Atlas ONE.');
    });
  const retirar = (v: VarianteProducto) =>
    p && window.confirm(`¿Retirar ${nombreVar(v)} (${v.sku}) del catálogo de Atlas ONE?`) && hacer(async () => {
      await api.retirarVariante(v.id);
      listo(await api.producto(p.id), 'Variante retirada.');
    });
  const archivar = () =>
    p && window.confirm(`¿Archivar «${p.nombre}» en Atlas ONE? Deja de venderse y de aparecer en el catálogo; se restaura desde Atlas ONE.`) && hacer(async () => {
      await api.archivarProducto(p.id);
      onVolver(`«${p.nombre}» quedó archivado en Atlas ONE.`);
    });

  return (
    <>
      <Card title={p ? p.nombre : 'Nuevo producto'} right={<button className="btn" onClick={() => onVolver()}>Volver al catálogo</button>}>
        {aviso && <p className="ok" role="status">{aviso}</p>}
        {error && <p className="err" role="alert">{error}</p>}
        {!p && lector && (
          <div className="form-row lectura">
            <input ref={foto} type="file" accept="image/*" capture="environment" className="sr" aria-label="Foto de la etiqueta del proveedor" onChange={(e) => { void leerFoto(e.target.files?.[0]); e.target.value = ''; }} />
            <button type="button" className="btn primary" disabled={ocupado} onClick={() => foto.current?.click()}>{ocupado ? 'Leyendo…' : 'Leer etiqueta con foto'}</button>
            <span className="muted note">{leido ? <>La etiqueta dice: <span className="mono">{leido}</span></> : 'Toma una foto de la etiqueta del proveedor (aunque esté en chino) y se llenan modelo, producto, color y talla.'}</span>
          </div>
        )}
        <form onSubmit={guardar}>
          <div className="form-grid campos">
            {dato('nombre', 'Nombre', { required: true, maxLength: 200 })}
            {selector('marca_id', 'Marca', cat.marcas)}
            {selector('departamento_id', 'Departamento', cat.departamentos)}
            {dato('modelo', 'Modelo')}
            {dato('unidad', 'Unidad', { maxLength: 20 })}
          </div>
          {dato('descripcion', 'Descripción', { maxLength: 500 })}
          {!p && (
            <>
              <h3 className="sub">Primera talla o color</h3>
              <CamposVariante v={principal} onCambio={setPrincipal} conCosto etiqueta="la primera variante" />
              <div className="form-row">
                <button type="button" className="btn" disabled={ocupado} onClick={sugerir}>Sugerir SKU</button>
                <span className="muted note">Sin código de barras, Atlas ONE le asigna uno. La existencia empieza en cero.</span>
              </div>
              <h3 className="sub">Más tallas o colores</h3>
              {extras.map((v, i) => (
                <div className="extra" key={i}>
                  <CamposVariante v={v} onCambio={(n) => setExtras((l) => l.map((x, k) => (k === i ? n : x)))} conCosto etiqueta={`la variante ${i + 2}`} />
                  <button type="button" className="btn ghost" onClick={() => setExtras((l) => l.filter((_, k) => k !== i))}>Quitar</button>
                </div>
              ))}
              <div className="form-row">
                <button type="button" className="btn" onClick={() => setExtras((l) => [...l, { ...VAR, color: l[l.length - 1]?.color ?? principal.color }])}>Agregar talla o color</button>
                <span className="muted note">SKU, precio y costo vacíos se heredan de la primera.</span>
              </div>
            </>
          )}
          <div className="form-row">
            <button className="btn primary" disabled={ocupado || !f.nombre.trim() || (!p && !principal.sku.trim())}>{ocupado ? 'Guardando…' : p ? 'Guardar cambios' : 'Crear producto'}</button>
            {p && <button type="button" className="btn" disabled={ocupado} onClick={() => etiquetar(p)}>Imprimir etiquetas</button>}
            {p && <button type="button" className="btn ghost" disabled={ocupado} onClick={archivar}>Archivar producto</button>}
          </div>
        </form>
      </Card>

      {p && (
        <Card title={`Tallas y colores · ${p.variantes.length}`} right={!nueva && <button className="btn" onClick={() => setNueva({ ...VAR })}>Agregar talla o color</button>}>
          <div className="scroll ancha">
            <table>
              <thead><tr><th>Variante</th><th>SKU</th><th>Código de barras</th><th className="r">Precio</th>{veCostos && <th className="r">Costo</th>}<th className="r">Existencia aquí</th><th aria-label="Acciones" /></tr></thead>
              <tbody>
                {p.variantes.map((v) => (
                  <tr key={v.id}>
                    <td>{nombreVar(v)}</td>
                    <td className="mono">{v.sku}</td>
                    <td className="mono">{v.barcode ?? '—'}</td>
                    <td className="r mono">{pesos(v.precio)}</td>
                    {veCostos && <td className="r mono">{v.costo === null ? '—' : pesos(v.costo)}</td>}
                    <td className="r mono">{num(v.existencia)}</td>
                    <td className="r">
                      <span className="form-row fin">
                        <button className="btn" disabled={ocupado} onClick={() => setEditando({ id: v.id, v: { color: v.color ?? '', talla: v.talla ?? '', sku: v.sku, barcode: v.barcode ?? '', precio: String(v.precio), costo: v.costo === null ? '' : String(v.costo) } })}>Editar</button>
                        <button className="btn" disabled={ocupado} onClick={() => etiquetar(p, [v])}>Etiquetas</button>
                        {p.variantes.length > 1 && <button className="btn ghost" disabled={ocupado} onClick={() => retirar(v)}>Retirar</button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {editando && (
            <div className="extra">
              <h3 className="sub">Editar {nombreVar(p.variantes.find((v) => v.id === editando.id) ?? p.variantes[0])}</h3>
              <CamposVariante v={editando.v} onCambio={(v) => setEditando({ id: editando.id, v })} conCosto={veCostos} etiqueta="la variante" />
              <div className="form-row">
                <button className="btn primary" disabled={ocupado} onClick={guardarVariante}>Guardar variante</button>
                <button className="btn" onClick={() => setEditando(null)}>Cancelar</button>
              </div>
            </div>
          )}
          {nueva && (
            <div className="extra">
              <h3 className="sub">Nueva talla o color</h3>
              <CamposVariante v={nueva} onCambio={setNueva} conCosto={veCostos} etiqueta="la variante nueva" />
              <div className="form-row">
                <button className="btn primary" disabled={ocupado} onClick={agregar}>Agregar</button>
                <button className="btn" onClick={() => setNueva(null)}>Cancelar</button>
                <span className="muted note">SKU, precio y costo vacíos se heredan de la primera variante.</span>
              </div>
            </div>
          )}
        </Card>
      )}
    </>
  );
}
