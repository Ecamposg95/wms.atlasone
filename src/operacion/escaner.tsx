import { buscarUbicacion } from './ubicacion';
import { useRef, useState, type FormEvent } from 'react';
import { Card } from '../components/ui';
import { BotonCamara } from './camara';
import { api, type Existencia, type ProductoInventario, type Sucursal, type Ubicacion } from '../api/wms';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });

interface Resultado {
  codigo: string;
  ubicacion: { u: Ubicacion; contenido: Existencia[] } | null;
  productos: ProductoInventario[];
  /** El código es exactamente el de esos productos (no una búsqueda por nombre). */
  exacto: boolean;
}

/**
 * Consulta rápida: se lee un código (con la cámara del teléfono, un lector de
 * mano o escribiéndolo) y dice qué es: un producto, con su existencia y dónde
 * está; o una ubicación, con lo que tiene.
 */
export function Escaner({ sucursal }: { sucursal: Sucursal }) {
  const [q, setQ] = useState('');
  const [res, setRes] = useState<Resultado | null>(null);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const [recientes, setRecientes] = useState<string[]>([]);
  const ubicaciones = useRef<Promise<Ubicacion[]> | null>(null);
  const turno = useRef(0);

  const consultar = async (codigo: string) => {
    const texto = codigo.trim();
    if (texto.length < 2) return;
    const mio = ++turno.current;
    setQ(texto);
    setError('');
    setOcupado(true);
    try {
      ubicaciones.current ??= api.ubicaciones(sucursal.id).catch((e) => { ubicaciones.current = null; throw e; });
      const [ubis, inv] = await Promise.all([ubicaciones.current, api.inventario({ branch_id: sucursal.id, q: texto, todas: 1, limit: 12 })]);
      const u = buscarUbicacion(ubis, texto);
      const contenido = u ? (await api.existencias({ branch_id: sucursal.id, ubicacion_id: u.id, limit: 200 })).items : [];
      if (mio !== turno.current) return;
      const exactos = inv.items.filter((p) => p.barcode === texto || p.sku?.toUpperCase() === texto.toUpperCase());
      setRes({ codigo: texto, ubicacion: u ? { u, contenido } : null, productos: exactos.length ? exactos : inv.items, exacto: exactos.length > 0 });
      setRecientes((r) => [texto, ...r.filter((x) => x !== texto)].slice(0, 8));
    } catch (e) {
      if (mio === turno.current) setError((e as Error).message);
    } finally {
      if (mio === turno.current) setOcupado(false);
    }
  };
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    void consultar(q);
  };

  return (
    <>
      <Card title="Leer un código">
        <div className="escaner-entrada">
          <BotonCamara grande onCodigo={consultar} titulo="Escanear código" />
          <form className="form-row" onSubmit={enviar}>
            <label className="field">
              <span className="sr">Código</span>
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="O escribe el código, SKU o ubicación" autoComplete="off" aria-label="Código a consultar" />
            </label>
            <button className="btn" disabled={ocupado}>{ocupado ? 'Buscando…' : 'Consultar'}</button>
          </form>
        </div>
        <p className="muted note">Lee códigos de producto (EAN, UPC, Code 128, QR) y las etiquetas de ubicación del WMS. La cámara pide permiso la primera vez.</p>
        {recientes.length > 1 && (
          <div className="form-row recientes">
            <span className="muted note">Recientes</span>
            {recientes.map((c) => <button key={c} className="btn mono" onClick={() => consultar(c)}>{c}</button>)}
          </div>
        )}
        {error && <p className="err" role="alert">{error}</p>}
      </Card>

      {res && !res.ubicacion && !res.productos.length && (
        <Card><p className="empty" role="status">Ningún producto ni ubicación de {sucursal.nombre} coincide con <span className="mono">{res.codigo}</span>.</p></Card>
      )}

      {res?.ubicacion && (
        <Card title={`Ubicación ${res.ubicacion.u.codigo}`} right={<span className="muted note">Zona {res.ubicacion.u.zona}{res.ubicacion.u.activa ? '' : ' · inactiva'}</span>}>
          {!res.ubicacion.contenido.length && <p className="empty">Está vacía.</p>}
          {res.ubicacion.contenido.length > 0 && (
            <ul className="contenido">
              {res.ubicacion.contenido.map((x) => (
                <li key={x.variant_id}><span>{x.nombre} <span className="mono muted">{x.sku ?? ''}</span></span><b>{num(x.cantidad)}</b></li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {res && res.productos.length > 0 && !res.exacto && <p className="muted note">Ningún producto tiene ese código exacto; estos coinciden con la búsqueda.</p>}
      {res?.productos.map((p) => (
        <Card key={p.variant_id} title={p.nombre} right={<span className="mono muted">{p.sku ?? 'Sin SKU'}</span>}>
          <p className="muted">
            {[p.talla && `Talla ${p.talla}`, p.color, p.barcode && `Código ${p.barcode}`].filter(Boolean).join(' · ') || 'Sin talla, color ni código de barras'}
          </p>
          <div className="cifras">
            <div><span>Existencia</span><b>{num(p.existencia)}</b></div>
            <div><span>Apartado</span><b>{num(p.apartado)}</b></div>
            <div><span>Disponible</span><b className="indigo">{num(p.disponible)}</b></div>
          </div>
          {p.ubicaciones.length
            ? <div className="form-row">{p.ubicaciones.map((u) => <span key={u.ubicacion} className="donde"><span className="mono">{u.ubicacion}</span> {num(u.cantidad)}</span>)}</div>
            : <p className="muted note">Sin ubicación registrada en el WMS.</p>}
        </Card>
      ))}
    </>
  );
}
