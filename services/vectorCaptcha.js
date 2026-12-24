import crypto from 'crypto';

/**
 * Pure-JS Vector Stroke Glyph Map (normalized 0..10 width x 0..14 height).
 * Renders distorted SVG <path> polylines with zero <text> nodes or plaintext chars in DOM.
 */
const GLYPH_STROKES = Object.freeze({
  '2': [[[1, 2], [5, 0], [9, 2], [9, 5], [1, 13], [9, 13]]],
  '3': [[[1, 2], [5, 0], [9, 2], [8, 6], [4, 7], [8, 8], [9, 12], [5, 14], [1, 12]]],
  '4': [[[8, 14], [8, 0], [1, 9], [10, 9]]],
  '5': [[[9, 0], [2, 0], [1, 6], [7, 6], [9, 9], [8, 13], [4, 14], [1, 12]]],
  '6': [[[8, 1], [4, 0], [1, 4], [1, 12], [5, 14], [9, 11], [8, 7], [4, 6], [1, 8]]],
  '7': [[[1, 0], [9, 0], [4, 14]]],
  '8': [[[5, 7], [1, 4], [2, 1], [5, 0], [8, 1], [9, 4], [5, 7], [1, 10], [2, 13], [5, 14], [8, 13], [9, 10], [5, 7]]],
  '9': [[[9, 5], [5, 7], [1, 5], [2, 1], [5, 0], [9, 2], [9, 11], [5, 14], [1, 12]]],
  'A': [[[1, 14], [5, 0], [9, 14]], [[2.5, 9], [7.5, 9]]],
  'B': [[[1, 0], [1, 14]], [[1, 0], [7, 0], [9, 2], [8, 6], [1, 7]], [[1, 7], [8, 8], [9, 11], [7, 14], [1, 14]]],
  'C': [[[9, 2], [5, 0], [1, 3], [1, 11], [5, 14], [9, 12]]],
  'D': [[[1, 0], [1, 14], [6, 14], [9, 10], [9, 4], [6, 0], [1, 0]]],
  'E': [[[9, 0], [1, 0], [1, 14], [9, 14]], [[1, 7], [7, 7]]],
  'F': [[[9, 0], [1, 0], [1, 14]], [[1, 7], [7, 7]]],
  'G': [[[9, 2], [5, 0], [1, 3], [1, 11], [5, 14], [9, 11], [9, 7], [5, 7]]],
  'H': [[[1, 0], [1, 14]], [[9, 0], [9, 14]], [[1, 7], [9, 7]]],
  'J': [[[8, 0], [8, 11], [5, 14], [1, 11]]],
  'K': [[[1, 0], [1, 14]], [[9, 0], [1, 8], [9, 14]]],
  'L': [[[1, 0], [1, 14], [9, 14]]],
  'M': [[[1, 14], [1, 0], [5, 8], [9, 0], [9, 14]]],
  'N': [[[1, 14], [1, 0], [9, 14], [9, 0]]],
  'P': [[[1, 14], [1, 0], [7, 0], [9, 3], [7, 7], [1, 7]]],
  'Q': [[[5, 0], [1, 3], [1, 11], [5, 14], [9, 11], [9, 3], [5, 0]], [[6, 10], [10, 14]]],
  'R': [[[1, 14], [1, 0], [7, 0], [9, 3], [7, 7], [1, 7]], [[5, 7], [9, 14]]],
  'S': [[[9, 2], [5, 0], [1, 2], [2, 6], [8, 8], [9, 12], [5, 14], [1, 12]]],
  'T': [[[0, 0], [10, 0]], [[5, 0], [5, 14]]],
  'U': [[[1, 0], [1, 11], [5, 14], [9, 11], [9, 0]]],
  'V': [[[1, 0], [5, 14], [9, 0]]],
  'W': [[[0, 0], [2.5, 14], [5, 6], [7.5, 14], [10, 0]]],
  'X': [[[1, 0], [9, 14]], [[9, 0], [1, 14]]],
  'Y': [[[1, 0], [5, 7], [9, 0]], [[5, 7], [5, 14]]],
  'Z': [[[1, 0], [9, 0], [1, 14], [9, 14]]]
});

