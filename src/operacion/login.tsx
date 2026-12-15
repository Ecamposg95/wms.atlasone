import { useState, type FormEvent } from 'react';
import { useSesion } from './sesion';
import './login.css';
import { BotonTema } from './tema';

/*
 * Login propio del WMS. Misma marca que el resto de Atlas ONE (tema Niebla:
 * tinta índigo, velo ember-índigo, Inter y JetBrains Mono), con un motivo de
 * bodega en lugar del atardecer del punto de venta: un rack visto de frente,
 * con una pieza recién acomodada y su ubicación.
 */
function MarcaAtlas() {
  return (
    <svg viewBox="0 0 375.71 340" fill="currentColor" aria-hidden="true">
      <polygon points="252.36 236.3 195.47 110.84 140.66 236.21 98.8 235.8 174.88 71.93 216.92 71.85 295.23 235.73 252.36 236.3" />
      <polygon points="235.1 264.18 156.85 264.18 169.04 236.37 222.59 236.45 235.1 264.18" />
      <path d="M322.77,271.46c-5.63,7.02-12.31,13.43-18.68,19.74-31,30.74-75.65,46.25-119.14,44.73-92.04-3.23-164.14-80-162.22-171.68C24.29,89.2,76.26,23.61,149.63,4.95,164.96,1.05,180.47-.39,196.78.09c49.74,1.45,95.91,25.54,126.33,64.35,47.43,60.52,48.14,146.58-.34,207.02ZM285.77,268.38c61.55-58.4,56.66-157.12-9.84-209.36-54.27-42.64-132.41-38.36-181.82,10.11-54.43,53.4-55.5,140.38-2.56,195.07,52.52,54.26,139.28,56.32,194.22,4.19Z" />
    </svg>
  );
}

/* Rack de 4 módulos × 4 niveles. Cada celda: cajas [ancho, alto, tono]; v = vidrio, i = índigo, l = lavanda, e = ember. */
type Caja = [number, number, 'v' | 'i' | 'l' | 'e'];
const X0 = 30, ANCHO = 115, PISO = 470, ALTO = 110;
const RACK: Caja[][][] = [
  // N1 (abajo) → N4 (arriba); en cada nivel, módulos 01 → 04
  [[[44, 62, 'v'], [40, 48, 'i']], [[86, 70, 'v']], [[40, 56, 'l'], [44, 74, 'v']], [[52, 44, 'v']]],
  [[[84, 54, 'v']], [[38, 66, 'i'], [42, 40, 'v']], [[46, 58, 'e']], [[40, 52, 'v'], [42, 46, 'l']]],
  [[[40, 48, 'v']], [], [[86, 62, 'v']], [[44, 58, 'i'], [38, 38, 'v']]],
  [[[42, 60, 'l'], [40, 44, 'v']], [[60, 50, 'v']], [[40, 42, 'v']], []],
];

function Rack() {
  let n = 0;
  return (
    <svg className="login-rack" viewBox="-14 0 548 512" role="img" aria-label="Rack de bodega con una pieza recién acomodada en la ubicación A-03-2-1">
      <defs>
        <linearGradient id="login-caja-e" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#FFB37A" /><stop offset=".55" stopColor="#F2622A" /><stop offset="1" stopColor="#C2410C" />
        </linearGradient>
        <linearGradient id="login-caja-i" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#4A3A7A" /><stop offset="1" stopColor="#2E2B5F" />
        </linearGradient>
      </defs>

      {/* Niveles y módulos, rotulados como en la app */}
      {[1, 2, 3, 4].map((nv) => (
        <text key={nv} className="login-rack__rotulo" x={X0 - 12} y={PISO - (nv - 1) * ALTO - 44} textAnchor="end">N{nv}</text>
      ))}
      {[1, 2, 3, 4].map((m) => (
        <text key={m} className="login-rack__rotulo" x={X0 + (m - 0.5) * ANCHO} y={PISO + 26} textAnchor="middle">0{m}</text>
      ))}

      {/* Cajas */}
      {RACK.map((nivel, i) =>
        nivel.map((celda, j) => {
          let x = X0 + j * ANCHO + 12;
          return celda.map(([w, h, tono], k) => {
            const caja = (
              <g key={`${i}-${j}-${k}`} className={`login-caja login-caja--${tono}`} style={{ animationDelay: `${120 + n++ * 45}ms` }}>
                <rect x={x} y={PISO - i * ALTO - 4 - h} width={w} height={h} rx="5" />
                <line x1={x + w / 2} x2={x + w / 2} y1={PISO - i * ALTO - 4 - h} y2={PISO - i * ALTO - 4 - h + Math.min(14, h / 3)} />
              </g>
            );
            x += w + 6;
            return caja;
          });
        }),
      )}

      {/* Estructura: postes, largueros y piso */}
      <g className="login-rack__estructura">
        {[0, 1, 2, 3, 4].map((p) => <line key={p} x1={X0 + p * ANCHO} x2={X0 + p * ANCHO} y1="28" y2={PISO} />)}
        {[1, 2, 3].map((l) => <line key={l} x1={X0} x2={X0 + 4 * ANCHO} y1={PISO - l * ALTO} y2={PISO - l * ALTO} />)}
        <line className="login-rack__piso" x1="-14" x2="534" y1={PISO} y2={PISO} />
      </g>

      {/* La pieza recién acomodada y su ubicación */}
      <g className="login-rack__etiqueta">
        <path d="M 310 302 V 276 H 322" />
        <circle cx="310" cy="302" r="3" />
        <rect x="322" y="262" width="176" height="28" rx="14" />
        <text x="410" y="280" textAnchor="middle">A-03-2-1 · 24 piezas</text>
      </g>
    </svg>
  );
}

