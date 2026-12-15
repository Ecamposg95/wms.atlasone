import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Icon } from '../components/ui';
import { crearLector } from './lector';

/** Tiempo que el mismo código no se vuelve a tomar: evita contar dos veces la misma pieza. */
const PAUSA_MISMO = 1800;
const ENTRE_CUADROS = 140;

function avisar() {
  navigator.vibrate?.(60);
  try {
    const Clase = window.AudioContext ?? (window as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Clase) return;
    const a = new Clase(), o = a.createOscillator(), g = a.createGain();
    o.frequency.value = 1320;
    g.gain.value = 0.08;
    o.connect(g).connect(a.destination);
    o.start();
    o.stop(a.currentTime + 0.09);
    o.onended = () => void a.close();
  } catch { /* sin sonido no pasa nada */ }
}

class SinCamara extends Error {}

function mensaje(e: unknown): string {
  if (e instanceof SinCamara) return e.message;
  const n = (e as { name?: string })?.name;
  if (n === 'NotAllowedError' || n === 'SecurityError') return 'El navegador no tiene permiso para usar la cámara. Actívalo en el candado de la barra de direcciones (Permisos → Cámara) y vuelve a intentar.';
  if (n === 'NotFoundError' || n === 'OverconstrainedError') return 'Este equipo no tiene una cámara disponible.';
  if (n === 'NotReadableError' || n === 'AbortError') return 'La cámara está ocupada por otra aplicación. Ciérrala y vuelve a intentar.';
  return 'No se pudo abrir la cámara.';
}

/**
 * Lector de códigos con la cámara, a pantalla completa. `continuo` deja la
 * cámara abierta y avisa de cada código (para contar o surtir); si no, se
 * cierra con el primero.
 */
