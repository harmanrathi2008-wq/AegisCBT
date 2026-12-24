import React from 'react'
window.__buildVersion = '2.0.1';
import ReactDOM from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import '@fontsource/plus-jakarta-sans/400.css'
import '@fontsource/plus-jakarta-sans/500.css'
import '@fontsource/plus-jakarta-sans/600.css'
import '@fontsource/plus-jakarta-sans/700.css'
import '@fontsource/plus-jakarta-sans/800.css'
import '@fontsource/jetbrains-mono/400.css'
import '@fontsource/jetbrains-mono/500.css'
import '@fontsource/jetbrains-mono/600.css'
import '@fontsource/jetbrains-mono/700.css'
import './index.css'
import './styles/obsidian-holographic.css'
import './styles/signature-experience.css'
import './styles/saas-portal.css'
import './styles/aegis-blue-system.css'
import './styles/aegis-page-design.css'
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
