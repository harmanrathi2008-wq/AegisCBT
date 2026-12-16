/**
 * HRTA Dynamic Aurora Favicon Engine
 * Controls the browser tab favicon to display a spinning Blue-Green-White halo
 * during loading sequences, and snaps back to the official HRTA circle logo upon completion.
 */

const LOADING_AURORA_FAVICON_SVG = `data:image/svg+xml,%3Csvg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"%3E%3Cdefs%3E%3ClinearGradient id="g" x1="0%25" y1="0%25" x2="100%25" y2="100%25"%3E%3Cstop offset="0%25" stop-color="%233b82f6"/%3E%3Cstop offset="50%25" stop-color="%2310b981"/%3E%3Cstop offset="100%25" stop-color="%23ffffff"/%3E%3C/linearGradient%3E%3C/defs%3E%3Ccircle cx="16" cy="16" r="13" fill="none" stroke="url(%23g)" stroke-width="3.5" stroke-linecap="round" stroke-dasharray="60 25"%3E%3CanimateTransform attributeName="transform" type="rotate" from="0 16 16" to="360 16 16" dur="1s" repeatCount="indefinite"/%3E%3C/circle%3E%3C/svg%3E`;

const ORIGINAL_FAVICON = '/assets/brand/aegis-emblem.png';

export function setFaviconLoading(isLoading) {
  if (typeof document === 'undefined') return;

  try {
    let link = document.querySelector("link[rel*='icon']");
    if (!link) {
      link = document.createElement('link');
      link.rel = 'icon';
      document.head.appendChild(link);
    }

    if (isLoading) {
      link.type = 'image/svg+xml';
      link.href = LOADING_AURORA_FAVICON_SVG;
    } else {
      link.type = 'image/png';
      link.href = ORIGINAL_FAVICON;
    }
  } catch (e) {
    // Graceful fallback for restricted contexts
  }
}

// Initial boot sequence: Show animated spinning favicon briefly on load
if (typeof window !== 'undefined') {
  setFaviconLoading(true);

  const restoreFavicon = () => {
    setTimeout(() => {
      setFaviconLoading(false);
    }, 700);
  };

  if (document.readyState === 'complete') {
    restoreFavicon();
  } else {
    window.addEventListener('load', restoreFavicon, { once: true });
  }
}
