import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { startApp } from './lib/app';
import './styles.css';

void startApp().then(() => {
  createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
});
