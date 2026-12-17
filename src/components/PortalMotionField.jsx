import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';

const FRAME_INTERVAL = 1000 / 30;
const MAX_DPR = 1.25;

function randomBetween(min, max) {
  return min + Math.random() * (max - min);
}

function createParticles(width, height) {
  const count = Math.min(58, Math.max(16, Math.round((width * height) / 36000)));
  const edgeZones = [
    () => ({ x: randomBetween(0.02, 0.18), y: Math.random() }),
    () => ({ x: randomBetween(0.82, 0.98), y: Math.random() }),
    () => ({ x: randomBetween(0.16, 0.84), y: randomBetween(0.01, 0.13) }),
    () => ({ x: randomBetween(0.16, 0.84), y: randomBetween(0.87, 0.99) }),
  ];

  return Array.from({ length: count }, (_, index) => {
    const point = edgeZones[index % edgeZones.length]();
    return {
      x: point.x * width,
      y: point.y * height,
      phase: Math.random() * Math.PI * 2,
      drift: randomBetween(2, 9),
      radius: randomBetween(0.65, 1.7),
      alpha: randomBetween(0.12, 0.42),
      hue: Math.random() > 0.72 ? 164 : 198 + Math.random() * 20,
    };
  });
}

function createBurst(width, height, now) {
  const edge = Math.floor(Math.random() * 8);
  const insetX = Math.min(width * 0.12, 120);
  const insetY = Math.min(height * 0.12, 100);
  const anchors = [
    [insetX, insetY], [width - insetX, insetY],
    [insetX, height - insetY], [width - insetX, height - insetY],
    [insetX, height * 0.5], [width - insetX, height * 0.5],
    [width * 0.5, insetY], [width * 0.5, height - insetY],
  ];
  const [x, y] = anchors[edge];
  const count = width < 640 ? 8 : 13;

  return {
    x,
    y,
    startedAt: now,
    duration: 1450,
    shards: Array.from({ length: count }, (_, index) => ({
      angle: ((Math.PI * 2) / count) * index + randomBetween(-0.18, 0.18),
      speed: randomBetween(24, Math.min(width * 0.12, 105)),
      length: randomBetween(6, 19),
      width: randomBetween(2, 6),
      rotation: randomBetween(-0.8, 0.8),
      hue: Math.random() > 0.32 ? randomBetween(188, 205) : randomBetween(155, 174),
    })),
  };
}

function drawBurst(context, burst, now) {
  if (!burst) return;
  const age = now - burst.startedAt;
  const progress = age / burst.duration;
  if (progress < 0 || progress >= 1) return;

  const ease = 1 - Math.pow(1 - progress, 2.4);
  const fade = Math.pow(1 - progress, 1.35);

  context.save();
  context.globalCompositeOperation = 'lighter';
  for (const shard of burst.shards) {
    const distance = shard.speed * ease;
    const cx = burst.x + Math.cos(shard.angle) * distance;
    const cy = burst.y + Math.sin(shard.angle) * distance;
    const angle = shard.angle + shard.rotation * progress;
    const half = shard.length * 0.5;
    const tipX = cx + Math.cos(angle) * half;
    const tipY = cy + Math.sin(angle) * half;
    const baseX = cx - Math.cos(angle) * half;
    const baseY = cy - Math.sin(angle) * half;
    const wing = shard.width * (1 - progress * 0.55);
    const alpha = fade * 0.3;

    context.beginPath();
    context.moveTo(tipX, tipY);
    context.lineTo(baseX + Math.cos(angle + Math.PI / 2) * wing, baseY + Math.sin(angle + Math.PI / 2) * wing);
    context.lineTo(baseX + Math.cos(angle - Math.PI / 2) * wing, baseY + Math.sin(angle - Math.PI / 2) * wing);
    context.closePath();
    context.fillStyle = `hsla(${shard.hue}, 100%, 72%, ${alpha * 0.2})`;
    context.fill();
    context.strokeStyle = `hsla(${shard.hue}, 100%, 78%, ${alpha})`;
    context.lineWidth = 0.8;
    context.stroke();
  }

  const glowRadius = 5 + progress * 40;
  const glow = context.createRadialGradient(burst.x, burst.y, 0, burst.x, burst.y, glowRadius);
  glow.addColorStop(0, `rgba(117, 229, 255, ${fade * 0.2})`);
  glow.addColorStop(1, 'rgba(117, 229, 255, 0)');
  context.fillStyle = glow;
  context.fillRect(burst.x - glowRadius, burst.y - glowRadius, glowRadius * 2, glowRadius * 2);
  context.restore();
}

