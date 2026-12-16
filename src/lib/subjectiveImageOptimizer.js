/**
 * HRTA — Intelligent Client-Side Image Optimizer
 * Handles up to 100 MB source image input, multi-tier adaptive quality compression,
 * binary magic byte inspection, memory protection, and formula readability preservation.
 */

import { SUBJECTIVE_CONFIG } from '../config/subjectiveConfig.js';

/**
 * Inspects the initial bytes of a Blob/File to ensure it is genuine JPEG, PNG, or WebP.
 * @param {Blob|File} file 
 * @returns {Promise<{ valid: boolean, format: string|null }>}
 */
export async function inspectMagicBytes(file) {
  try {
    const slice = file.slice(0, 16);
    const buffer = await slice.arrayBuffer();
    const bytes = new Uint8Array(buffer);

    if (bytes.length < 4) return { valid: false, format: null };

    // Check JPEG (0xFF, 0xD8, 0xFF)
    if (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF) {
      return { valid: true, format: 'jpeg' };
    }

    // Check PNG (0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A)
    if (
      bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4E && bytes[3] === 0x47 &&
      bytes[4] === 0x0D && bytes[5] === 0x0A && bytes[6] === 0x1A && bytes[7] === 0x0A
    ) {
      return { valid: true, format: 'png' };
    }

    // Check WebP (RIFF at 0..3 and WEBP at 8..11)
    if (
      bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
      bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
    ) {
      return { valid: true, format: 'webp' };
    }

    return { valid: false, format: null };
  } catch (err) {
    console.warn('[ImageOptimizer] Magic byte inspection error:', err);
    return { valid: false, format: null };
  }
}

/**
 * Validates file size against maximum source limit (up to 100 MB).
 * @param {File} file 
 * @returns {{ valid: boolean, error?: string }}
 */
export function validateSourceFile(file) {
  if (!file) {
    return { valid: false, error: 'No file selected.' };
  }

  const maxBytes = SUBJECTIVE_CONFIG.MAX_SOURCE_IMAGE_MB * 1024 * 1024;
  if (file.size > maxBytes) {
    const sizeMB = (file.size / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `File size (${sizeMB} MB) exceeds the maximum allowed source input limit of ${SUBJECTIVE_CONFIG.MAX_SOURCE_IMAGE_MB} MB.`
    };
  }

  const name = (file.name || '').toLowerCase();
  const hasValidExt = SUBJECTIVE_CONFIG.ALLOWED_EXTENSIONS.some(ext => name.endsWith(ext));
  const hasValidMime = SUBJECTIVE_CONFIG.ALLOWED_MIME_TYPES.includes(file.type);

  if (!hasValidExt && !hasValidMime) {
    return {
      valid: false,
      error: 'Invalid file format. Only high-resolution JPEG, PNG, and WebP images are supported.'
    };
  }

  return { valid: true };
}

/**
 * Loads an HTMLImageElement safely with automatic object URL disposal.
 * @param {Blob|File} blob 
 * @returns {Promise<HTMLImageElement>}
 */
function loadImageElement(blob) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const objectUrl = URL.createObjectURL(blob);

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };

    img.onerror = (err) => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Failed to decode image data into browser buffer. The file may be corrupt.'));
    };

    img.src = objectUrl;
  });
}

/**
 * Converts canvas to Blob safely across browser implementations.
 * @param {HTMLCanvasElement} canvas 
 * @param {string} mimeType 
 * @param {number} quality 
 * @returns {Promise<Blob>}
 */
function canvasToBlob(canvas, mimeType, quality) {
  return new Promise((resolve, reject) => {
    try {
      canvas.toBlob(
        (blob) => {
          if (blob) resolve(blob);
          else reject(new Error('Canvas toBlob returned null'));
        },
        mimeType,
        quality
      );
    } catch (e) {
      reject(e);
    }
  });
}

/**
 * Converts a Blob to a Base64 data URL.
 * @param {Blob} blob 
 * @returns {Promise<string>}
 */
export function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

/**
 * Intelligently optimizes a handwritten subjective image up to 100 MB.
 * Preserves mathematical symbols, equations, chemical structures, and annotations.
 * 
 * @param {File|Blob} file - Source image (up to 100 MB)
 * @param {object} options - Custom overrides (optional)
 * @param {function} onProgress - Progress status callback (optional)
 * @returns {Promise<{
 *   blob: Blob,
 *   dataUrl: string,
 *   originalSizeBytes: number,
 *   optimizedSizeBytes: number,
 *   reductionPercentage: number,
 *   width: number,
 *   height: number,
 *   format: string
 * }>}
 */
