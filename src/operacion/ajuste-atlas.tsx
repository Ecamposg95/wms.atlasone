import { useEffect, useState } from 'react';
import { api, type AjusteAtlas as Propuesta, type Sucursal } from '../api/wms';
import { Card } from '../components/ui';
import { useSesion } from './sesion';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const signo = (n: number) => (n > 0 ? `+${num(n)}` : num(n));
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
const AUTORIZADOS = ['ADMINISTRADOR', 'DUEÑO'];

/**
 * Lleva a Atlas ONE lo que encontró un conteo ya aplicado. Solo administración
 * y dueño; las cantidades las calcula el servidor y aquí solo se eligen productos.
 */
export function AjusteAtlas({ conteoId, sucursal }: { conteoId: number; sucursal: Sucursal }) {
  const { sesion } = useSesion();
  const puede = AUTORIZADOS.includes(sesion?.usuario.role ?? '');
  const [p, setP] = useState<Propuesta | null>(null);
  const [elegidos, setElegidos] = useState<Set<string>>(new Set());
  const [error, setError] = useState('');
  const [errores, setErrores] = useState<Record<string, string>>({});
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  const recibir = (r: Propuesta) => {
    setP(r);
    setElegidos(new Set(r.lineas.filter((l) => l.estado === 'PROPUESTO').map((l) => l.variant_id)));
  };
  useEffect(() => {
    if (puede) api.ajusteAtlas(conteoId).then(recibir, (e: Error) => setError(e.message));
  }, [conteoId, puede]);

  if (!puede)
    return (
      <Card title="Existencia en Atlas ONE">
        <p className="muted">El conteo ya corrigió las ubicaciones del WMS. Llevar la diferencia a la existencia de Atlas ONE lo hace administración o dueño desde esta misma pantalla.</p>
      </Card>
    );
  if (!p) return <Card title="Existencia en Atlas ONE">{error ? <p className="err" role="alert">{error}</p> : <p className="empty">Comparando con Atlas ONE…</p>}</Card>;
  if (!p.lineas.length)
    return (
      <Card title="Existencia en Atlas ONE">
        <p className="empty">El conteo no cambió el total de ningún producto: no hay nada que ajustar en Atlas ONE.</p>
      </Card>
    );

  const hacer = async (fn: () => Promise<Propuesta & { errores: { variant_id: string; detalle: string }[]; aplicado?: boolean }>, alTerminar: (r: { aplicado?: boolean; errores: unknown[] }) => string) => {
    setOcupado(true);
    setError('');
    setAviso('');
    try {
      const r = await fn();
      recibir(r);
      setErrores(Object.fromEntries(r.errores.map((e) => [e.variant_id, e.detalle])));
      setAviso(alTerminar(r));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  const ajustar = () => {
    const n = elegidos.size;
    if (!window.confirm(`Atlas ONE cambiará la existencia de ${n} ${n === 1 ? 'producto' : 'productos'} en ${sucursal.nombre}. Queda en su kardex y no se deshace desde el WMS. ¿Ajustar?`)) return;
    void hacer(
      () => api.ajustarAtlas(conteoId, [...elegidos]),
      (r) => (r.errores.length ? '' : n === 1 ? 'Atlas ONE quedó ajustado.' : `Atlas ONE quedó ajustado en ${n} productos.`),
    );
  };
  const verificar = (variantId: string) =>
    void hacer(
      () => api.verificarAjusteAtlas(conteoId, variantId),
      (r) => (r.aplicado ? 'Atlas ONE sí lo había aplicado: quedó registrado.' : 'Atlas ONE no lo aplicó: puedes mandarlo de nuevo.'),
    );
  const marcar = (id: string, si: boolean) =>
    setElegidos((e) => {
      const s = new Set(e);
      if (si) s.add(id);
      else s.delete(id);
      return s;
    });
  const propuestos = p.lineas.filter((l) => l.estado === 'PROPUESTO');

  return (
    <Card title="Existencia en Atlas ONE">
      {error && <p className="err" role="alert">{error}</p>}
      {aviso && <p className="ok" role="status">{aviso}</p>}
      <div className="scroll ancha">
        <table>
          <thead>
            <tr><th aria-label="Elegir" /><th style={{ minWidth: 200 }}>Producto</th><th className="r">El conteo halló</th><th className="r">Atlas ONE</th><th className="r">WMS</th><th className="r">Ajuste</th><th>Estado</th></tr>
          </thead>
          <tbody>
            {p.lineas.map((l) => (
              <tr key={l.variant_id}>
                <td>
                  {l.estado === 'PROPUESTO' && (
                    <input type="checkbox" aria-label={`Ajustar ${l.nombre}`} checked={elegidos.has(l.variant_id)} disabled={ocupado} onChange={(e) => marcar(l.variant_id, e.target.checked)} />
                  )}
                </td>
                <td>{l.nombre} <span className="mono muted">{l.sku ?? ''}</span></td>
                <td className={`r mono ${l.conteo < 0 ? 'ember' : 'indigo'}`}>{signo(l.conteo)}</td>
                <td className="r mono">{num(l.atlas)}</td>
                <td className="r mono">{num(l.wms)}</td>
                <td className="r mono strong">{l.estado === 'PROPUESTO' ? signo(l.propuesto) : l.hecho ? signo(l.hecho.cantidad) : '—'}</td>
                <td>
                  {l.estado === 'PROPUESTO' && <span className="pill pill-info">Por ajustar</span>}
                  {l.estado === 'NADA' && <span className="muted">{l.motivo}</span>}
                  {l.estado === 'HECHO' && l.hecho && (
                    <><span className="pill pill-good">Ajustado</span> <span className="muted">{l.hecho.usuario}, {fecha(l.hecho.at)}{l.hecho.atlas_despues !== null ? ` · quedó en ${num(l.hecho.atlas_despues)}` : ''}</span></>
                  )}
                  {l.estado === 'POR_VERIFICAR' && (
                    <><span className="pill pill-bad">Por verificar</span> <button className="btn" disabled={ocupado} onClick={() => verificar(l.variant_id)}>Verificar en Atlas ONE</button></>
                  )}
                  {errores[l.variant_id] && l.estado !== 'NADA' && <div className="err" role="alert">{errores[l.variant_id]}</div>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {propuestos.length > 0 && (
        <div className="form-row">
          <button className="btn primary" disabled={ocupado || !elegidos.size} onClick={ajustar}>
            {ocupado ? 'Ajustando…' : `Ajustar Atlas ONE (${elegidos.size} ${elegidos.size === 1 ? 'producto' : 'productos'})`}
          </button>
        </div>
      )}
      <p className="muted note">
        El ajuste nunca pasa de lo que el conteo halló ni de la diferencia que hoy hay entre Atlas ONE y el WMS, así que una venta ya registrada no se descuenta dos veces. Cada producto se ajusta una sola vez por conteo.
      </p>
    </Card>
  );
}
