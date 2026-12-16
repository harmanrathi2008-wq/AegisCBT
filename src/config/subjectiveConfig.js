/**
 * HRTA Unified Subjective Questions Configuration
 * Centralized settings for source file limits, client-side optimization,
 * quality ladders, and upload limits.
 */

export const SUBJECTIVE_CONFIG = {
  // Maximum allowed source image input size (in Megabytes)
  MAX_SOURCE_IMAGE_MB: typeof process !== 'undefined' && process.env?.VITE_MAX_SUBJECTIVE_SOURCE_IMAGE_MB 
    ? parseFloat(process.env.VITE_MAX_SUBJECTIVE_SOURCE_IMAGE_MB) 
    : 100,

  // Default target compressed image size (in Megabytes)
  TARGET_IMAGE_MB: typeof process !== 'undefined' && process.env?.VITE_SUBJECTIVE_TARGET_IMAGE_MB 
    ? parseFloat(process.env.VITE_SUBJECTIVE_TARGET_IMAGE_MB) 
    : 10,

  // Maximum dimension bounds for source images (preserving aspect ratio)
  MAX_IMAGE_WIDTH: typeof process !== 'undefined' && process.env?.VITE_SUBJECTIVE_MAX_IMAGE_WIDTH 
    ? parseInt(process.env.VITE_SUBJECTIVE_MAX_IMAGE_WIDTH, 10) 
    : 3840,

  MAX_IMAGE_HEIGHT: typeof process !== 'undefined' && process.env?.VITE_SUBJECTIVE_MAX_IMAGE_HEIGHT 
    ? parseInt(process.env.VITE_SUBJECTIVE_MAX_IMAGE_HEIGHT, 10) 
    : 3840,

  // Multi-tier quality ladder for adaptive compression
  // Halts as soon as payload reaches target size without degrading equation legibility
  QUALITY_STEPS: [0.90, 0.82, 0.75, 0.68],

  // Fallback default for max handwritten pages per subjective question
  DEFAULT_MAX_IMAGES_PER_QUESTION: 5,

  // Allowed MIME types and extensions
  ALLOWED_MIME_TYPES: ['image/jpeg', 'image/png', 'image/webp'],
  ALLOWED_EXTENSIONS: ['.jpg', '.jpeg', '.png', '.webp'],

  // Magic byte signatures for client & server validation
  MAGIC_BYTES: {
    JPEG: [0xFF, 0xD8, 0xFF],
    PNG: [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A],
    WEBP_RIFF: [0x52, 0x49, 0x46, 0x46], // 'RIFF'
    WEBP_WEBP: [0x57, 0x45, 0x42, 0x50]  // 'WEBP' at offset 8
  },

  // QR Session Token Lifetime (in seconds)
  QR_TOKEN_TTL_SECONDS: 600 // 10 minutes
};

export default SUBJECTIVE_CONFIG;
