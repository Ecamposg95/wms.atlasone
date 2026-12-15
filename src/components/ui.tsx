import type { ReactNode } from 'react';
import type { Status } from '../domain/types';

const S = { fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const;

export function Icon({ name, size = 18 }: { name: string; size?: number }) {
  const paths: Record<string, ReactNode> = {
    overview: (
      <>
        <rect x="3" y="3" width="7" height="7" rx="1.5" />
        <rect x="14" y="3" width="7" height="7" rx="1.5" />
        <rect x="3" y="14" width="7" height="7" rx="1.5" />
        <rect x="14" y="14" width="7" height="7" rx="1.5" />
      </>
    ),
    inventory: <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM4 7.5l8 4.5 8-4.5M12 12v9" />,
    counts: (
      <path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M9 12l2 2 4-4" />
    ),
    rfid: (
      <>
        <circle cx="12" cy="12" r="2" />
        <path d="M8 8a5.5 5.5 0 000 8M16 8a5.5 5.5 0 010 8M5 5a10 10 0 000 14M19 5a10 10 0 010 14" />
      </>
    ),
    fleet: <path d="M20 4L4 11l7 2 2 7 7-16z" />,
    twin: <path d="M12 2l9 5v10l-9 5-9-5V7l9-5zM3 7l9 5 9-5M12 12v10" />,
    exceptions: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7.5v5.5M12 16.5v.01" />
      </>
    ),
    settings: (
      <>
        <circle cx="12" cy="12" r="3" />
        <path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M5.6 18.4l2.1-2.1M16.3 7.7l2.1-2.1" />
      </>
    ),
    bitacora: <path d="M6 3h12a1 1 0 011 1v16a1 1 0 01-1 1H6a1 1 0 01-1-1V4a1 1 0 011-1zM12 3v18M7.5 8h2M7.5 12h2M7.5 16h2M14.5 8h2M14.5 12h2M14.5 16h2" />,
    inventario: <path d="M3 8l9-5 9 5v8l-9 5-9-5V8zM3 8l9 5 9-5M12 13v8M7.5 5.5l9 5" />,
    recepcion: <path d="M3 13h4l2 3h6l2-3h4M5 13V6a1 1 0 011-1h12a1 1 0 011 1v7M12 7v6M9.5 10.5L12 13l2.5-2.5M3 13v5a1 1 0 001 1h16a1 1 0 001-1v-5" />,
    ubicaciones: <path d="M4 20V4M20 20V4M4 9h16M4 14.5h16M8 6.5h3M13 12h3M8 17.5h3" />,
    existencias: <path d="M4 6h16M4 12h16M4 18h10M17 16l2 2 3-3" />,
    conciliacion: <path d="M7 4L3 8l4 4M3 8h13a4 4 0 010 8h-1M17 20l4-4-4-4M21 16H8a4 4 0 010-8h1" />,
    plano: <path d="M3 4h18v16H3V4zM3 10h7M10 4v9M14 20v-7h7M14 13h-1" />,
    bodega3d: <path d="M12 2l9 5v10l-9 5-9-5V7l9-5zM3 7l9 5 9-5M12 12v10M7.5 4.5l9 5v4" />,
    sol: <path d="M12 16a4 4 0 100-8 4 4 0 000 8zM12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5.3 5.3l1.8 1.8M16.9 16.9l1.8 1.8M5.3 18.7l1.8-1.8M16.9 7.1l1.8-1.8" />,
    luna: <path d="M20 14.5A8 8 0 019.5 4a8 8 0 1010.5 10.5z" />,
    camara: <path d="M4 8a1 1 0 011-1h2.5l1.2-2h6.6l1.2 2H19a1 1 0 011 1v10a1 1 0 01-1 1H5a1 1 0 01-1-1V8zM12 16.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7z" />,
    escaner: <path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M7.5 9v6M10.5 9v6M13.5 9v6M16.5 9v6" />,
    conteo: <path d="M4 8V5a1 1 0 011-1h3M16 4h3a1 1 0 011 1v3M20 16v3a1 1 0 01-1 1h-3M8 20H5a1 1 0 01-1-1v-3M9 12l2 2 4-4" />,
    etiquetas: <path d="M3 12V4a1 1 0 011-1h8l9 9-9 9-9-9zM7.5 7.5v.01M13 9l-4 4M16 12l-4 4" />,
    productos: <path d="M4 7l8-4 8 4v10l-8 4-8-4zM4 7l8 4 8-4M12 11v10M8 5l8 4" />,
    inicio: <path d="M4 11l8-7 8 7M6 9.5V20h4v-6h4v6h4V9.5" />,
    historial: <path d="M4 12a8 8 0 108-8 8 8 0 00-6.2 3M4 4v4h4M12 8v4.5l3 2" />,
    reacomodo: <path d="M4 5h6v6H4zM14 13h6v6h-6zM10 8h4a3 3 0 013 3v2M15 10.5l2 2.5 2-2.5" />,
    traspasos: <path d="M3 8h14M13 4l4 4-4 4M21 16H7M11 12l-4 4 4 4" />,
    menu: <path d="M4 7h16M4 12h16M4 17h16" />,
    cerrar: <path d="M6 6l12 12M18 6L6 18" />,
    reducir: <path d="M4 5v14M20 12H9M13 8l-4 4 4 4" />,
    ampliar: <path d="M4 5v14M9 12h11M16 8l4 4-4 4" />,
    salir: <path d="M14 4h4a1 1 0 011 1v14a1 1 0 01-1 1h-4M10 8l-4 4 4 4M6 12h10" />,
    girar: <path d="M4 12a8 8 0 0114-5.3M20 4v4h-4M20 12a8 8 0 01-14 5.3M4 20v-4h4" />,
    mas: <path d="M12 5v14M5 12h14" />,
    menos: <path d="M5 12h14" />,
    ok: <path d="M5 12.5l4.5 4.5L19 7.5" />,
    warn: <path d="M12 4l9 16H3L12 4zM12 10v4.5M12 17.5v.01" />,
    pending: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 7v5l3 2" />
      </>
    ),
  };
  return (
    <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" strokeWidth={1.7} {...S}>
      {paths[name]}
    </svg>
  );
}

