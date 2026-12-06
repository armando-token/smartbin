import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { applySkinToDocument, getInitialSkin } from './utils/skin';
import { applyThemeToDocument, getInitialTheme } from './utils/theme';
import './styles.css';
import './styles/smartbin-calm.css';

applyThemeToDocument(getInitialTheme());
applySkinToDocument(getInitialSkin());

const rootEl = document.getElementById('root');
if (!rootEl) {
  throw new Error('Missing #root element');
}

createRoot(rootEl).render(
  <StrictMode>
    <App />
  </StrictMode>
);