export async function optimizeSubjectiveImage(file, options = {}, onProgress = null) {
  const originalSizeBytes = file.size;

  onProgress?.({ step: 'validating', message: 'Validating image header...' });

  // 1. Source file size and extension check
  const sourceValidation = validateSourceFile(file);
  if (!sourceValidation.valid) {
    throw new Error(sourceValidation.error);
  }

  // 2. Binary magic bytes check
  const magic = await inspectMagicBytes(file);
  if (!magic.valid) {
    throw new Error('Image validation failed: The file contains invalid or corrupted binary headers.');
  }

  onProgress?.({ step: 'decoding', message: 'Decoding high-resolution image...' });

  // 3. Decode image
  let img = null;
  try {
    img = await loadImageElement(file);
  } catch (err) {
    throw new Error(`Image decode failed: ${err.message}`);
  }

  const origWidth = img.naturalWidth || img.width;
  const origHeight = img.naturalHeight || img.height;

  if (!origWidth || !origHeight) {
    throw new Error('Invalid image dimensions detected.');
  }

  // 4. Calculate bounded dimensions preserving exact aspect ratio
  const maxW = options.maxWidth || SUBJECTIVE_CONFIG.MAX_IMAGE_WIDTH;
  const maxH = options.maxHeight || SUBJECTIVE_CONFIG.MAX_IMAGE_HEIGHT;
  let targetWidth = origWidth;
  let targetHeight = origHeight;

  if (targetWidth > maxW || targetHeight > maxH) {
    const ratio = Math.min(maxW / targetWidth, maxH / targetHeight);
    targetWidth = Math.round(targetWidth * ratio);
    targetHeight = Math.round(targetHeight * ratio);
  }

  onProgress?.({ step: 'resizing', message: `Resizing to ${targetWidth}x${targetHeight} preserving readability...` });

  // 5. Draw to high-quality canvas
  const canvas = document.createElement('canvas');
  canvas.width = targetWidth;
  canvas.height = targetHeight;
  const ctx = canvas.getContext('2d', { alpha: magic.format === 'png' });

  if (!ctx) {
    throw new Error('Browser 2D canvas context allocation failed.');
  }

  // High quality interpolation settings
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';

  // White background fill for transparent inputs when converting to JPEG
  if (magic.format !== 'png') {
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, targetWidth, targetHeight);
  }

  ctx.drawImage(img, 0, 0, targetWidth, targetHeight);

  // 6. Adaptive Multi-Pass Compression
  const targetMaxBytes = (options.targetMB || SUBJECTIVE_CONFIG.TARGET_IMAGE_MB) * 1024 * 1024;
  const qualitySteps = options.qualitySteps || SUBJECTIVE_CONFIG.QUALITY_STEPS;
  const outputMime = magic.format === 'png' && options.preservePng ? 'image/png' : 'image/jpeg';

  let selectedBlob = null;
  let bestQualityUsed = qualitySteps[0];

  onProgress?.({ step: 'compressing', message: 'Optimizing mathematical notation clarity...' });

  for (let i = 0; i < qualitySteps.length; i++) {
    const q = qualitySteps[i];
    try {
      const candidateBlob = await canvasToBlob(canvas, outputMime, q);
      bestQualityUsed = q;
      selectedBlob = candidateBlob;

      // Stop stepping if size is within target
      if (candidateBlob.size <= targetMaxBytes) {
        break;
      }
    } catch (compressErr) {
      console.warn(`[ImageOptimizer] Pass ${i} (q=${q}) failed:`, compressErr);
    }
  }

  if (!selectedBlob) {
    // Fallback: create standard blob
    selectedBlob = await canvasToBlob(canvas, 'image/jpeg', 0.80);
  }

  // Clean up canvas references to free GPU memory immediately
  canvas.width = 1;
  canvas.height = 1;

  const optimizedSizeBytes = selectedBlob.size;
  const reductionPercentage = Math.max(0, Number((((originalSizeBytes - optimizedSizeBytes) / originalSizeBytes) * 100).toFixed(1)));

  onProgress?.({
    step: 'completed',
    message: `Optimization complete (-${reductionPercentage}%)`,
    originalMB: (originalSizeBytes / (1024 * 1024)).toFixed(1),
    optimizedMB: (optimizedSizeBytes / (1024 * 1024)).toFixed(1)
  });

  const dataUrl = await blobToDataUrl(selectedBlob);

  return {
    blob: selectedBlob,
    dataUrl,
    originalSizeBytes,
    optimizedSizeBytes,
    reductionPercentage,
    width: targetWidth,
    height: targetHeight,
    format: outputMime === 'image/png' ? 'png' : 'jpeg',
    qualityUsed: bestQualityUsed
  };
}

export default optimizeSubjectiveImage;