function drawScene(context, width, height, particles, now, burst, reducedMotion) {
  context.clearRect(0, 0, width, height);

  const atmosphere = context.createRadialGradient(width * 0.5, height * 0.5, 0, width * 0.5, height * 0.5, Math.max(width, height) * 0.72);
  atmosphere.addColorStop(0, 'rgba(15, 70, 126, 0.008)');
  atmosphere.addColorStop(0.62, 'rgba(9, 70, 117, 0.016)');
  atmosphere.addColorStop(1, 'rgba(5, 10, 20, 0)');
  context.fillStyle = atmosphere;
  context.fillRect(0, 0, width, height);

  const time = reducedMotion ? 0 : now * 0.00022;
  const points = particles.map((particle) => ({
    x: particle.x + Math.sin(time + particle.phase) * particle.drift,
    y: particle.y + Math.cos(time * 0.8 + particle.phase) * particle.drift,
    particle,
  }));

  context.save();
  context.globalCompositeOperation = 'lighter';
  for (let i = 0; i < points.length; i += 1) {
    const point = points[i];
    const shimmer = reducedMotion ? 1 : 0.68 + (Math.sin(time * 2 + point.particle.phase) + 1) * 0.16;
    for (let j = i + 1; j < points.length; j += 1) {
      const neighbor = points[j];
      const dx = point.x - neighbor.x;
      const dy = point.y - neighbor.y;
      const distance = Math.sqrt(dx * dx + dy * dy);
      if (distance > 126) continue;
      const lineAlpha = (1 - distance / 126) * 0.045;
      context.strokeStyle = `rgba(102, 190, 238, ${lineAlpha})`;
      context.lineWidth = 0.55;
      context.beginPath();
      context.moveTo(point.x, point.y);
      context.lineTo(neighbor.x, neighbor.y);
      context.stroke();
    }

    context.beginPath();
    context.arc(point.x, point.y, point.particle.radius, 0, Math.PI * 2);
    context.fillStyle = `hsla(${point.particle.hue}, 100%, 76%, ${point.particle.alpha * shimmer})`;
    context.fill();
  }
  if (!reducedMotion) drawBurst(context, burst, now);
  context.restore();
}

export default function PortalMotionField() {
  const canvasRef = useRef(null);
  const { pathname } = useLocation();
  const focusCriticalRoute = pathname.startsWith('/student/exam/') || pathname === '/timer' || pathname === '/study-timer' || pathname === '/stopwatch';

  useEffect(() => {
    if (focusCriticalRoute) return undefined;

    const pageRoot = document.querySelector('#root .min-h-screen') || document.querySelector('#root .h-screen');
    pageRoot?.classList.add('aegis-portal-page');
    const canvas = canvasRef.current;
    const context = canvas?.getContext('2d', { alpha: true });
    if (!canvas || !context) {
      pageRoot?.classList.remove('aegis-portal-page');
      return undefined;
    }

    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    let reducedMotion = motionPreference.matches;
    let width = 0;
    let height = 0;
    let dpr = 1;
    let particles = [];
    let burst = null;
    let nextBurstAt = 0;
    let animationFrame = 0;
    let lastFrameAt = 0;
    let disposed = false;

    const resize = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      canvas.width = Math.round(width * dpr);
      canvas.height = Math.round(height * dpr);
      canvas.style.width = `${width}px`;
      canvas.style.height = `${height}px`;
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      particles = createParticles(width, height);
      burst = null;
      nextBurstAt = performance.now() + randomBetween(3600, 6800);
      drawScene(context, width, height, particles, performance.now(), null, reducedMotion);
    };

    const schedule = () => {
      if (disposed || animationFrame || reducedMotion || document.visibilityState === 'hidden') return;
      animationFrame = window.requestAnimationFrame(render);
    };

    const render = (now) => {
      animationFrame = 0;
      if (disposed || document.visibilityState === 'hidden') return;
      if (now - lastFrameAt < FRAME_INTERVAL) {
        schedule();
        return;
      }
      lastFrameAt = now;
      if (!burst && now >= nextBurstAt) {
        burst = createBurst(width, height, now);
        nextBurstAt = now + randomBetween(9400, 14700);
      }
      if (burst && now - burst.startedAt >= burst.duration) burst = null;
      drawScene(context, width, height, particles, now, burst, false);
      schedule();
    };

    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden' && animationFrame) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      } else {
        lastFrameAt = 0;
        schedule();
      }
    };

    const onMotionPreferenceChange = (event) => {
      reducedMotion = event.matches;
      if (reducedMotion && animationFrame) {
        window.cancelAnimationFrame(animationFrame);
        animationFrame = 0;
      }
      drawScene(context, width, height, particles, performance.now(), null, reducedMotion);
      if (!reducedMotion) schedule();
    };

    resize();
    schedule();
    window.addEventListener('resize', resize, { passive: true });
    document.addEventListener('visibilitychange', onVisibilityChange);
    motionPreference.addEventListener?.('change', onMotionPreferenceChange);

    return () => {
      disposed = true;
      if (animationFrame) window.cancelAnimationFrame(animationFrame);
      window.removeEventListener('resize', resize);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      motionPreference.removeEventListener?.('change', onMotionPreferenceChange);
      pageRoot?.classList.remove('aegis-portal-page');
    };
  }, [focusCriticalRoute, pathname]);

  if (focusCriticalRoute) return null;

  return <canvas ref={canvasRef} className="aegis-portal-motion" aria-hidden="true" />;
}
