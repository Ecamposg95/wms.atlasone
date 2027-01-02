import { useCallback, useEffect, useState } from 'react';
import { api, type DiaBitacora, type DocumentoBitacora, type Sucursal } from '../api/wms';
import { Card, Pill } from '../components/ui';
import { useSesion } from './sesion';

/*
 * Bitácora con producto: lo que la libreta registró eligiendo un producto del
 * catálogo, agrupado como la tarjeta de papel F-WMS-01 (una por persona y por
 * día, salidas a la izquierda y entradas a la derecha). Cada lado movió la
 * existencia en Atlas ONE.
 */
const num = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 2 });
const fechaLarga = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString('es-MX', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const OFICINA = ['GERENTE', 'ADMINISTRADOR', 'DUEÑO'];
export const ROL: Record<string, string> = {
  DUEÑO: 'Dueño', ADMINISTRADOR: 'Administración', GERENTE: 'Gerencia', BODEGUERO: 'Bodega', CAJERO: 'Caja', VENDEDOR: 'Ventas',
  SOPORTE_OPERATIVO: 'Soporte',
};
export const TIPOS_SALIDA = [
  ['USO_INTERNO', 'Uso interno'],
  ['MERMA', 'Merma'],
  ['DEVOLUCION_PROVEEDOR', 'Devolución a proveedor'],
] as const;

/**
 * Lo registrado con producto del catálogo en el día: tarjetas por persona y
 * salidas por autorizar. La captura está en la libreta (libreta.tsx).
 */
export function Tarjetas({ sucursal, fecha, recarga }: { sucursal: Sucursal; fecha?: string; recarga: number }) {
  const { sesion } = useSesion();
  const [dia, setDia] = useState<Awaited<ReturnType<typeof api.bitacora>> | null>(null);
  const [errorDia, setErrorDia] = useState('');

  const cargar = useCallback(() => {
    setErrorDia('');
    api.bitacora(sucursal.id, fecha).then(setDia, (e: Error) => setErrorDia(e.message));
  }, [sucursal.id, fecha, recarga]);
  useEffect(cargar, [cargar]);

  const puedeAutorizar = OFICINA.includes(sesion?.usuario.role ?? '');

  return (
    <>
      {dia && dia.por_autorizar.length > 0 && (
        <Card title={`Salidas por autorizar · ${dia.por_autorizar.length}`}>
          <p className="muted note">
            Atlas ONE no descuenta una salida hasta que la autoriza gerencia, administración o el dueño. Mientras tanto las piezas quedan apartadas.
            {!puedeAutorizar && ' Tu usuario no puede autorizar: pídeselo a un responsable.'}
          </p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Folio</th>
                  <th>Persona</th>
                  <th>Producto</th>
                  <th className="r">Piezas</th>
                  <th>Capturó</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {dia.por_autorizar.map((d) => (
                  <tr key={d.id}>
                    <td className="mono">{d.folio}<br /><span className="muted">{d.atlas_folio}</span></td>
                    <td>{d.persona}<br /><span className="muted">{d.fecha}</span></td>
                    <td>
                      {d.lineas.map((l) => <div key={l.id}>{l.nombre} <span className="mono muted">× {num(l.cantidad)}</span></div>)}
                      {d.error && <div className="err">{d.error}</div>}
                    </td>
                    <td className="r mono">{num(d.piezas)}</td>
                    <td>{d.usuario}</td>
                    <td className="r">{puedeAutorizar && <Resolver doc={d} onListo={cargar} />}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}

      {(errorDia || (dia && dia.tarjetas.length > 0)) && (
      <Card title="Con producto del catálogo" right={<span className="muted">Movieron existencia en Atlas ONE</span>}>
        {errorDia && <p className="err" role="alert">{errorDia}</p>}
        {dia?.tarjetas.map((t) => (
          <article className="tarjeta" key={t.persona}>
            <header className="tarjeta-cabeza">
              <span className="eyebrow">Tarjeta de persona</span>
              <h3>{t.persona}</h3>
              <span className="muted">{fechaLarga(dia.fecha)} · {sucursal.nombre}</span>
            </header>
            <div className="tarjeta-lados">
              <LadoDia titulo="Salidas" docs={t.documentos.filter((d) => d.lado === 'SALIDA')} total={t.total_salidas} onCambio={cargar} />
              <LadoDia titulo="Entradas" docs={t.documentos.filter((d) => d.lado === 'ENTRADA')} total={t.total_entradas} onCambio={cargar} />
            </div>
          </article>
        ))}
      </Card>
      )}
    </>
  );
}

/** De dónde sale la lista de personas y cómo ponerla al día. */
export function NotaPersonal({ dia, onActualizado }: { dia: DiaBitacora; onActualizado: () => void }) {
  const [ocupado, setOcupado] = useState(false);
  const [error, setError] = useState('');
  const actualizar = async () => {
    setOcupado(true);
    setError('');
    try {
      await api.actualizarPersonal();
      onActualizado();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setOcupado(false);
    }
  };
  if (dia.puede_actualizar_personal)
    return (
      <small className="muted">
        {dia.personal.length} personas de Atlas ONE.{' '}
        <button type="button" className="enlace" disabled={ocupado} onClick={actualizar}>{ocupado ? 'Actualizando…' : 'Actualizar lista'}</button>
        {error && <span className="err"> {error}</span>}
      </small>
    );
  if (dia.personal.length === 0)
    return <small className="muted">Para elegir de una lista, un administrador o el dueño debe abrir la Bitácora una vez: el WMS copia de ahí al personal.</small>;
  return null;
}

export function Resultado({ d }: { d: DocumentoBitacora }) {
  const que = `${d.lado === 'ENTRADA' ? 'Entrada' : 'Salida'} ${d.folio} de ${d.persona} (${num(d.piezas)} ${d.piezas === 1 ? 'pieza' : 'piezas'})`;
  if (d.estado === 'APLICADA')
    return <p className="ok" role="status">{que}: aplicada en Atlas ONE como {d.atlas_folio}.{d.error ? ` ${d.error}` : ''}</p>;
  if (d.estado === 'POR_AUTORIZAR')
    return <p className="info" role="status">{que}: quedó por autorizar ({d.atlas_folio}). Las piezas están apartadas y se descuentan cuando un responsable la autorice.</p>;
  return <p className="err" role="alert">{que}: no se aplicó. {d.error ?? d.estado} Está abajo, en las tarjetas del día, para reintentar o descartar.</p>;
}

/* ───────────────────────────── Día ───────────────────────────── */

function LadoDia({ titulo, docs, total, onCambio }: { titulo: string; docs: DocumentoBitacora[]; total: number; onCambio: () => void }) {
  return (
    <section className={`lado lado-${titulo.toLowerCase()}`}>
      <h3>{titulo}</h3>
      {docs.length === 0 && <p className="muted note">Sin {titulo.toLowerCase()}.</p>}
      {docs.map((d) => (
        <div className="doc" key={d.id}>
          <div className="doc-cabeza">
            <span className="mono">{d.folio}</span>
            <Pill value={d.estado} />
            {d.atlas_folio && <span className="muted mono">{d.atlas_folio}</span>}
            {d.lado === 'SALIDA' && d.tipo_salida && <span className="muted">{TIPOS_SALIDA.find(([v]) => v === d.tipo_salida)?.[1]}{d.motivo ? ` · ${d.motivo}` : ''}</span>}
          </div>
          <table>
            <tbody>
              {d.lineas.map((l) => (
                <tr key={l.id} className={d.estado === 'RECHAZADA' ? 'tachado' : undefined}>
                  <td>{l.nombre}{l.sku && <> <span className="mono muted">{l.sku}</span></>}</td>
                  <td className="mono">{l.ubicacion ?? ''}</td>
                  <td className="r mono">{num(l.cantidad)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {d.error && <p className={d.estado === 'APLICADA' ? 'info' : 'err'}>{d.error}</p>}
          <p className="muted note">
            Capturó {d.usuario ?? '—'}{d.autorizo ? ` · autorizó ${d.autorizo}` : ''}
          </p>
          {(d.estado === 'ERROR' || d.estado === 'PENDIENTE') && (
            <div className="form-row">
              <Accion texto="Reintentar" ocupado="Reintentando…" hacer={() => api.reintentarBitacora(d.id)} onListo={onCambio} />
              <Accion texto="Descartar" ocupado="Descartando…" hacer={() => api.descartarBitacora(d.id)} onListo={onCambio} fantasma />
            </div>
          )}
        </div>
      ))}
      <p className="lado-total">
        <span className="eyebrow">Total {titulo.toLowerCase()}</span> <b className="mono">{num(total)}</b>
      </p>
    </section>
  );
}

function Resolver({ doc, onListo }: { doc: DocumentoBitacora; onListo: () => void }) {
  return (
    <div className="form-row fin">
      <Accion texto="Autorizar" ocupado="Autorizando…" hacer={() => api.autorizarBitacora(doc.id)} onListo={onListo} primario />
      <Accion
        texto="Rechazar"
        ocupado="Rechazando…"
        fantasma
        hacer={async () => {
          const nota = window.prompt(`¿Por qué se rechaza ${doc.folio}?`);
          if (!nota?.trim()) return;
          await api.rechazarBitacora(doc.id, nota.trim());
        }}
        onListo={onListo}
      />
    </div>
  );
}

function Accion({
  texto, ocupado, hacer, onListo, primario, fantasma,
}: { texto: string; ocupado: string; hacer: () => Promise<unknown>; onListo: () => void; primario?: boolean; fantasma?: boolean }) {
  const [activo, setActivo] = useState(false);
  return (
    <button
      className={`btn${primario ? ' primary' : ''}${fantasma ? ' ghost' : ''}`}
      disabled={activo}
      onClick={async () => {
        setActivo(true);
        try {
          await hacer();
          onListo();
        } catch (e) {
          alert((e as Error).message);
          onListo();
        } finally {
          setActivo(false);
        }
      }}
    >
      {activo ? ocupado : texto}
    </button>
  );
}