function randSigned(maxAbs) {
  const scaled = Math.max(1, Math.round(Math.abs(maxAbs) * 10));
  return crypto.randomInt(-scaled, scaled + 1) / 10;
}

export function generateVectorCaptchaSvg(text) {
  const width = 180;
  const height = 52;
  const colors = ['#38bdf8', '#818cf8', '#c084fc', '#34d399', '#f472b6', '#fbbf24'];
  const cleanText = String(text || '').toUpperCase();

  const elements = [];

  // Background wave & decoy micro-arcs
  for (let i = 0; i < 6; i++) {
    const y1 = crypto.randomInt(2, height - 2);
    const y2 = crypto.randomInt(2, height - 2);
    const cy1 = crypto.randomInt(0, height);
    const cy2 = crypto.randomInt(0, height);
    const stroke = colors[crypto.randomInt(0, colors.length)];
    const sw = (1 + crypto.randomInt(0, 12) / 10).toFixed(1);
    elements.push(
      `<path d="M0,${y1} C55,${cy1} 125,${cy2} ${width},${y2}" stroke="${stroke}" stroke-width="${sw}" fill="none" opacity="0.32"/>`
    );
  }

  const spacing = width / (cleanText.length + 1);
  for (let i = 0; i < cleanText.length; i++) {
    const ch = cleanText[i];
    const strokes = GLYPH_STROKES[ch] || GLYPH_STROKES['8'];
    const baseX = spacing * (i + 0.55) + randSigned(2.5);
    const baseY = 14 + randSigned(3.5);
    const scaleX = 1.45 + crypto.randomInt(0, 25) / 100;
    const scaleY = 1.65 + crypto.randomInt(0, 25) / 100;
    const angleRad = ((crypto.randomInt(-16, 17)) * Math.PI) / 180;
    const cosA = Math.cos(angleRad);
    const sinA = Math.sin(angleRad);
    const color = colors[(i + crypto.randomInt(1, 5)) % colors.length];

    for (const poly of strokes) {
      const cmds = [];
      for (let pIdx = 0; pIdx < poly.length; pIdx++) {
        const [gx, gy] = poly[pIdx];
        const jx = (gx - 5 + randSigned(0.55)) * scaleX;
        const jy = (gy - 7 + randSigned(0.55)) * scaleY;
        const rx = baseX + 5 * scaleX + (jx * cosA - jy * sinA);
        const ry = baseY + 7 * scaleY + (jx * sinA + jy * cosA);
        const px = rx.toFixed(1);
        const py = ry.toFixed(1);
        if (pIdx === 0) {
          cmds.push(`M${px},${py}`);
        } else {
          // Quadratic curve perturbation for organic distortion against edge tracing
          const [prevGx, prevGy] = poly[pIdx - 1];
          const midJx = ((prevGx + gx) / 2 - 5 + randSigned(0.9)) * scaleX;
          const midJy = ((prevGy + gy) / 2 - 7 + randSigned(0.9)) * scaleY;
          const cx = (baseX + 5 * scaleX + (midJx * cosA - midJy * sinA)).toFixed(1);
          const cy = (baseY + 7 * scaleY + (midJx * sinA + midJy * cosA)).toFixed(1);
          cmds.push(`Q${cx},${cy} ${px},${py}`);
        }
      }
      elements.push(
        `<path d="${cmds.join(' ')}" stroke="${color}" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>`
      );
    }
  }

  // Fisher-Yates shuffle vector <path> emission order so DOM ordering does not match character order
  for (let i = elements.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    const tmp = elements[i];
    elements[i] = elements[j];
    elements[j] = tmp;
  }

  return (
    `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">` +
    `<rect width="100%" height="100%" fill="#030712" rx="8"/>` +
    `<rect width="100%" height="100%" fill="none" stroke="#1f2937" stroke-width="1.5" rx="8"/>` +
    elements.join('') +
    `</svg>`
  );
}
