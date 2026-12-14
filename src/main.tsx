import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { StoreProvider } from './domain/store';
import { SesionProvider } from './operacion/sesion';
import './styles.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <SesionProvider>
      <StoreProvider>
        <App />
      </StoreProvider>
    </SesionProvider>
  </StrictMode>,
);
