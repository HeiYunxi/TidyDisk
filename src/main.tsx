import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { PetWidget } from './components/PetWidget';
import { PinnedImageView } from './components/PinnedImageView';
import { ToastProvider } from './components/ToastProvider';
import './index.css';

const rawHash = window.location.hash || '';
const isPetMode = rawHash === '#pet';
const pinMatch = rawHash.match(/^#pin=(.+)$/);
const pinId = pinMatch ? decodeURIComponent(pinMatch[1]) : null;

if (isPetMode) {
  document.documentElement.classList.add('pet-mode');
  document.body.classList.add('pet-mode');
} else if (pinId) {
  document.documentElement.classList.add('pin-mode');
  document.body.classList.add('pin-mode');
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    {isPetMode ? (
      <PetWidget />
    ) : pinId ? (
      <PinnedImageView pinId={pinId} />
    ) : (
      <ToastProvider>
        <App />
      </ToastProvider>
    )}
  </React.StrictMode>
);
