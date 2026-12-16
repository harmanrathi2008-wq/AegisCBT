import { useEffect } from 'react';
import { useLocation } from 'react-router-dom';
import { getRoamingFocus, PRISM_RGB_LUT, samplePrismColor, writeWaveDot } from '../utils/prismWaveMath';

const CARD_SELECTOR = '.aurora-border-card, .aurora-border-card-active, .aegis-card, .aegis-card-interactive';
const STEP_PX = 16;
const FRAME_INTERVAL_MS = 45;

export default function AegisCardWaveEngine() {
  const location = useLocation();

  useEffect(() => {
    // Keep active CBT exam terminal strictly distraction-free
    if (location.pathname.includes('/exam/') && location.pathname.endsWith('/start')) {
      return undefined;
    }

    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    const entries = new Map();
    const visibleCards = new Set();
    let phaseCounter = 0;
    let rafId = 0;
    let lastDrawMs = 0;
    let running = true;

    const scratchDot = {
      px: 0,
      py: 0,
      radius: 0,
      r: 0,
      g: 0,
      b: 0,
      colorIndex: 0,
      alpha: 0,
      crest: 0,
      centerBell: 0,
    };

    const resizeCardCanvas = (entry) => {
      const { card, canvas } = entry;
      const w = card.clientWidth;
      const h = card.clientHeight;
      if (w <= 0 || h <= 0) return;
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const targetW = Math.round(w * dpr);
      const targetH = Math.round(h * dpr);
      if (canvas.width !== targetW || canvas.height !== targetH) {
        canvas.width = targetW;
        canvas.height = targetH;
      }
      entry.width = w;
      entry.height = h;
      entry.dpr = dpr;
    };

    const drawEntry = (entry, timeSec) => {
      const { ctx, width, height, dpr, phaseOffset, ripples } = entry;
      if (!width || !height || !ctx) return;

      // Smoothly ease pointer hover intensity in/out
      entry.pointerStrength += (entry.pointerTarget - entry.pointerStrength) * 0.18;

      // Age active click ripples and prune expired ones
      const activeRipples = entry.activeRipples;
      activeRipples.length = 0;
      for (let i = ripples.length - 1; i >= 0; i--) {
        const ageSec = timeSec - ripples[i].startSec;
        if (ageSec > 0.72) {
          ripples.splice(i, 1);
        } else {
          activeRipples.push({ nx: ripples[i].nx, ny: ripples[i].ny, ageSec });
        }
      }

      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);

      // Ultra-light ~6% prism tint synchronized with roaming focus so circular particles stay crystal-clear
      const { f1x, f1y } = getRoamingFocus(timeSec, phaseOffset);
      const gx = width * f1x;
      const gy = height * f1y;
      const washR = Math.max(width, height) * 0.55;
      const [wr, wg, wb] = samplePrismColor((timeSec * 1.35 + phaseOffset) * 0.14);
      const wash = ctx.createRadialGradient(gx, gy, 0, gx, gy, washR);
      wash.addColorStop(0, `rgba(${wr}, ${wg}, ${wb}, 0.065)`);
      wash.addColorStop(0.55, 'rgba(37, 99, 235, 0.025)');
      wash.addColorStop(1, 'rgba(7, 9, 15, 0)');
      ctx.globalAlpha = 1;
      ctx.fillStyle = wash;
      ctx.fillRect(0, 0, width, height);

      // Clean uniform halftone particle matrix; scale step size on large cards so low-end devices stay responsive
      const adaptiveStep = Math.max(STEP_PX, Math.ceil(Math.sqrt((width * height) / 900)));
      const cols = Math.max(4, Math.floor(width / adaptiveStep));
      const rows = Math.max(4, Math.floor(height / adaptiveStep));
      const padX = (width - (cols - 1) * adaptiveStep) * 0.5;
      const padY = (height - (rows - 1) * adaptiveStep) * 0.5;

      for (let row = 0; row < rows; row++) {
        const y0 = padY + row * adaptiveStep;
        const ny = y0 / height;
        for (let col = 0; col < cols; col++) {
          const x0 = padX + col * adaptiveStep;
          const nx = x0 / width;

          writeWaveDot(
            nx,
            ny,
            timeSec,
            phaseOffset,
            width,
            height,
            scratchDot,
            entry.pointerX,
            entry.pointerY,
            entry.pointerStrength,
            activeRipples
          );
          if (scratchDot.alpha < 0.015 || scratchDot.radius < 0.25) continue;

          ctx.fillStyle = PRISM_RGB_LUT[scratchDot.colorIndex];
          ctx.globalAlpha = scratchDot.alpha;
          ctx.beginPath();
          ctx.arc(scratchDot.px, scratchDot.py, scratchDot.radius, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      ctx.globalAlpha = 1;
    };

    const startLoopIfNeeded = () => {
      if (!running || reducedMotion || document.hidden || visibleCards.size === 0 || rafId) return;
      rafId = window.requestAnimationFrame(tick);
    };

    const intersectionObserver = new IntersectionObserver(
      (list) => {
        for (const item of list) {
          const entry = entries.get(item.target);
          if (!entry) continue;
          if (item.isIntersecting) {
            visibleCards.add(item.target);
            resizeCardCanvas(entry);
            drawEntry(entry, performance.now() * 0.001);
          } else {
            visibleCards.delete(item.target);
          }
        }
        startLoopIfNeeded();
      },
      { rootMargin: '40px' }
    );

    const resizeObserver = new ResizeObserver((list) => {
      for (const item of list) {
        const entry = entries.get(item.target);
        if (!entry) continue;
        resizeCardCanvas(entry);
        if (reducedMotion || visibleCards.has(item.target)) {
          drawEntry(entry, performance.now() * 0.001);
        }
      }
    });

    const attachCard = (card) => {
      if (entries.has(card)) return;
      if (card.closest('[data-exam-terminal="true"]')) return;

      let canvas = card.querySelector(':scope > canvas.aegis-wave-canvas');
      if (!canvas) {
        canvas = document.createElement('canvas');
        canvas.className = 'aegis-wave-canvas';
        canvas.setAttribute('aria-hidden', 'true');
        canvas.style.position = 'absolute';
        canvas.style.inset = '0';
        canvas.style.width = '100%';
        canvas.style.height = '100%';
        canvas.style.pointerEvents = 'none';
        canvas.style.zIndex = '-1';
        canvas.style.borderRadius = 'inherit';
        card.prepend(canvas);
      }

      const ctx = canvas.getContext('2d', { alpha: true });
      const phaseOffset = (phaseCounter++ * 1.37) % 12;
      const entry = {
        card,
        canvas,
        ctx,
        width: 0,
        height: 0,
        dpr: 1,
        phaseOffset,
        pointerX: -1,
        pointerY: -1,
        pointerStrength: 0,
        pointerTarget: 0,
        ripples: [],
        activeRipples: [],
        cleanupPointer: null,
      };

      const canTilt3D =
        !reducedMotion &&
        typeof window !== 'undefined' &&
        window.matchMedia?.('(hover: hover)').matches &&
        (card.classList.contains('aurora-border-card') || card.classList.contains('aegis-card-interactive')) &&
        !card.querySelector('input, textarea, select');

      const onPointerMove = (ev) => {
        const rect = card.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const nx = Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width));
        const ny = Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height));
        entry.pointerX = nx;
        entry.pointerY = ny;
        entry.pointerTarget = 1;
        card.style.setProperty('--aegis-px', `${(nx * 100).toFixed(1)}%`);
        card.style.setProperty('--aegis-py', `${(ny * 100).toFixed(1)}%`);
        if (canTilt3D) {
          const rx = ((0.5 - ny) * 3.4).toFixed(2);
          const ry = ((nx - 0.5) * 3.8).toFixed(2);
          card.style.transform = `perspective(1050px) rotateX(${rx}deg) rotateY(${ry}deg) translateY(-3px)`;
        }
      };
      const onPointerLeave = () => {
        entry.pointerTarget = 0;
        if (canTilt3D) {
          card.style.transform = '';
        }
      };
      const onPointerDown = (ev) => {
        if (reducedMotion) return;
        const rect = card.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        if (entry.ripples.length >= 3) entry.ripples.shift();
        entry.ripples.push({
          nx: Math.max(0, Math.min(1, (ev.clientX - rect.left) / rect.width)),
          ny: Math.max(0, Math.min(1, (ev.clientY - rect.top) / rect.height)),
          startSec: performance.now() * 0.001,
        });
      };

      card.addEventListener('pointermove', onPointerMove, { passive: true });
      card.addEventListener('pointerleave', onPointerLeave, { passive: true });
      card.addEventListener('pointerdown', onPointerDown, { passive: true });
      entry.cleanupPointer = () => {
        card.removeEventListener('pointermove', onPointerMove);
        card.removeEventListener('pointerleave', onPointerLeave);
        card.removeEventListener('pointerdown', onPointerDown);
      };

      entries.set(card, entry);
      resizeCardCanvas(entry);
      intersectionObserver.observe(card);
      resizeObserver.observe(card);
      // Draw initial static frame once immediately; IntersectionObserver activates continuous wave only while in view
      drawEntry(entry, performance.now() * 0.001);
    };

    const scanDom = () => {
      const nodes = document.querySelectorAll(CARD_SELECTOR);
      nodes.forEach((node) => attachCard(node));

      // Prune detached cards
      for (const [card, entry] of entries.entries()) {
        if (!document.body.contains(card)) {
          intersectionObserver.unobserve(card);
          resizeObserver.unobserve(card);
          visibleCards.delete(card);
          if (entry.cleanupPointer) entry.cleanupPointer();
          if (entry.canvas.parentNode === card) {
            entry.canvas.remove();
          }
          entries.delete(card);
        }
      }
    };

    let scanTimerId = null;
    const scheduleScan = () => {
      if (scanTimerId !== null) return;
      scanTimerId = window.setTimeout(() => {
        scanTimerId = null;
        if (running) scanDom();
      }, 120);
    };

    scanDom();

    const mutationObserver = new MutationObserver((mutations) => {
      let needsScan = false;
      for (const m of mutations) {
        if (m.type !== 'childList') continue;
        for (const node of m.addedNodes) {
          if (node.nodeType === 1 && !node.classList?.contains('aegis-wave-canvas')) {
            needsScan = true;
            break;
          }
        }
        if (needsScan) break;
        for (const node of m.removedNodes) {
          if (node.nodeType === 1 && !node.classList?.contains('aegis-wave-canvas')) {
            needsScan = true;
            break;
          }
        }
        if (needsScan) break;
      }
      if (needsScan) scheduleScan();
    });
    mutationObserver.observe(document.body, { childList: true, subtree: true });

    const tick = (nowMs) => {
      rafId = 0;
      if (!running || reducedMotion || document.hidden || visibleCards.size === 0) return;
      if (nowMs - lastDrawMs >= FRAME_INTERVAL_MS) {
        lastDrawMs = nowMs;
        const timeSec = nowMs * 0.001;
        for (const card of visibleCards) {
          const entry = entries.get(card);
          if (entry) drawEntry(entry, timeSec);
        }
      }
      rafId = window.requestAnimationFrame(tick);
    };

    const onVisibilityChange = () => {
      if (!document.hidden) {
        startLoopIfNeeded();
      } else if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    startLoopIfNeeded();

    let lastKnownDpr = typeof window !== 'undefined' ? (window.devicePixelRatio || 1) : 1;
    const onViewportZoomOrResize = () => {
      const currentDpr = window.devicePixelRatio || 1;
      const dprChanged = Math.abs(currentDpr - lastKnownDpr) > 0.01;
      lastKnownDpr = currentDpr;
      if (dprChanged) {
        const timeSec = performance.now() * 0.001;
        for (const [, entry] of entries.entries()) {
          resizeCardCanvas(entry);
          if (reducedMotion || visibleCards.has(entry.card)) {
            drawEntry(entry, timeSec);
          }
        }
      }
    };
    window.addEventListener('resize', onViewportZoomOrResize, { passive: true });

    return () => {
      running = false;
      if (scanTimerId !== null) window.clearTimeout(scanTimerId);
      if (rafId) window.cancelAnimationFrame(rafId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('resize', onViewportZoomOrResize);
      mutationObserver.disconnect();
      intersectionObserver.disconnect();
      resizeObserver.disconnect();
      for (const [card, entry] of entries.entries()) {
        if (entry.cleanupPointer) entry.cleanupPointer();
        if (entry.canvas.parentNode === card) {
          entry.canvas.remove();
        }
      }
      entries.clear();
      visibleCards.clear();
    };
  }, [location.pathname]);

  return null;
}
