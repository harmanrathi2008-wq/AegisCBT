/**
 * HRTA Portal — Sovereign Tab Favicon & Dynamic Loading Indicator
 * 
 * Provides dynamic browser tab favicon animations during page loads,
 * navigation transitions, and API queries (similar to Slack, GitHub, Linear).
 */

import { useEffect } from 'react';

let animationFrameId = null;
let currentAngle = 0;
let loadingCount = 0;
let originalFaviconHref = '/assets/brand/aegis-emblem.png';

// Canvas-based lightweight spinner rendering (32x32)
let canvas = null;
let ctx = null;

function getCanvas() {
  if (typeof document === 'undefined') return null;
  if (!canvas) {
    canvas = document.createElement('canvas');
    canvas.width = 32;
    canvas.height = 32;
    ctx = canvas.getContext('2d');
  }
  return { canvas, ctx };
}

function getFaviconElement() {
  if (typeof document === 'undefined') return null;
  let link = document.querySelector("link[rel*='icon']");
  if (!link) {
    link = document.createElement('link');
    link.rel = 'icon';
    document.head.appendChild(link);
  }
  return link;
}

function renderLoadingFrame() {
  const cObj = getCanvas();
  if (!cObj) return;
  const { canvas: cv, ctx: cx } = cObj;

  // Clear canvas
  cx.clearRect(0, 0, 32, 32);

  // Background rounded badge (OLED jet-black)
  cx.fillStyle = '#030712';
  cx.beginPath();
  cx.roundRect(0, 0, 32, 32, 8);
  cx.fill();

  // Draw background ring
  cx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
  cx.lineWidth = 3.5;
  cx.beginPath();
  cx.arc(16, 16, 10, 0, Math.PI * 2);
  cx.stroke();

  // Draw spinning gradient arc
  currentAngle = (currentAngle + 0.18) % (Math.PI * 2);
  const startAngle = currentAngle;
  const endAngle = currentAngle + Math.PI * 1.35;

  const grad = cx.createLinearGradient(0, 0, 32, 32);
  grad.addColorStop(0, '#06b6d4');
  grad.addColorStop(0.5, '#3b82f6');
  grad.addColorStop(1, '#10b981');

  cx.strokeStyle = grad;
  cx.lineWidth = 3.5;
  cx.lineCap = 'round';
  cx.beginPath();
  cx.arc(16, 16, 10, startAngle, endAngle);
  cx.stroke();

  // Center glowing micro-dot
  cx.fillStyle = '#38bdf8';
  cx.beginPath();
  cx.arc(16, 16, 2.2, 0, Math.PI * 2);
  cx.fill();

  const link = getFaviconElement();
  if (link) {
    link.href = cv.toDataURL('image/png');
  }

  animationFrameId = requestAnimationFrame(renderLoadingFrame);
}

export function startFaviconLoading() {
  if (typeof window === 'undefined') return;
  loadingCount++;
  if (loadingCount === 1) {
    const link = getFaviconElement();
    if (link && !link.href.startsWith('data:')) {
      originalFaviconHref = link.href || '/assets/brand/aegis-emblem.png';
    }
    cancelAnimationFrame(animationFrameId);
    renderLoadingFrame();
  }
}

export function stopFaviconLoading() {
  if (typeof window === 'undefined') return;
  loadingCount = Math.max(0, loadingCount - 1);
  if (loadingCount === 0) {
    cancelAnimationFrame(animationFrameId);
    const link = getFaviconElement();
    if (link) {
      link.href = originalFaviconHref || '/assets/brand/aegis-emblem.png';
    }
  }
}

/**
 * React hook to bind favicon loading state to a component's lifecycle
 */
export function useDynamicTabFavicon(isLoading) {
  useEffect(() => {
    if (isLoading) {
      startFaviconLoading();
      return () => {
        stopFaviconLoading();
      };
    }
  }, [isLoading]);
}
