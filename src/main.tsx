import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { currentAircraft } from './config';
import { loadAircraft } from './aircraft/load';
import './styles.css';

// The configured aircraft's code and lesson data are chunks of their own, loaded alongside the app.
Promise.all([import('./App'), loadAircraft(currentAircraft())]).then(([{ App }]) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