function Visor({ titulo, continuo, onCodigo, onCerrar }: { titulo: string; continuo: boolean; onCodigo: (c: string) => void; onCerrar: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const flujo = useRef<MediaStream | null>(null);
  const [estado, setEstado] = useState<'abriendo' | 'leyendo' | 'error'>('abriendo');
  const [error, setError] = useState('');
  const [camaras, setCamaras] = useState<MediaDeviceInfo[]>([]);
  const [camara, setCamara] = useState<string | null>(null);
  const [linterna, setLinterna] = useState<boolean | null>(null);
  const [leidos, setLeidos] = useState<string[]>([]);
  // Las funciones del que llama cambian en cada render: se leen de una referencia para no reabrir la cámara.
  const al = useRef({ onCodigo, onCerrar });
  al.current = { onCodigo, onCerrar };

  useEffect(() => {
    let vivo = true;
    let reloj = 0;
    const ultimo = { codigo: '', hora: 0 };
    setEstado('abriendo');
    setLinterna(null);
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) throw new SinCamara('La cámara solo se puede usar con conexión segura (https).');
      const s = await navigator.mediaDevices.getUserMedia({
        audio: false,
        video: camara ? { deviceId: { exact: camara }, width: { ideal: 1280 }, height: { ideal: 720 } } : { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      if (!vivo) return s.getTracks().forEach((t) => t.stop());
      flujo.current = s;
      const v = video.current!;
      v.srcObject = s;
      await v.play().catch(() => {});
      const pista = s.getVideoTracks()[0];
      if ((pista.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) setLinterna(false);
      navigator.mediaDevices.enumerateDevices().then((d) => vivo && setCamaras(d.filter((x) => x.kind === 'videoinput')), () => {});
      const leer = await crearLector();
      if (!vivo) return;
      setEstado('leyendo');
      const cuadro = async () => {
        if (!vivo) return;
        let codigo: string | null = null;
        try {
          if (v.readyState >= 2) codigo = await leer(v);
        } catch { /* un cuadro malo no detiene la lectura */ }
        if (!vivo) return;
        const ahora = Date.now();
        if (codigo && (codigo !== ultimo.codigo || ahora - ultimo.hora > PAUSA_MISMO)) {
          ultimo.codigo = codigo;
          ultimo.hora = ahora;
          avisar();
          al.current.onCodigo(codigo);
          if (!continuo) return al.current.onCerrar();
          setLeidos((l) => [codigo!, ...l].slice(0, 30));
        } else if (codigo) ultimo.hora = ahora; // sigue a la vista: no cuenta de nuevo hasta que se retire
        reloj = window.setTimeout(cuadro, ENTRE_CUADROS);
      };
      void cuadro();
    })().catch((e) => {
      if (!vivo) return;
      setError(mensaje(e));
      setEstado('error');
    });
    return () => {
      vivo = false;
      clearTimeout(reloj);
      flujo.current?.getTracks().forEach((t) => t.stop());
      flujo.current = null;
    };
  }, [camara, continuo]);

  useEffect(() => {
    const tecla = (e: KeyboardEvent) => e.key === 'Escape' && al.current.onCerrar();
    window.addEventListener('keydown', tecla);
    const antes = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', tecla); document.body.style.overflow = antes; };
  }, []);

  const alternarLinterna = async () => {
    const pista = flujo.current?.getVideoTracks()[0];
    if (!pista || linterna === null) return;
    try {
      await pista.applyConstraints({ advanced: [{ torch: !linterna } as MediaTrackConstraintSet] });
      setLinterna(!linterna);
    } catch { setLinterna(null); }
  };
  const otraCamara = () => {
    const actual = flujo.current?.getVideoTracks()[0]?.getSettings().deviceId;
    const i = camaras.findIndex((c) => c.deviceId === actual);
    setCamara(camaras[(i + 1) % camaras.length].deviceId);
  };

  return createPortal(
    <div className="visor" role="dialog" aria-modal="true" aria-label={titulo}>
      <video ref={video} playsInline muted autoPlay />
      {estado !== 'error' && <div className="visor-mira" aria-hidden="true"><i /></div>}
      <header className="visor-barra">
        <b>{titulo}</b>
        <button className="icono" onClick={onCerrar} aria-label="Cerrar la cámara" autoFocus><Icon name="cerrar" /></button>
      </header>
      <footer className="visor-pie">
        {estado === 'abriendo' && <p role="status">Abriendo la cámara…</p>}
        {estado === 'error' && <p className="err" role="alert">{error}</p>}
        {estado === 'leyendo' && (
          <p role="status" aria-live="polite">
            {leidos.length
              ? <>{leidos.length} {leidos.length === 1 ? 'código leído' : 'códigos leídos'} · último <span className="mono">{leidos[0]}</span></>
              : 'Apunta al código de barras; se lee solo.'}
          </p>
        )}
        <div className="form-row">
          {linterna !== null && <button className="btn" onClick={alternarLinterna} aria-pressed={linterna}>{linterna ? 'Apagar luz' : 'Encender luz'}</button>}
          {camaras.length > 1 && <button className="btn" onClick={otraCamara}>Cambiar cámara</button>}
          <button className="btn primary" onClick={onCerrar}>{continuo && leidos.length ? 'Listo' : 'Cerrar'}</button>
        </div>
      </footer>
    </div>,
    document.body,
  );
}

/** Botón que abre la cámara para leer un código. Va junto al campo donde se escribiría. */
export function BotonCamara({
  onCodigo, continuo = false, titulo = 'Escanear código', grande = false,
}: { onCodigo: (codigo: string) => void; continuo?: boolean; titulo?: string; grande?: boolean }) {
  const [abierta, setAbierta] = useState(false);
  return (
    <>
      <button type="button" className={grande ? 'btn primary camara-grande' : 'btn camara'} onClick={() => setAbierta(true)} title={`${titulo} con la cámara`} aria-label={`${titulo} con la cámara`}>
        <Icon name="camara" />{grande && <span>Escanear con la cámara</span>}
      </button>
      {abierta && <Visor titulo={titulo} continuo={continuo} onCodigo={onCodigo} onCerrar={() => setAbierta(false)} />}
    </>
  );
}
