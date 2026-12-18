import DOMPurify from 'dompurify';

/**
 * Sanitizes SVG markup using DOMPurify with strict SVG-safe profile.
 * Strips script tags, malicious foreignObject injection, and javascript: handlers.
 */
export function sanitizeSvgContent(rawSvg) {
  if (!rawSvg || typeof rawSvg !== 'string') return '';

  let sanitized = '';
  if (typeof DOMPurify?.sanitize === 'function' && DOMPurify?.isSupported !== false) {
    sanitized = DOMPurify.sanitize(rawSvg, {
      USE_PROFILES: { svg: true, svgFilters: true },
      FORBID_TAGS: [
        'script', 'foreignObject', 'iframe', 'object', 'embed',
        'form', 'input', 'textarea', 'button', 'animate', 'set', 'mpath', 'meta', 'link', 'base'
      ],
      FORBID_ATTR: [
        'onload', 'onerror', 'onclick', 'onmouseover', 'onfocus', 'onblur',
        'onmouseenter', 'onmouseleave', 'onkeydown', 'onkeyup', 'onkeypress'
      ],
      ALLOW_UNKNOWN_PROTOCOLS: false,
      ALLOWED_URI_REGEXP: /^(?:https?:\/\/|#|\/(?![\/\\]))/i,
      ALLOW_DATA_ATTR: false
    });
  } else {
    // Defensive fixed-point sanitizer fallback for Node.js test / SSR environments where window is not present
    sanitized = rawSvg;
    let prev = '';
    for (let pass = 0; pass < 10 && sanitized !== prev; pass += 1) {
      prev = sanitized;
      sanitized = sanitized
        .replace(/<script\b[^>]*>[\s\S]*?<\/script[^>]*>/gi, '')
        .replace(/<foreignObject\b[^>]*>[\s\S]*?<\/foreignObject[^>]*>/gi, '')
        .replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe[^>]*>/gi, '')
        .replace(/<object\b[^>]*>[\s\S]*?<\/object[^>]*>/gi, '')
        .replace(/<embed\b[^>]*>[\s\S]*?<\/embed[^>]*>/gi, '')
        .replace(/<\/?(?:script|foreignObject|iframe|object|embed|animate|set|mpath|meta|link|base)\b[^>]*>/gi, '')
        .replace(/\son\w+\s*=\s*(?:'[^']*'|"[^"]*"|[^\s>]+)/gi, '')
        .replace(/\s(?:xlink:)?href\s*=\s*(?:'\s*(?:javascript|vbscript|data):[^']*'|"\s*(?:javascript|vbscript|data):[^"]*"|(?:javascript|vbscript|data):[^\s>]+)/gi, '')
        .replace(/\s(?:xlink:)?href\s*=\s*(?:"\s*(?:\/\/|\/\\)[^"]*"|'\s*(?:\/\/|\/\\)[^']*'|(?:\s*(?:\/\/|\/\\)[^\s>]*))/gi, '');
    }
  }

  // Strip external SSRF/exfiltration refs on <use> or <image> (allow local #fragment refs only)
  return sanitized.replace(
    /(<(?:use|image)\b[^>]*?)\s(?:xlink:)?href\s*=\s*(?:"(?!#)[^"]*"|'(?!#)[^']*'|[^"'\s>#][^\s>]*)/gi,
    '$1'
  );
}
