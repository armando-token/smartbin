import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Base44App } from './App.js';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Base44App />
  </StrictMode>
);