const LABEL: Record<string, string> = {
  verified: 'Verified',
  discrepancy: 'Discrepancy',
  pending: 'Pending',
  open: 'Open',
  resolved: 'Resolved',
  online: 'Online',
  offline: 'Offline',
  idle: 'Idle',
  en_route: 'En route',
  scanning: 'Scanning',
  charging: 'Charging',
  running: 'Running',
  done: 'Done',
  APLICADA: 'Aplicada',
  ERROR: 'Error',
  PENDIENTE: 'Pendiente',
  POR_AUTORIZAR: 'Por autorizar',
  RECHAZADA: 'Rechazada',
  CANCELADA: 'Descartada',
  SINCRONIZANDO: 'Enviando',
  EN_TRANSITO: 'En tránsito', RECIBIDO: 'Recibido', CON_DIFERENCIA: 'Con diferencia', BORRADOR: 'Borrador',
  CONTEO_ABIERTO: 'Contando', CONTEO_CERRADO: 'Por aplicar', CONTEO_APLICADO: 'Aplicado', CONTEO_CANCELADO: 'Cancelado',
  activa: 'Activa',
  inactiva: 'Inactiva',
};
const TONE: Record<string, 'good' | 'bad' | 'info' | 'mute'> = {
  verified: 'good', resolved: 'good', online: 'good', done: 'good',
  discrepancy: 'bad', open: 'bad', offline: 'bad',
  en_route: 'info', scanning: 'info', running: 'info',
  pending: 'mute', idle: 'mute', charging: 'mute',
  EN_TRANSITO: 'info', RECIBIDO: 'good', CON_DIFERENCIA: 'bad', BORRADOR: 'mute',
  CONTEO_ABIERTO: 'info', CONTEO_CERRADO: 'bad', CONTEO_APLICADO: 'good', CONTEO_CANCELADO: 'mute',
  APLICADA: 'good', activa: 'good', ERROR: 'bad', POR_AUTORIZAR: 'info', RECHAZADA: 'mute', CANCELADA: 'mute', SINCRONIZANDO: 'info', PENDIENTE: 'mute', inactiva: 'mute',
};
const ICON = { good: 'ok', bad: 'warn', info: 'fleet', mute: 'pending' };

export function Pill({ value }: { value: Status | string }) {
  const tone = TONE[value] ?? 'mute';
  return (
    <span className={`pill pill-${tone}`}>
      <Icon name={ICON[tone]} size={13} />
      {LABEL[value] ?? value}
    </span>
  );
}

export function Card({ title, right, children }: { title?: string; right?: ReactNode; children: ReactNode }) {
  return (
    <section className="card">
      {(title || right) && (
        <div className="card-head">
          {title && <h2>{title}</h2>}
          {right && <div className="card-tools">{right}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

export function ago(ts: number, now: number = Date.now()) {
  const s = Math.max(0, Math.round((now - ts) / 1000));
  if (s < 5) return 'just now';
  if (s < 60) return `${s} s ago`;
  if (s < 3600) return `${Math.floor(s / 60)} min ago`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ago`;
  return `${Math.floor(s / 86400)} d ago`;
}

export function ZoneSelect({
  zones, value, onChange, all,
}: { zones: string[]; value: string; onChange: (z: string) => void; all?: boolean }) {
  return (
    <label className="field">
      <span className="sr">Zone</span>
      <select value={value} onChange={(e) => onChange(e.target.value)}>
        {all && <option value="">All zones</option>}
        {zones.map((z) => (
          <option key={z} value={z}>
            Zone {z}
          </option>
        ))}
      </select>
    </label>
  );
}
