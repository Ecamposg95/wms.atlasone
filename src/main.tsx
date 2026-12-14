import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App, { MOSTRAR_DEMO } from './App';
import { StoreProvider } from './domain/store';
import { SesionProvider } from './operacion/sesion';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SesionProvider>
      <StoreProvider activo={MOSTRAR_DEMO}>
        <App />
      </StoreProvider>
    </SesionProvider>
  </StrictMode>,
);
