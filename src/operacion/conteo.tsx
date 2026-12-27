import { buscarUbicacion } from './ubicacion';
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { AjusteAtlas } from './ajuste-atlas';
import { BotonCamara } from './camara';
import { COPIAS_MAX, etiquetarProducto } from './etiquetar';
import { useSesion } from './sesion';
import { api, type Conteo as Cnt, type ConteoDetalle, type Sucursal, type Ubicacion, type Variante } from '../api/wms';
import { Card, Pill } from '../components/ui';

const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fecha = (iso: string) => new Date(iso).toLocaleString('es-MX', { dateStyle: 'short', timeStyle: 'short' });
const signo = (n: number) => (n > 0 ? `+${num(n)}` : num(n));

/** El conteo que el Plano pide abrir («Contar este estante»). */
export const K_ABRIR_CONTEO = 'wms_abrir_conteo';

/** Conteo físico por ubicación: lo usa cualquier rol de bodega. */
export function Conteo({ sucursal }: { sucursal: Sucursal }) {
  const [lista, setLista] = useState<Cnt[] | null>(null);
  const [ubis, setUbis] = useState<Ubicacion[]>([]);
  const [abierto, setAbierto] = useState<number | null>(() => Number(sessionStorage.getItem(K_ABRIR_CONTEO)) || null);
  useEffect(() => { sessionStorage.removeItem(K_ABRIR_CONTEO); }, []);
  const [error, setError] = useState('');
  const cargar = useCallback(() => {
    api.conteos(sucursal.id).then(setLista, (e: Error) => setError(e.message));
  }, [sucursal.id]);
  useEffect(() => {
    cargar();
    api.ubicaciones(sucursal.id, true).then(setUbis, () => {});
  }, [cargar, sucursal.id]);

  if (abierto) return <VistaConteo id={abierto} sucursal={sucursal} onVolver={() => { setAbierto(null); cargar(); }} />;

  return (
    <>
      <Nuevo sucursal={sucursal} ubis={ubis} onCreado={(c) => setAbierto(c.id)} />
      <Card title="Conteos">
        {error && <p className="err" role="alert">{error}</p>}
        {lista && !lista.length && <p className="empty">Todavía no hay conteos en esta sucursal.</p>}
        {lista && lista.length > 0 && (
          <div className="scroll">
            <table>
              <thead><tr><th>Folio</th><th>Alcance</th><th>Estado</th><th>Avance</th><th>Empezó</th><th /></tr></thead>
              <tbody>
                {lista.map((c) => (
                  <tr key={c.id}>
                    <td className="mono">{c.folio}</td>
                    <td>{c.alcance}</td>
                    <td><Pill value={`CONTEO_${c.estado}`} /></td>
                    <td className="mono">{c.contadas} / {c.ubicaciones}</td>
                    <td className="muted">{fecha(c.created_at)} · {c.usuario}</td>
                    <td className="r"><button className="btn" onClick={() => setAbierto(c.id)}>{c.estado === 'ABIERTO' ? 'Continuar' : 'Ver'}</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}

function Nuevo({ sucursal, ubis, onCreado }: { sucursal: Sucursal; ubis: Ubicacion[]; onCreado: (c: ConteoDetalle) => void }) {
  const [alcance, setAlcance] = useState('');
  const [aCiegas, setACiegas] = useState(true);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const opciones = useMemo(() => {
    const cmp = (a: string, b: string) => a.localeCompare(b, 'es', { numeric: true });
    const zonas = [...new Set(ubis.map((u) => u.zona))].sort(cmp);
    return zonas.map((z) => ({ zona: z, racks: [...new Set(ubis.filter((u) => u.zona === z && u.rack).map((u) => u.rack!))].sort(cmp) }));
  }, [ubis]);
  const cuantas = useMemo(() => {
    const [zona, rack] = alcance.split('|');
    return ubis.filter((u) => (!zona || u.zona === zona) && (!rack || u.rack === rack)).length;
  }, [alcance, ubis]);
  const empezar = async (e: FormEvent) => {
    e.preventDefault();
    setOcupado(true);
    setError('');
    const [zona, rack] = alcance.split('|');
    try {
      onCreado(await api.crearConteo({ branch_id: sucursal.id, zona: zona || undefined, rack: rack || undefined, a_ciegas: aCiegas }));
    } catch (err) {
      setError((err as Error).message);
      setOcupado(false);
    }
  };
  return (
    <Card title="Nuevo conteo">
      <p className="muted note">
        Se cuenta lo que hay en cada ubicación. Al aplicar, el WMS corrige dónde está cada pieza; la existencia de Atlas ONE no cambia sola: administración o dueño pueden ajustarla después desde el conteo, y lo demás aparece en Conciliación.
      </p>
      <form className="form-row" onSubmit={empezar}>
        <label className="field">
          <span>Qué se cuenta</span>
          <select value={alcance} onChange={(e) => setAlcance(e.target.value)}>
            <option value="">Toda la bodega</option>
            {opciones.map((z) => (
              <optgroup key={z.zona} label={`Zona ${z.zona}`}>
                <option value={z.zona}>Zona {z.zona} completa</option>
                {z.racks.map((r) => <option key={r} value={`${z.zona}|${r}`}>Rack {z.zona}-{r}</option>)}
              </optgroup>
            ))}
          </select>
        </label>
        <label className="check" title="Mientras se cuenta no se muestra lo que el WMS espera">
          <input type="checkbox" checked={aCiegas} onChange={(e) => setACiegas(e.target.checked)} /> Contar a ciegas
        </label>
        <button className="btn primary" disabled={ocupado || !cuantas}>Empezar conteo</button>
        <span className="muted">{cuantas ? `${num(cuantas)} ${cuantas === 1 ? 'ubicación' : 'ubicaciones'}` : 'Sin ubicaciones activas: créalas en Ubicaciones.'}</span>
      </form>
      {error && <p className="err" role="alert">{error}</p>}
    </Card>
  );
}

function VistaConteo({ id, sucursal, onVolver }: { id: number; sucursal: Sucursal; onVolver: () => void }) {
  const [c, setC] = useState<ConteoDetalle | null>(null);
  const [error, setError] = useState('');
  const [ubicacion, setUbicacion] = useState<number | null>(null);
  const [ocupado, setOcupado] = useState(false);
  useEffect(() => {
    api.conteo(id).then(setC, (e: Error) => setError(e.message));
  }, [id]);

  const hacer = async (fn: () => Promise<ConteoDetalle>, confirmar?: string) => {
    if (confirmar && !window.confirm(confirmar)) return;
    setOcupado(true);
    setError('');
    try {
      setC(await fn());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };

  if (!c) return <Card>{error ? <p className="err" role="alert">{error}</p> : <p className="empty">Cargando el conteo…</p>}<button className="btn" onClick={onVolver}>Volver</button></Card>;
  const pendientes = c.detalle.filter((u) => !u.contada);
  const actual = c.detalle.find((u) => u.ubicacion_id === ubicacion) ?? null;
  const difs = c.detalle.flatMap((u) => u.lineas.filter((l) => l.diferencia).map((l) => ({ ...l, codigo: u.codigo })));
  const omitidas = c.detalle.flatMap((u) => u.lineas).filter((l) => l.resultado === 'OMITIDA').length;

  return (
    <>
      <Card
        title={`${c.folio} · ${c.alcance}`}
        right={<><Pill value={`CONTEO_${c.estado}`} /><button className="btn" onClick={onVolver}>Volver a conteos</button></>}
      >
        <div className="avance">
          <progress max={c.ubicaciones} value={c.contadas} aria-label="Avance" />
          <span><b className="mono">{c.contadas}</b> de {c.ubicaciones} ubicaciones contadas{c.a_ciegas ? ' · a ciegas' : ''}</span>
        </div>
        {error && <p className="err" role="alert">{error}</p>}
        {c.estado === 'ABIERTO' && (
          <div className="form-row">
            <button className="btn primary" disabled={ocupado || !c.contadas} onClick={() => hacer(() => api.cerrarConteo(c.id), pendientes.length ? `Quedan ${pendientes.length} ubicaciones sin contar; no se tocarán. ¿Cerrar el conteo?` : undefined)}>Cerrar conteo</button>
            <button className="btn" disabled={ocupado} onClick={() => hacer(() => api.cancelarConteo(c.id), '¿Cancelar este conteo? Lo contado se descarta.')}>Cancelar conteo</button>
          </div>
        )}
        {c.estado === 'CERRADO' && (
          <div className="form-row">
            <button className="btn primary" disabled={ocupado} onClick={() => hacer(() => api.aplicarConteo(c.id), 'El WMS dejará cada ubicación contada como se contó. ¿Aplicar?')}>Aplicar al WMS</button>
            <button className="btn" disabled={ocupado} onClick={() => hacer(() => api.reabrirConteo(c.id))}>Seguir contando</button>
            <button className="btn" disabled={ocupado} onClick={() => hacer(() => api.cancelarConteo(c.id), '¿Cancelar este conteo? Lo contado se descarta.')}>Cancelar conteo</button>
          </div>
        )}
        {c.estado === 'APLICADO' && (
          <p className="ok" role="status">
            Aplicado el {fecha(c.aplicado_at!)} por {c.aplicado_por}.{omitidas ? ` ${omitidas} renglones se omitieron porque la ubicación se movió después de contarla.` : ''}{' '}
            Abajo puedes llevar la diferencia a Atlas ONE; lo demás se revisa en <a className="enlace" href="#/conciliacion">Conciliación</a>.
          </p>
        )}
      </Card>

      {c.estado === 'ABIERTO' && (
        actual ? (
          <Captura
            key={actual.ubicacion_id} conteo={c} ubicacion={actual} sucursal={sucursal}
            onCancelar={() => setUbicacion(null)}
            onGuardada={(nuevo) => {
              setC(nuevo);
              // Sigue con la siguiente pendiente, en orden.
              const resto = nuevo.detalle.filter((u) => !u.contada);
              const despues = resto.find((u) => u.codigo > actual.codigo) ?? resto[0];
              setUbicacion(despues?.ubicacion_id ?? null);
            }}
          />
        ) : (
          <Elegir c={c} onElegir={setUbicacion} />
        )
      )}

      {c.estado !== 'ABIERTO' && (
        <>
          <div className="kpis">
            <div className="kpi"><span>Renglones con diferencia</span><b>{num(c.diferencias ?? 0)}</b></div>
            <div className="kpi"><span>Piezas de más</span><b className="indigo">{num(c.sobrantes ?? 0)}</b></div>
            <div className="kpi"><span>Piezas de menos</span><b className="ember">{num(c.faltantes ?? 0)}</b></div>
          </div>
          <Card title="Diferencias">
            {!difs.length && <p className="empty">Todo lo contado coincide con el WMS.</p>}
            {difs.length > 0 && (
              <div className="scroll">
                <table>
                  <thead><tr><th>Ubicación</th><th>Producto</th><th className="r">Esperado</th><th className="r">Contado</th><th className="r">Diferencia</th>{c.estado === 'APLICADO' && <th>Resultado</th>}</tr></thead>
                  <tbody>
                    {difs.map((l) => (
                      <tr key={`${l.codigo}-${l.variant_id}`}>
                        <td className="mono">{l.codigo}</td>
                        <td>{l.nombre} <span className="mono muted">{l.sku ?? ''}</span></td>
                        <td className="r mono">{num(l.esperado ?? 0)}</td>
                        <td className="r mono strong">{num(l.contado ?? 0)}</td>
                        <td className={`r mono ${l.diferencia! < 0 ? 'ember' : 'indigo'}`}>{signo(l.diferencia!)}</td>
                        {c.estado === 'APLICADO' && <td>{l.resultado === 'OMITIDA' ? 'Omitida: se movió' : 'Ajustada'}</td>}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {pendientes.length > 0 && <p className="muted note">Sin contar (no se tocan): {pendientes.map((u) => u.codigo).join(', ')}.</p>}
          </Card>
          {c.estado === 'APLICADO' && difs.length > 0 && <AjusteAtlas conteoId={c.id} sucursal={sucursal} />}
        </>
      )}
    </>
  );
}

/** Elegir la ubicación a contar: escaneando su código o tocándola. */
function Elegir({ c, onElegir }: { c: ConteoDetalle; onElegir: (id: number) => void }) {
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  const ir = (texto: string) => {
    const u = buscarUbicacion(c.detalle, texto);
    if (!u) return setError(`${texto.trim().toUpperCase()} no es parte de este conteo.`);
    onElegir(u.ubicacion_id);
  };
  const buscar = (e: FormEvent) => {
    e.preventDefault();
    ir(codigo);
  };
  return (
    <Card title="Elige la ubicación a contar">
      <form className="form-row" onSubmit={buscar}>
        <label className="field">
          <span className="sr">Código de la ubicación</span>
          <div className="con-camara">
            <input value={codigo} onChange={(e) => { setCodigo(e.target.value); setError(''); }} placeholder="Escanea o escribe la ubicación" autoFocus autoComplete="off" />
            <BotonCamara onCodigo={(t) => { setCodigo(t.toUpperCase()); ir(t); }} titulo="Escanear ubicación" />
          </div>
        </label>
        <button className="btn">Contar</button>
      </form>
      {error && <p className="err" role="alert">{error}</p>}
      <div className="fichas">
        {c.detalle.map((u) => (
          <button key={u.ubicacion_id} className={`ficha${u.contada ? ' lista' : ''}`} onClick={() => onElegir(u.ubicacion_id)} title={u.contada ? `Contada por ${u.contada_por}; toca para recontar` : 'Sin contar'}>
            <span className="mono">{u.codigo}</span>
            <small>{u.contada ? `${num(u.lineas.reduce((s, l) => s + (l.contado ?? 0), 0))} pzs` : 'Pendiente'}</small>
          </button>
        ))}
      </div>
    </Card>
  );
}

interface Renglon { variant_id: string; sku: string | null; nombre: string; cantidad: string; esperado: number | null }

function Captura({
  conteo, ubicacion, sucursal, onGuardada, onCancelar,
}: { conteo: ConteoDetalle; ubicacion: ConteoDetalle['detalle'][number]; sucursal: Sucursal; onGuardada: (c: ConteoDetalle) => void; onCancelar: () => void }) {
  // Sin ciegas se parte de lo esperado; recontando, de lo ya contado.
  const [renglones, setRenglones] = useState<Renglon[]>(() =>
    ubicacion.lineas.map((l) => ({ variant_id: l.variant_id, sku: l.sku, nombre: l.nombre, esperado: l.esperado, cantidad: l.contado === null ? '' : String(l.contado) })),
  );
  const [q, setQ] = useState('');
  const [opciones, setOpciones] = useState<Variante[]>([]);
  const [error, setError] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const campo = useRef<HTMLInputElement>(null);
  // Etiquetar mientras se cuenta: el renglón abierto, sus copias y el resultado.
  const { sesion } = useSesion();
  const [etiquetando, setEtiquetando] = useState<{ variant_id: string; copias: string } | null>(null);
  const [imprimiendo, setImprimiendo] = useState(false);
  const [impreso, setImpreso] = useState<{ tono: 'ok' | 'err'; texto: string } | null>(null);
  const imprimirEtiqueta = async (r: Renglon, copias: string) => {
    setImprimiendo(true);
    setImpreso(null);
    try {
      setImpreso({ tono: 'ok', texto: await etiquetarProducto(sucursal.id, r, Number(copias), sesion?.usuario.role !== 'BODEGUERO') });
      setEtiquetando(null);
    } catch (err) {
      setImpreso({ tono: 'err', texto: (err as Error).message });
    } finally {
      setImprimiendo(false);
    }
  };

  const sumar = (v: Variante) => {
    setRenglones((rs) => {
      const i = rs.findIndex((r) => r.variant_id === v.variant_id);
      if (i < 0) return [{ variant_id: v.variant_id, sku: v.sku, nombre: v.nombre, esperado: null, cantidad: '1' }, ...rs];
      return rs.map((r, k) => (k === i ? { ...r, cantidad: String((Number(r.cantidad) || 0) + 1) } : r));
    });
    setQ('');
    setOpciones([]);
    setError('');
    campo.current?.focus();
  };
  /** Enter (o el escáner): si el código es de un solo producto, suma una pieza. */
  const escanear = (e: FormEvent) => {
    e.preventDefault();
    void porCodigo(q);
  };
  const porCodigo = async (codigo: string) => {
    const texto = codigo.trim();
    if (texto.length < 2) return;
    try {
      const r = await api.catalogo(sucursal.id, texto);
      const exacto = r.filter((v) => v.barcode === texto || v.sku?.toUpperCase() === texto.toUpperCase());
      if (exacto.length === 1 || r.length === 1) return sumar(exacto[0] ?? r[0]);
      setOpciones(r);
      setError(r.length ? '' : `Ningún producto coincide con «${texto}».`);
    } catch (err) {
      setError((err as Error).message);
    }
  };
  const guardar = async (lineas: Renglon[]) => {
    if (lineas.some((r) => r.cantidad === '' || !(Number(r.cantidad) >= 0))) return setError('Escribe cuántas piezas hay de cada producto (0 si no hay).');
    setOcupado(true);
    setError('');
    try {
      onGuardada(await api.contarUbicacion(conteo.id, ubicacion.ubicacion_id, lineas.map((r) => ({ variant_id: r.variant_id, sku: r.sku, nombre: r.nombre, cantidad: Number(r.cantidad) }))));
    } catch (err) {
      setError((err as Error).message);
      setOcupado(false);
    }
  };
  const total = renglones.reduce((s, r) => s + (Number(r.cantidad) || 0), 0);

  return (
    <Card title={`Contando ${ubicacion.codigo}`} right={<button className="btn" onClick={onCancelar}>Otra ubicación</button>}>
      <form className="linea" onSubmit={escanear}>
        <label className="field buscador">
          <span>Producto (escanea el código de barras o escribe nombre o SKU)</span>
          <div className="con-camara">
            <input ref={campo} value={q} onChange={(e) => { setQ(e.target.value); setOpciones([]); }} placeholder="Cada escaneo suma una pieza" autoFocus autoComplete="off" aria-label="Producto a contar" />
            <BotonCamara onCodigo={porCodigo} continuo titulo={`Contar ${ubicacion.codigo}`} />
          </div>
          {opciones.length > 0 && (
            <ul className="opciones">
              {opciones.map((v) => (
                <li key={v.variant_id}><button type="button" onClick={() => sumar(v)}>{v.nombre} <span className="mono muted">{v.sku ?? ''}</span></button></li>
              ))}
            </ul>
          )}
        </label>
        <button className="btn">Agregar</button>
      </form>
      {error && <p className="err" role="alert">{error}</p>}
      {impreso && <p className={impreso.tono} role={impreso.tono === 'err' ? 'alert' : 'status'}>{impreso.texto}{impreso.tono === 'err' && impreso.texto.includes('Etiquetas') ? <> <a className="enlace" href="#/etiquetas">Ir a Etiquetas</a></> : null}</p>}
      {!renglones.length && <p className="empty">Nada capturado. Si la ubicación está vacía, guárdala así.</p>}
      {renglones.length > 0 && (
        <ul className="contados">
          {renglones.map((r, i) => {
            const poner = (cantidad: string) => setRenglones((rs) => rs.map((x, k) => (k === i ? { ...x, cantidad } : x)));
            const n = Number(r.cantidad) || 0;
            return (
              <li key={r.variant_id}>
                <span className="contado-nombre">{r.nombre}<small className="mono muted">{r.sku ?? ''}{r.esperado !== null ? ` · el WMS espera ${num(r.esperado)}` : ''}</small></span>
                <span className="paso">
                  <button type="button" className="icono" aria-label={`Quitar una pieza de ${r.nombre}`} onClick={() => poner(String(Math.max(0, n - 1)))}>−</button>
                  <input inputMode="decimal" value={r.cantidad} onChange={(e) => poner(e.target.value.replace(',', '.'))} aria-label={`Piezas de ${r.nombre}`} />
                  <button type="button" className="icono" aria-label={`Sumar una pieza de ${r.nombre}`} onClick={() => poner(String(n + 1))}>+</button>
                </span>
                {etiquetando?.variant_id === r.variant_id ? (
                  <form className="contado-etiqueta" onSubmit={(e) => { e.preventDefault(); void imprimirEtiqueta(r, etiquetando.copias); }}>
                    <label className="field corto">
                      <span>Etiquetas</span>
                      <input inputMode="numeric" value={etiquetando.copias} onChange={(e) => setEtiquetando({ ...etiquetando, copias: e.target.value.replace(/\D/g, '') })} autoFocus aria-label={`Etiquetas de ${r.nombre}`} />
                    </label>
                    <button className="btn primary" disabled={imprimiendo || !(Number(etiquetando.copias) >= 1) || Number(etiquetando.copias) > COPIAS_MAX}>{imprimiendo ? 'Enviando…' : 'Imprimir'}</button>
                    <button type="button" className="btn" disabled={imprimiendo} onClick={() => setEtiquetando(null)}>Cancelar</button>
                  </form>
                ) : (
                  <button type="button" className="btn" aria-label={`Imprimir etiquetas de ${r.nombre}`} onClick={() => { setEtiquetando({ variant_id: r.variant_id, copias: String(Math.min(Math.max(Math.floor(n), 1), COPIAS_MAX)) }); setImpreso(null); }}>Etiquetar</button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      <div className="form-row">
        <button className="btn primary" disabled={ocupado} onClick={() => guardar(renglones)}>
          {renglones.length ? `Guardar ${ubicacion.codigo} · ${num(total)} piezas` : `Guardar ${ubicacion.codigo} vacía`}
        </button>
        {renglones.length > 0 && <button className="btn" disabled={ocupado} onClick={() => window.confirm(`¿Guardar ${ubicacion.codigo} como vacía?`) && guardar([])}>Está vacía</button>}
      </div>
    </Card>
  );
}
