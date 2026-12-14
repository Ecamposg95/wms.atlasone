import { createContext, useContext, useEffect, useReducer, useRef, type Dispatch, type ReactNode } from 'react';
import { reducer } from './reducer';
import { seed } from './seed';
import type { Action, State } from './types';

const KEY = 'atlas-wms-state-v1';

function load(): State {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const s = JSON.parse(raw) as State;
      if (s.locs && s.zones && s.settings) return s;
    }
  } catch {
    /* fall through to a fresh demo state */
  }
  return seed();
}

const Ctx = createContext<{ state: State; dispatch: Dispatch<Action> } | null>(null);

/** `activo={false}`: sin simulación ni guardado (producción sin demo). */
export function StoreProvider({ children, activo = true }: { children: ReactNode; activo?: boolean }) {
  const [state, dispatch] = useReducer(reducer, undefined, load);
  const latest = useRef(state);
  latest.current = state;

  useEffect(() => {
    if (!activo) return;
    const t = setInterval(() => {
      dispatch({ type: 'tick', ts: Date.now(), rnd: Array.from({ length: 12 }, Math.random) });
    }, 1000);
    const save = () => {
      try {
        localStorage.setItem(KEY, JSON.stringify(latest.current));
      } catch {
        /* storage full or unavailable: the demo keeps running in memory */
      }
    };
    const p = setInterval(save, 5000);
    window.addEventListener('pagehide', save);
    return () => {
      clearInterval(t);
      clearInterval(p);
      window.removeEventListener('pagehide', save);
    };
  }, [activo]);

  return <Ctx.Provider value={{ state, dispatch }}>{children}</Ctx.Provider>;
}

export function useStore() {
  const v = useContext(Ctx);
  if (!v) throw new Error('useStore must be used inside StoreProvider');
  return v;
}

export function resetDemo(dispatch: Dispatch<Action>) {
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
  dispatch({ type: 'reset', state: seed() });
}
