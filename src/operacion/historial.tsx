import { useEffect, useState } from 'react';
import { Card } from '../components/ui';
import { BotonCamara } from './camara';
import { api, type Movimiento, type Sucursal } from '../api/wms';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
const POR_PAGINA = 50;
const TIPO: Record<string, string> = { ENTRADA: 'Entrada', SALIDA: 'Salida', ACOMODO: 'Acomodo', BAJA: 'Baja', CONTEO: 'Ajuste de conteo' };
const ORIGEN: Record<string, string> = { RECEPCION: 'Recepción', BITACORA: 'Bitácora', CONCILIACION: 'Conciliación', CONTEO: 'Conteo', REACOMODO: 'Reacomodo', TRASPASO: 'Traspaso' };
const documento = (m: Movimiento) => `${ORIGEN[m.origen] ?? m.origen} ${m.folio}`;

/** Historial: cada cambio que el WMS hizo en dónde está una pieza. Solo lectura. */
export function Historial({ sucursal }: { sucursal: Sucursal }) {
  const [q, setQ] = useState('');
  const [f, setF] = useState({ q: '', tipo: '', origen: '', desde: '', hasta: '' });
  const [pagina, setPagina] = useState(0);
  const [datos, setDatos] = useState<{ total: number; items: Movimiento[] } | null>(null);
  const [error, setError] = useState('');
  const [bajando, setBajando] = useState(false);
  const cambiar = (c: Partial<typeof f>) => { setF((x) => ({ ...x, ...c })); setPagina(0); };

  useEffect(() => {
    const t = setTimeout(() => q.trim() !== f.q && cambiar({ q: q.trim() }), 250);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line react-hooks/exhaustive-deps
  const filtro = { branch_id: sucursal.id, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)), tz: new Date().getTimezoneOffset() };
  useEffect(() => {
    let vivo = true;
    setError('');
    api.movimientos({ ...filtro, limit: POR_PAGINA, offset: pagina * POR_PAGINA }).then((d) => vivo && setDatos(d), (e: Error) => vivo && setError(e.message));
    return () => { vivo = false; };
  }, [sucursal.id, f, pagina]); // eslint-disable-line react-hooks/exhaustive-deps

  const total = datos?.total ?? 0;
  const conFiltro = Object.values(f).some(Boolean);

  /** Descarga lo filtrado (hasta 1,000 renglones) como CSV para Excel. */
  const descargar = async () => {
    setBajando(true);
    try {
      const d = await api.movimientos({ ...filtro, limit: 1000, offset: 0 });
      const celda = (v: string | number | null) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const filas = [
        ['Fecha', 'Ubicación', 'Producto', 'SKU', 'Movimiento', 'Cantidad', 'Saldo', 'Documento', 'Quién'],
        ...d.items.map((m) => [fecha(m.created_at), m.ubicacion, m.nombre, m.sku, TIPO[m.tipo] ?? m.tipo, m.cantidad, m.saldo, documento(m), m.usuario]),
      ];
      const url = URL.createObjectURL(new Blob(['﻿' + filas.map((r) => r.map(celda).join(',')).join('\r\n')], { type: 'text/csv;charset=utf-8' }));
      const a = Object.assign(document.createElement('a'), { href: url, download: `movimientos-${sucursal.nombre.toLowerCase().replace(/\s+/g, '-')}.csv` });
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBajando(false);
    }
  };

  return (
    <Card
      title={datos ? `${num(total)} ${total === 1 ? 'movimiento' : 'movimientos'}` : 'Movimientos'}
      right={<button className="btn" onClick={descargar} disabled={bajando || !total}>{bajando ? 'Preparando…' : 'Descargar CSV'}</button>}
    >
      <div className="form-grid filtros">
        <label className="field">
          <span>Buscar</span>
          <div className="con-camara">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ubicación, producto, SKU o persona" autoComplete="off" aria-label="Buscar movimientos" />
            <BotonCamara onCodigo={setQ} titulo="Buscar por código" />
          </div>
        </label>
        <label className="field">
          <span>Movimiento</span>
          <select value={f.tipo} onChange={(e) => cambiar({ tipo: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(TIPO).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Documento</span>
          <select value={f.origen} onChange={(e) => cambiar({ origen: e.target.value })}>
            <option value="">Todos</option>
            {Object.entries(ORIGEN).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="field">
          <span>Desde</span>
          <input type="date" value={f.desde} max={f.hasta || undefined} onChange={(e) => cambiar({ desde: e.target.value })} />
        </label>
        <label className="field">
          <span>Hasta</span>
          <input type="date" value={f.hasta} min={f.desde || undefined} onChange={(e) => cambiar({ hasta: e.target.value })} />
        </label>
      </div>
      {conFiltro && <p className="form-row"><button className="btn ghost" onClick={() => { setQ(''); cambiar({ q: '', tipo: '', origen: '', desde: '', hasta: '' }); }}>Quitar filtros</button></p>}
      {error && <p className="err" role="alert">{error}</p>}
      {datos && total === 0 && <p className="empty">{conFiltro ? 'Ningún movimiento coincide con los filtros.' : 'Todavía no hay movimientos en esta sucursal. Empieza en Recepción.'}</p>}
      {datos && total > 0 && (
        <>
          <div className="scroll ancha">
            <table>
              <thead><tr><th>Fecha</th><th>Ubicación</th><th>Producto</th><th>Movimiento</th><th className="r">Cantidad</th><th className="r">Saldo</th><th>Documento</th><th>Quién</th></tr></thead>
              <tbody>
                {datos.items.map((m) => (
                  <tr key={m.id}>
                    <td className="muted">{fecha(m.created_at)}</td>
                    <td><button className="enlace mono" onClick={() => setQ(m.ubicacion)} title={`Ver solo ${m.ubicacion}`}>{m.ubicacion}</button></td>
                    <td>{m.nombre ?? '—'} <span className="mono muted">{m.sku ?? ''}</span></td>
                    <td>{TIPO[m.tipo] ?? m.tipo}</td>
                    <td className={`r mono strong ${m.cantidad < 0 ? 'ember' : 'indigo'}`}>{m.cantidad > 0 ? '+' : '−'}{num(Math.abs(m.cantidad))}</td>
                    <td className="r mono">{num(m.saldo)}</td>
                    <td>{ORIGEN[m.origen] ?? m.origen} <span className="mono muted">{m.folio}</span></td>
                    <td className="muted">{m.usuario ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="pager">
            <span className="muted">{pagina * POR_PAGINA + 1}–{Math.min((pagina + 1) * POR_PAGINA, total)} de {num(total)}</span>
            <button className="btn" disabled={pagina === 0} onClick={() => setPagina(pagina - 1)}>Anterior</button>
            <button className="btn" disabled={(pagina + 1) * POR_PAGINA >= total} onClick={() => setPagina(pagina + 1)}>Siguiente</button>
          </div>
        </>
      )}
      <p className="muted note">Cada renglón es un cambio en una ubicación del WMS; el saldo es lo que quedó ahí de ese producto. Un reacomodo aparece dos veces: sale de una ubicación y entra a otra.</p>
    </Card>
  );
}
