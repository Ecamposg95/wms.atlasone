import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { alSalir, api, borrarSesion, guardarSesion, haySesion, type Sesion, type Sucursal } from '../api/wms';
import { Card } from '../components/ui';

interface Valor {
  sesion: Sesion | null;
  sucursal: Sucursal | null;
  elegirSucursal: (id: number) => void;
  salir: () => void;
  /** `antes` corre con la sesión ya validada y antes de mostrar la app (animación del login). */
  entrar: (usuario: string, pin: string, antes?: () => Promise<void>) => Promise<void>;
  cargando: boolean;
}

const Ctx = createContext<Valor | null>(null);
const K_SUC = 'wms_sucursal';

export function SesionProvider({ children }: { children: ReactNode }) {
  const [sesion, setSesion] = useState<Sesion | null>(null);
  const [sucursalId, setSucursalId] = useState<number | null>(() => Number(localStorage.getItem(K_SUC)) || null);
  const [cargando, setCargando] = useState(haySesion);

  const cargar = useCallback(async () => {
    if (!haySesion()) return setCargando(false);
    setCargando(true);
    try {
      setSesion(await api.sesion());
    } catch {
      setSesion(null);
    } finally {
      setCargando(false);
    }
  }, []);

  useEffect(() => {
    cargar();
    const fuera = () => setSesion(null);
    alSalir.addEventListener('salir', fuera);
    return () => alSalir.removeEventListener('salir', fuera);
  }, [cargar]);

  const entrar = async (usuario: string, pin: string, antes?: () => Promise<void>) => {
    const r = await api.login(usuario, pin);
    if (!r.organization) throw new Error('Tu usuario no tiene organización en Atlas ONE.');
    guardarSesion(r.access_token, r.organization.id);
    const s = await api.sesion().catch((e) => {
      borrarSesion();
      throw e;
    });
    await antes?.();
    setSesion(s);
  };

  const salir = () => {
    borrarSesion();
    setSesion(null);
  };

  const elegirSucursal = (id: number) => {
    localStorage.setItem(K_SUC, String(id));
    setSucursalId(id);
  };

  const sucursal = sesion?.sucursales.find((s) => s.id === sucursalId) ?? sesion?.sucursales[0] ?? null;

  return <Ctx.Provider value={{ sesion, sucursal, elegirSucursal, salir, entrar, cargando }}>{children}</Ctx.Provider>;
}

export function useSesion() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useSesion fuera de SesionProvider');
  return v;
}

/** Las pantallas de operación exigen sesión de Atlas ONE y una sucursal. Sin sesión, App muestra el login a pantalla completa. */
export function ConSesion({ children }: { children: (s: { sesion: Sesion; sucursal: Sucursal }) => ReactNode }) {
  const { sesion, sucursal, cargando } = useSesion();
  if (cargando) return <p className="muted">Conectando con Atlas ONE…</p>;
  if (!sesion) return null;
  if (!sucursal) return <Card><p className="empty">Tu usuario no tiene una sucursal asignada en Atlas ONE.</p></Card>;
  return <>{children({ sesion, sucursal })}</>;
}
