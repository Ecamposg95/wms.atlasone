import { createContext, useCallback, useContext, useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { alSalir, api, borrarSesion, guardarSesion, haySesion, type Sesion, type Sucursal } from '../api/wms';
import { Card } from '../components/ui';

interface Valor {
  sesion: Sesion | null;
  sucursal: Sucursal | null;
  elegirSucursal: (id: number) => void;
  salir: () => void;
  entrar: (usuario: string, pin: string) => Promise<void>;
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

  const entrar = async (usuario: string, pin: string) => {
    const r = await api.login(usuario, pin);
    if (!r.organization) throw new Error('Tu usuario no tiene organización en Atlas ONE.');
    guardarSesion(r.access_token, r.organization.id);
    const s = await api.sesion().catch((e) => {
      borrarSesion();
      throw e;
    });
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

/** Las pantallas de operación exigen sesión de Atlas ONE y una sucursal. */
export function ConSesion({ children }: { children: (s: { sesion: Sesion; sucursal: Sucursal }) => ReactNode }) {
  const { sesion, sucursal, cargando } = useSesion();
  if (cargando) return <p className="muted">Conectando con Atlas ONE…</p>;
  if (!sesion) return <Login />;
  if (!sucursal) return <Card><p className="empty">Tu usuario no tiene una sucursal asignada en Atlas ONE.</p></Card>;
  return <>{children({ sesion, sucursal })}</>;
}

function Login() {
  const { entrar } = useSesion();
  const [usuario, setUsuario] = useState('');
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setEnviando(true);
    try {
      await entrar(usuario.trim(), pin);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card title="Inicia sesión con tu usuario de Atlas ONE">
      <form className="settings" onSubmit={enviar}>
        <label>
          Usuario
          <input type="text" autoComplete="username" value={usuario} onChange={(e) => setUsuario(e.target.value)} required />
        </label>
        <label>
          PIN
          <input type="password" inputMode="numeric" autoComplete="current-password" value={pin} onChange={(e) => setPin(e.target.value)} required />
        </label>
        {error && <p className="err" role="alert">{error}</p>}
        <div>
          <button className="btn primary" disabled={enviando}>{enviando ? 'Entrando…' : 'Entrar'}</button>
        </div>
        <p className="muted note">Se necesita rol de bodega (bodeguero, gerente, administrador o dueño) y el módulo de logística encendido.</p>
      </form>
    </Card>
  );
}
