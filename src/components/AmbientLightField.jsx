import React, { useEffect, useRef } from 'react';
import '../styles/ambient-light-field.css';

const FRAME_MS = 1000 / 30;
const MAX_DPR = 1.35;
const LEVELS = 12;

// Stable variation keeps the field coherent as the light travels through it.
function variation(index) {
  const value = Math.sin(index * 127.1 + 311.7) * 43758.5453;
  return value - Math.floor(value);
}

function makeGlow() {
  const sprite = document.createElement('canvas');
  sprite.width = 32;
  sprite.height = 48;
  const context = sprite.getContext('2d');
  if (!context) return null;
  context.save();
  context.scale(1, 1.5);
  const glow = context.createRadialGradient(16, 16, 0, 16, 16, 16);
  glow.addColorStop(0, 'rgba(139, 212, 255, .52)');
  glow.addColorStop(.2, 'rgba(57, 148, 255, .25)');
  glow.addColorStop(.55, 'rgba(30, 100, 255, .07)');
  glow.addColorStop(1, 'rgba(22, 78, 255, 0)');
  context.fillStyle = glow;
  context.fillRect(0, 0, 32, 32);
  context.restore();
  return sprite;
}

function makePalette() {
  return Array.from({ length: LEVELS }, (_, index) => {
    const t = index / (LEVELS - 1);
    const r = Math.round(52 + 185 * t * t);
    const g = Math.round(119 + 125 * t);
    return `rgba(${r}, ${g}, 255, ${(.08 + .8 * t).toFixed(3)})`;
  });
}

function buildColumns(width) {
  const spacing = width < 600 ? 15 : 19;
  const count = Math.ceil(width / spacing) + 1;
  return Array.from({ length: count }, (_, index) => ({
    x: index * spacing + (variation(index + 3) - .5) * 2,
    phase: variation(index + 21) * Math.PI * 2,
    weight: .72 + variation(index + 81) * .4,
    offset: variation(index + 123) * 3,
  }));
}

function paintField(context, width, height, columns, palette, glow, time, strength) {
  context.clearRect(0, 0, width, height);
  const paths = Array.from({ length: LEVELS }, () => []);
  const rowGap = width < 600 ? 23 : 27;
  const rows = Math.ceil(height / rowGap);
  const drift = time * .24;

  for (let row = 0; row <= rows; row += 1) {
    const y = row * rowGap + rowGap * .35;
    const ny = y / height;
    const left = .025 + .045 * Math.sin(ny * 7.2 - drift);
    const right = .975 - .05 * Math.sin(ny * 6.1 + drift * .8);
    const horizon = .89 + .035 * Math.sin(drift * .7 + ny * 2);
    for (let index = 0; index < columns.length; index += 1) {
      const column = columns[index];
      const nx = column.x / width;
      const leftBand = Math.exp(-Math.pow((nx - left) / .063, 2));
      const rightBand = Math.exp(-Math.pow((nx - right) / .07, 2));
      const lowerBand = Math.exp(-Math.pow((ny - horizon) / .14, 2));
      const ripple = .5 + .5 * Math.sin(nx * 15 - ny * 6 + drift);
      const envelope = .05 + .72 * Math.max(leftBand, rightBand) + .34 * lowerBand * ripple;
      const columnPulse = .65 + .35 * Math.sin(time * .62 + column.phase);
      const rowPulse = .78 + .22 * Math.sin(ny * 9 + column.phase * .6 - time * .42);
      const value = Math.min(1, envelope * column.weight * columnPulse * rowPulse * strength);
      const level = Math.min(LEVELS - 1, Math.floor(value * LEVELS));
      if (level < 1) continue;
      const length = (3 + value * 15) * (.8 + column.weight * .2);
      const cy = y + column.offset;
      paths[level].push([column.x, cy - length / 2, cy + length / 2]);
    }
  }

  if (glow) {
    context.save();
    context.globalAlpha = .65;
    for (let level = LEVELS - 3; level < LEVELS; level += 1) {
      for (const [x, top, bottom] of paths[level]) {
        context.drawImage(glow, x - 9, (top + bottom) / 2 - 15, 18, 30);
      }
    }
    context.restore();
  }
  context.lineCap = 'round';
  for (let level = 1; level < LEVELS; level += 1) {
    context.beginPath();
    context.strokeStyle = palette[level];
    context.lineWidth = level > 8 ? 2.7 : 2.1;
    for (const [x, top, bottom] of paths[level]) {
      context.moveTo(x, top);
      context.lineTo(x, bottom);
    }
    context.stroke();
  }
}

export default function AmbientLightField({ variant = 'landing' }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d', { alpha: true });
    if (!canvas || !context) return undefined;

    const preference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const palette = makePalette();
    const glow = makeGlow();
    let width = 0;
    let height = 0;
    let columns = [];
    let frame = 0;
    let lastFrame = 0;
    let elapsed = 0;
    let disposed = false;
    const strength = variant === 'login' ? .62 : 1;
    const draw = () => {
      if (width && height) paintField(context, width, height, columns, palette, glow, elapsed / 1000, strength);
    };
    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      width = Math.max(1, rect.width);
      height = Math.max(1, rect.height);
      const dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      columns = buildColumns(width);
      draw();
    };
    const tick = (now) => {
      frame = 0;
      if (disposed || preference.matches || document.hidden) return;
      if (!lastFrame) lastFrame = now;
      const delta = now - lastFrame;
      if (delta >= FRAME_MS) {
        elapsed += Math.min(delta, 100);
        lastFrame = now;
        draw();
      }
      frame = window.requestAnimationFrame(tick);
    };
    const sync = () => {
      if (frame) window.cancelAnimationFrame(frame);
      frame = 0;
      lastFrame = 0;
      if (!disposed && !preference.matches && !document.hidden) frame = window.requestAnimationFrame(tick);
      else draw();
    };
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(resize) : null;
    observer?.observe(canvas);
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', sync);
    preference.addEventListener?.('change', sync);
    resize();
    sync();
    return () => {
      disposed = true;
      if (frame) window.cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', sync);
      preference.removeEventListener?.('change', sync);
    };
  }, [variant]);

  return (
    <div className={`aegis-light-field aegis-light-field--${variant}`} aria-hidden="true">
      <canvas ref={canvasRef} />
    </div>
  );
}
