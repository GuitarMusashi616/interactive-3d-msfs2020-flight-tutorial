import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { currentAircraft } from './config';
import { preloadData } from './data/schema';
import './styles.css';

// The lesson data of the configured aircraft is a chunk of its own, loaded alongside the app.
Promise.all([import('./App'), preloadData(currentAircraft())]).then(([{ App }]) =>
  createRoot(document.getElementById('root')!).render(
    <StrictMode>
      <App />
    </StrictMode>,
  ),
);
