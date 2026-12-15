import { useSyncExternalStore } from 'react';
import { Icon } from '../components/ui';

/**
 * Tema claro (Niebla) u oscuro (Horizon). Se guarda en este navegador; mientras
 * la persona no elija, sigue al sistema. `index.html` pone el tema antes de
 * pintar para que no parpadee.
 */
export type Tema = 'claro' | 'oscuro';
const K = 'wms_tema';
const FONDO: Record<Tema, string> = { claro: '#ececf0', oscuro: '#050505' };
const sistema = window.matchMedia?.('(prefers-color-scheme: dark)');
const oyentes = new Set<() => void>();

function elegido(): Tema | null {
  try {
    const t = localStorage.getItem(K);
    return t === 'claro' || t === 'oscuro' ? t : null;
  } catch {
    return null;
  }
}
export const temaActual = (): Tema => elegido() ?? (sistema?.matches ? 'oscuro' : 'claro');

function aplicar() {
  const t = temaActual();
  document.documentElement.dataset.tema = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', FONDO[t]);
  oyentes.forEach((f) => f());
}
export function ponerTema(t: Tema) {
  try { localStorage.setItem(K, t); } catch { /* sin almacenamiento, vale por esta visita */ document.documentElement.dataset.tema = t; }
  aplicar();
}
sistema?.addEventListener?.('change', aplicar);
window.addEventListener('storage', (e) => e.key === K && aplicar()); // otra pestaña cambió el tema
aplicar();

export function useTema(): Tema {
  return useSyncExternalStore(
    (f) => { oyentes.add(f); return () => oyentes.delete(f); },
    () => (document.documentElement.dataset.tema === 'oscuro' ? 'oscuro' : 'claro'),
  );
}

/** Botón de sol/luna para alternar el tema. */
export function BotonTema({ className = 'icono' }: { className?: string }) {
  const tema = useTema();
  const otro: Tema = tema === 'oscuro' ? 'claro' : 'oscuro';
  return (
    <button type="button" className={className} onClick={() => ponerTema(otro)} aria-label={`Cambiar a tema ${otro}`} title={`Tema ${otro}`}>
      <Icon name={tema === 'oscuro' ? 'sol' : 'luna'} />
    </button>
  );
}
