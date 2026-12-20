import React from 'react'
window.__buildVersion = '2.0.1';
import ReactDOM from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import './index.css'
import './styles/obsidian-holographic.css'
import './styles/signature-experience.css'
import './styles/saas-portal.css'
import './styles/aegis-blue-system.css'
import './styles/aegis-page-design.css'
import './styles/aegis-blue-system.css'
import './lib/dynamicFavicon'

// Global Anti-Drag & Context Menu Protection for all Images and Videos site-wide
if (typeof window !== 'undefined') {
  window.addEventListener('dragstart', (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === 'img' || tag === 'video' || tag === 'svg' || tag === 'canvas' || e.target?.closest('img, video, svg, canvas')) {
      e.preventDefault();
      return false;
    }
  }, true);

  window.addEventListener('contextmenu', (e) => {
    const tag = e.target?.tagName?.toLowerCase();
    if (tag === 'img' || tag === 'video' || e.target?.closest('img, video')) {
      e.preventDefault();
      return false;
    }
  }, true);
}

ReactDOM.createRoot(document.getElementById('root')).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
)

// Register high-speed Service Worker for instant public shell & static asset caching
if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  registerSW({
    immediate: true,
    onRegisterError() {
      // Non-fatal in unsupported private browsing contexts
    }
  });
}
