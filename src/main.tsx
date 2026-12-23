import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PetWidget } from './components/PetWidget';
import { ToastProvider } from './components/ToastProvider';
import './index.css';

const isPetMode = window.location.hash === '#pet';

if (isPetMode) {
  document.documentElement.classList.add('pet-mode');
  document.body.classList.add('pet-mode');
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isPetMode ? (
      <PetWidget />
    ) : (
      <ToastProvider>
        <App />
      </ToastProvider>
    )}
  </React.StrictMode>
);
