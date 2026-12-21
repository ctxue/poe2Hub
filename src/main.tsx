import React from 'react';
import { Toaster } from './components/ui/sonner';
import ReactDOM from 'react-dom/client';
import { App } from './App';
import { applyAppearance, readAppearance } from './lib/appearance';
import './shadcn.css';
import './styles.css';
import './theme.css';
import './features/characters/equipmentPage.css';
import './features/characters/gameTip.css';
import './layoutRefinement.css';
import './appearance.css';
applyAppearance(readAppearance());
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
    <Toaster />
  </React.StrictMode>,
);
