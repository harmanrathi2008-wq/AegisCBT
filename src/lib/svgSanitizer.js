import DOMPurify from 'dompurify';
import { isUnsafeUriAttributeValue, runLinearTagSanitizer } from './htmlTagSanitizer.js';

const SVG_CONTAINER_TAGS = new Set(['script', 'foreignobject', 'iframe', 'object', 'embed', 'style']);
const SVG_STRIP_TAGS = new Set(['animate', 'set', 'mpath', 'meta', 'link', 'base']);

/**
 * Sanitizes SVG markup using DOMPurify with strict SVG-safe profile.
 * Fails closed (returns '') when DOMPurify is unavailable or unsupported.
 * Strips script tags, malicious foreignObject injection, and external <use>/<image> SSRF refs.
 */
export function sanitizeSvgContent(rawSvg, { domPurify = DOMPurify } = {}) {
  if (!rawSvg || typeof rawSvg !== 'string') return '';

  if (typeof domPurify?.sanitize !== 'function' || domPurify?.isSupported === false) {
    return '';
  }

  const sanitized = domPurify.sanitize(rawSvg, {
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

  // Deterministic O(N) SVG/XML sanitizer & external <use>/<image> SSRF scrub
  return runLinearTagSanitizer(sanitized, {
    containerTags: SVG_CONTAINER_TAGS,
    voidOrSelfStripTags: SVG_STRIP_TAGS,
    allowLeadingWhitespace: true,
    transformAttributes: (tagName, attrs) => {
      const cleaned = [];
      for (const attr of attrs) {
        if (/^on[a-z]+$/i.test(attr.lowerName)) {
          continue;
        }
        if (attr.lowerName === 'href' || attr.lowerName === 'xlink:href') {
          const isExternalRefTag = tagName === 'use' || tagName === 'image';
          if (isUnsafeUriAttributeValue(attr.rawVal, { fragmentOnly: isExternalRefTag })) {
            continue;
          }
        }
        cleaned.push(attr);
      }
      return cleaned;
    }
  });
}