const espera = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export function Login() {
  const { entrar } = useSesion();
  const [verificando, setVerificando] = useState(false);
  const [listo, setListo] = useState(false);
  const [usuario, setUsuario] = useState('');
  const [clave, setClave] = useState('');
  const [verClave, setVerClave] = useState(false);
  const [error, setError] = useState('');

  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    setVerificando(true);
    setError('');
    try {
      await entrar(usuario.trim(), clave, () => {
        setListo(true);
        return espera(600);
      });
    } catch (err) {
      setError((err as Error).message);
      setVerificando(false);
    }
  };

  return (
    <div className={`login${listo ? ' is-listo' : ''}`}>
      <div className="login-velo" aria-hidden="true"><i /><i /><i /></div>
      <div className="login-grano" aria-hidden="true" />
      <BotonTema className="login-tema" />

      <div className="login-marco">
        <main className="login-columna">
          <div className="login-marca">
            <MarcaAtlas />
            <span><b>Atlas</b> ONE WMS</span>
          </div>

          <div className="login-acceso">
            <p className="login-cejilla">Gestión de bodegas e inventarios</p>
            <h1 className="login-titular">Cada pieza, <em>en su ubicación.</em></h1>

            <form className="login-form" onSubmit={enviar}>
              <h2 className="login-titulo">Entra a tu almacén</h2>
              <div className="login-campo">
                <label htmlFor="login-user">Usuario</label>
                <input
                  id="login-user" type="text" value={usuario} onChange={(e) => setUsuario(e.target.value)}
                  autoComplete="username" autoCapitalize="none" spellCheck={false} autoFocus required
                />
              </div>
              <div className="login-campo">
                <div className="login-campo__fila">
                  <label htmlFor="login-pass">Contraseña</label>
                  <button type="button" className="login-ver" onClick={() => setVerClave((v) => !v)} aria-pressed={verClave}>
                    {verClave ? 'Ocultar' : 'Mostrar'}
                  </button>
                </div>
                <input
                  id="login-pass" type={verClave ? 'text' : 'password'} value={clave} onChange={(e) => setClave(e.target.value)}
                  autoComplete="current-password" required
                />
              </div>

              {error && <p className="login-error" role="alert">{error}</p>}

              <button type="submit" className="login-boton" disabled={verificando} aria-busy={verificando && !listo}>
                {verificando && !listo && <span className="login-boton__giro" aria-hidden="true" />}
                {listo ? 'Bienvenido' : verificando ? 'Verificando…' : 'Entrar'}
              </button>
              <p className="login-ayuda">Es tu mismo usuario de Atlas ONE, con rol de bodega.</p>
            </form>
          </div>

          <footer className="login-pie">
            <span>Atlas ONE / WMS</span>
            <a href="https://app.atlasone.com.mx">Ir a Atlas ONE ↗</a>
          </footer>
        </main>

        <aside className="login-vista">
          <Rack />
          <ul className="login-pasos" aria-label="Qué haces en el WMS">
            <li><span>01</span>Recibe</li>
            <li><span>02</span>Acomoda</li>
            <li><span>03</span>Cuadra con Atlas ONE</li>
          </ul>
        </aside>
      </div>
    </div>
  );
}
