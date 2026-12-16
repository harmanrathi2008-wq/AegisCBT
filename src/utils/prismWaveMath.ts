export interface WaveDotSample {
  px: number;
  py: number;
  radius: number;
  r: number;
  g: number;
  b: number;
  colorIndex: number;
  alpha: number;
  crest: number;
  centerBell: number;
}

const PALETTE: Array<[number, number, number]> = [
  [37, 99, 235],   // Royal Sapphire (#2563EB)
  [34, 211, 238],  // Electric Cyan (#22D3EE)
  [16, 185, 129],  // Emerald (#10B981)
  [99, 102, 241],  // Indigo (#6366F1)
];

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function samplePrismColor(phase: number): [number, number, number] {
  const wrapped = ((phase % 1) + 1) % 1;
  const scaled = wrapped * PALETTE.length;
  const idx = Math.floor(scaled) % PALETTE.length;
  const nextIdx = (idx + 1) % PALETTE.length;
  const localT = scaled - Math.floor(scaled);
  const c0 = PALETTE[idx];
  const c1 = PALETTE[nextIdx];
  return [
    Math.round(lerp(c0[0], c1[0], localT)),
    Math.round(lerp(c0[1], c1[1], localT)),
    Math.round(lerp(c0[2], c1[2], localT)),
  ];
}

export const PRISM_LUT_SIZE = 64;
export const PRISM_RGB_LUT: string[] = Array.from({ length: PRISM_LUT_SIZE }, (_, i) => {
  const [r, g, b] = samplePrismColor(i / PRISM_LUT_SIZE);
  return `rgb(${r},${g},${b})`;
});

/**
 * Computes the normalized [0..1] coordinates of the primary and secondary
 * full-card roaming glow centers so the dot field and soft backdrop wash stay synced.
 */
export function getRoamingFocus(timeSec: number, phaseOffset: number): {
  f1x: number;
  f1y: number;
  f2x: number;
  f2y: number;
} {
  const t = timeSec * 1.35 + phaseOffset;
  return {
    f1x: 0.5 + 0.37 * Math.sin(t * 0.72),
    f1y: 0.5 + 0.35 * Math.cos(t * 0.56),
    f2x: 0.5 - 0.35 * Math.cos(t * 0.5 + 1.15),
    f2y: 0.5 + 0.33 * Math.sin(t * 0.64 + 0.75),
  };
}

export interface RippleEvent {
  nx: number;
  ny: number;
  ageSec: number;
}

/**
 * Computes subtle interactive boost from hover cursor proximity and recent card clicks.
 */
export function computePointerInteractionBoost(
  nx: number,
  ny: number,
  pointerX: number,
  pointerY: number,
  pointerStrength: number,
  ripples: ReadonlyArray<RippleEvent>
): { radiusBoost: number; alphaBoost: number } {
  let radiusBoost = 0;
  let alphaBoost = 0;

  if (pointerStrength > 0.01 && pointerX >= 0 && pointerY >= 0) {
    const pDist = Math.hypot(nx - pointerX, ny - pointerY);
    if (pDist < 0.34) {
      const hoverFactor = Math.exp(-(pDist * pDist) / 0.022) * pointerStrength;
      radiusBoost += hoverFactor * 0.65;
      alphaBoost += hoverFactor * 0.085;
    }
  }

  for (let i = 0; i < ripples.length; i++) {
    const rip = ripples[i];
    if (rip.ageSec < 0 || rip.ageSec > 0.7) continue;
    const progress = rip.ageSec / 0.7;
    const ringRadius = progress * 0.9;
    const dist = Math.hypot(nx - rip.nx, ny - rip.ny);
    const bandDelta = Math.abs(dist - ringRadius);
    if (bandDelta < 0.14) {
      const ringEnv = Math.cos((bandDelta / 0.14) * Math.PI * 0.5);
      const decay = 1 - progress;
      const strength = ringEnv * decay;
      radiusBoost += strength * 0.78;
      alphaBoost += strength * 0.11;
    }
  }

  return { radiusBoost, alphaBoost };
}

/**
 * Mutates `out` in-place with a crisp normal halftone dot whose size and luminous
 * crystal-emblem glow roam smoothly across the entire card without wavy distortion.
 */
export function writeWaveDot(
  nx: number,
  ny: number,
  timeSec: number,
  phaseOffset: number,
  width: number,
  height: number,
  out: WaveDotSample,
  pointerX = -1,
  pointerY = -1,
  pointerStrength = 0,
  ripples: ReadonlyArray<RippleEvent> = []
): WaveDotSample {
  const t = timeSec * 1.35 + phaseOffset;

  // Clean uniform halftone grid (no wavy sine-cosine distortion)
  out.px = nx * width;
  out.py = ny * height;

  // Dual smooth light fields roaming across all quadrants of the card
  const { f1x, f1y, f2x, f2y } = getRoamingFocus(timeSec, phaseOffset);
  const d1 = Math.hypot((nx - f1x) * 1.05, (ny - f1y) * 1.05);
  const d2 = Math.hypot((nx - f2x) * 1.15, (ny - f2y) * 1.15);

  const lobe1 = Math.exp(-(d1 * d1) / 0.13);
  const lobe2 = Math.exp(-(d2 * d2) / 0.1);
  const field = Math.min(1, Math.max(lobe1, lobe2 * 0.88) + 0.16 * lobe1 * lobe2);

  // Soft perimeter feather right at the rounded border only so glow still reaches corners
  const edgeDist = Math.min(nx, 1 - nx, ny, 1 - ny);
  const rawFeather = Math.max(0, Math.min(1, edgeDist / 0.08));
  const edgeFeather = rawFeather * rawFeather * (3 - 2 * rawFeather);

  const { radiusBoost, alphaBoost } = computePointerInteractionBoost(
    nx,
    ny,
    pointerX,
    pointerY,
    pointerStrength,
    ripples
  );

  // Crisp halftone particle sizing: fine 0.5px dots outside sweep, sharp 2.25px beads at focus (+ hover/ripple)
  out.radius = Math.min(
    2.95,
    (0.5 + field * 1.82 + radiusBoost) * (0.45 + 0.55 * edgeFeather)
  );

  // Smooth iridescent crystal-emblem gradient sweeping with the roaming lobes
  const colorPhase = nx * 0.48 + ny * 0.36 + t * 0.14 + (lobe1 - lobe2) * 0.16 + radiusBoost * 0.08;
  const wrapped = ((colorPhase % 1) + 1) % 1;
  out.colorIndex = Math.floor(wrapped * PRISM_LUT_SIZE) % PRISM_LUT_SIZE;
  const [r, g, b] = samplePrismColor(colorPhase);
  out.r = r;
  out.g = g;
  out.b = b;

  // Crisp clear particle opacity (~28% peak roaming focus, bounded <= 36% under pointer/ripple)
  out.alpha = Math.min(
    0.36,
    (0.028 + Math.pow(field, 1.02) * 0.272 + alphaBoost) * edgeFeather
  );
  out.crest = field;
  out.centerBell = lobe1;

  return out;
}

/**
 * Pure object-returning variant of writeWaveDot for tests and callers.
 */
export function computeWaveDot(
  nx: number,
  ny: number,
  timeSec: number,
  phaseOffset: number,
  width: number,
  height: number
): WaveDotSample {
  return writeWaveDot(nx, ny, timeSec, phaseOffset, width, height, {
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
  });
}
