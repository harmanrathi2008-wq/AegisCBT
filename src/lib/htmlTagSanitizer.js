/**
 * Zero-dependency, linear-time O(N) HTML/XML/SVG tag tokenizer and sanitizer.
 * Replaces multi-character HTML filtering regexes with state-machine scanning
 * to eliminate parser differential bypasses, nested tag reconstruction, and ReDoS.
 */

const ASCII_ALPHA_RE = /^[A-Za-z]$/;
const TAG_NAME_CHAR_RE = /^[A-Za-z0-9:_-]$/;
const ATTR_NAME_CHAR_RE = /^[A-Za-z0-9:_.-]$/;
const WHITESPACE_RE = /^[\s\u0000-\u001F]$/;

function decodeBasicEntitiesForSchemeCheck(value) {
  return String(value || '')
    .replace(/&#(\d{1,7});?/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/&#x([0-9a-f]{1,6});?/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    })
    .replace(/[\s\u0000-\u001F\u007F]+/g, '')
    .toLowerCase();
}

const ALLOWED_URI_SCHEMES = new Set(['http:', 'https:', 'mailto:', 'tel:']);

export function isUnsafeUriAttributeValue(rawValue, { allowProtocolRelative = false, fragmentOnly = false } = {}) {
  const trimmedRaw = String(rawValue || '').trim();
  const normalized = decodeBasicEntitiesForSchemeCheck(rawValue);
  if (!normalized) return false;
  if (fragmentOnly) {
    return !trimmedRaw.startsWith('#');
  }
  if (
    normalized.startsWith('javascript:') ||
    normalized.startsWith('vbscript:') ||
    normalized.startsWith('data:')
  ) {
    return true;
  }
  if (!allowProtocolRelative) {
    if (trimmedRaw.startsWith('//') || trimmedRaw.startsWith('/\\') || normalized.startsWith('//') || normalized.startsWith('/\\')) {
      return true;
    }
  }
  // Strict scheme allowlisting: reject any explicit URI scheme outside http:, https:, mailto:, tel:
  const colonIdx = normalized.indexOf(':');
  if (colonIdx > 0) {
    const slashIdx = normalized.indexOf('/');
    const queryIdx = normalized.indexOf('?');
    const hashIdx = normalized.indexOf('#');
    const firstDelim = Math.min(
      slashIdx === -1 ? Infinity : slashIdx,
      queryIdx === -1 ? Infinity : queryIdx,
      hashIdx === -1 ? Infinity : hashIdx
    );
    if (colonIdx < firstDelim) {
      const scheme = normalized.slice(0, colonIdx + 1);
      if (!ALLOWED_URI_SCHEMES.has(scheme)) {
        return true;
      }
    }
  }
  return false;
}

function findTagClose(str, ltIndex) {
  let quote = '';
  for (let i = ltIndex + 1; i < str.length; i += 1) {
    const ch = str[i];
    if (quote) {
      if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === '<') {
      // Unquoted '<' inside a tag candidate indicates an earlier stray '<' or nested '<scr<script>'
      return { closeIdx: -1, innerLtIdx: i };
    } else if (ch === '>') {
      return { closeIdx: i, innerLtIdx: -1 };
    }
  }
  return { closeIdx: -1, innerLtIdx: -1 };
}

function parseTagHeader(tagInner, { allowLeadingWhitespace = false } = {}) {
  let idx = 0;
  if (allowLeadingWhitespace) {
    while (idx < tagInner.length && WHITESPACE_RE.test(tagInner[idx])) idx += 1;
  }
  let isClosing = false;
  if (tagInner[idx] === '/') {
    isClosing = true;
    idx += 1;
    if (allowLeadingWhitespace) {
      while (idx < tagInner.length && WHITESPACE_RE.test(tagInner[idx])) idx += 1;
    }
  }
  if (idx >= tagInner.length || !ASCII_ALPHA_RE.test(tagInner[idx])) {
    return null;
  }
  const nameStart = idx;
  while (idx < tagInner.length && TAG_NAME_CHAR_RE.test(tagInner[idx])) {
    idx += 1;
  }
  const tagName = tagInner.slice(nameStart, idx).toLowerCase();
  let attrSlice = tagInner.slice(idx);
  const trimmedEnd = attrSlice.trimEnd();
  const isSelfClosing = !isClosing && trimmedEnd.endsWith('/');
  if (isSelfClosing) {
    attrSlice = trimmedEnd.slice(0, -1);
  }
  return { tagName, isClosing, isSelfClosing, attrSlice };
}

function findClosingContainerTagEnd(str, fromIdx, targetTagName) {
  let pos = fromIdx;
  while (pos < str.length) {
    const lt = str.indexOf('<', pos);
    if (lt === -1) return -1;
    const { closeIdx, innerLtIdx } = findTagClose(str, lt);
    if (innerLtIdx !== -1) {
      pos = innerLtIdx;
      continue;
    }
    if (closeIdx === -1) {
      return -1;
    }
    const parsed = parseTagHeader(str.slice(lt + 1, closeIdx), { allowLeadingWhitespace: true });
    if (parsed && parsed.isClosing && parsed.tagName === targetTagName) {
      return closeIdx + 1;
    }
    pos = closeIdx + 1;
  }
  return -1;
}

function parseAttributesList(attrSlice) {
  const attrs = [];
  let i = 0;
  const len = attrSlice.length;
  while (i < len) {
    while (i < len && (WHITESPACE_RE.test(attrSlice[i]) || attrSlice[i] === '/')) {
      i += 1;
    }
    if (i >= len) break;
    const nameStart = i;
    while (i < len && ATTR_NAME_CHAR_RE.test(attrSlice[i])) {
      i += 1;
    }
    const rawName = attrSlice.slice(nameStart, i);
    if (!rawName) {
      i += 1;
      continue;
    }
    let j = i;
    while (j < len && WHITESPACE_RE.test(attrSlice[j])) j += 1;
    if (j < len && attrSlice[j] === '=') {
      j += 1;
      while (j < len && WHITESPACE_RE.test(attrSlice[j])) j += 1;
      let quote = '';
      let rawVal = '';
      if (j < len && (attrSlice[j] === '"' || attrSlice[j] === "'")) {
        quote = attrSlice[j];
        j += 1;
        const valStart = j;
        while (j < len && attrSlice[j] !== quote) j += 1;
        rawVal = attrSlice.slice(valStart, j);
        if (j < len && attrSlice[j] === quote) j += 1;
      } else {
        const valStart = j;
        while (j < len && !WHITESPACE_RE.test(attrSlice[j])) j += 1;
        rawVal = attrSlice.slice(valStart, j);
      }
      attrs.push({ rawName, lowerName: rawName.toLowerCase(), hasValue: true, quote, rawVal });
      i = j;
    } else {
      attrs.push({ rawName, lowerName: rawName.toLowerCase(), hasValue: false, quote: '', rawVal: '' });
    }
  }
  return attrs;
}

export function serializeSanitizedTag({ tagName, isClosing, isSelfClosing, attrs }) {
  if (isClosing) {
    return `</${tagName}>`;
  }
  let out = `<${tagName}`;
  for (const attr of attrs) {
    if (!attr.hasValue) {
      out += ` ${attr.rawName}`;
    } else if (attr.quote) {
      out += ` ${attr.rawName}=${attr.quote}${attr.rawVal}${attr.quote}`;
    } else {
      out += ` ${attr.rawName}=${attr.rawVal}`;
    }
  }
  if (isSelfClosing) {
    out += '/>';
  } else {
    out += '>';
  }
  return out;
}

function singlePassHtmlFilter(str, options) {
  const {
    containerTags = null,
    voidOrSelfStripTags = null,
    stripAllTags = false,
    allowLeadingWhitespace = false,
    transformAttributes = null
  } = options;

  let out = '';
  let i = 0;

  while (i < str.length) {
    const lt = str.indexOf('<', i);
    if (lt === -1) {
      out += str.slice(i);
      break;
    }
    if (lt > i) {
      out += str.slice(i, lt);
    }

    const { closeIdx, innerLtIdx } = findTagClose(str, lt);
    if (innerLtIdx !== -1) {
      // Check if an unclosed forbidden container tag starts right at lt
      const prefixCandidate = parseTagHeader(str.slice(lt + 1, innerLtIdx), { allowLeadingWhitespace });
      if (prefixCandidate && !prefixCandidate.isClosing && containerTags?.has(prefixCandidate.tagName)) {
        // Keep benign prefix? No — only if followed by '>' before '<' was it a real open tag; skip literal '<' prefix and restart at innerLtIdx
      }
      out += str.slice(lt, innerLtIdx);
      i = innerLtIdx;
      continue;
    }
    if (closeIdx === -1) {
      // Unclosed '<...' to EOF
      const restParsed = parseTagHeader(str.slice(lt + 1), { allowLeadingWhitespace });
      if (restParsed && (stripAllTags || containerTags?.has(restParsed.tagName) || voidOrSelfStripTags?.has(restParsed.tagName))) {
        break;
      }
      out += str.slice(lt);
      break;
    }

    const inner = str.slice(lt + 1, closeIdx);
    if (stripAllTags) {
      if (inner.trimStart().startsWith('!') || parseTagHeader(inner, { allowLeadingWhitespace: true }) || inner.length === 0) {
        i = closeIdx + 1;
        continue;
      }
      out += str.slice(lt, closeIdx + 1);
      i = closeIdx + 1;
      continue;
    }

    const parsed = parseTagHeader(inner, { allowLeadingWhitespace });
    if (!parsed) {
      out += str.slice(lt, closeIdx + 1);
      i = closeIdx + 1;
      continue;
    }

    if (!parsed.isClosing && containerTags?.has(parsed.tagName)) {
      if (parsed.isSelfClosing) {
        i = closeIdx + 1;
        continue;
      }
      const endOfBlock = findClosingContainerTagEnd(str, closeIdx + 1, parsed.tagName);
      if (endOfBlock !== -1) {
        i = endOfBlock;
      } else {
        // Unclosed container tag: drop through EOF
        i = str.length;
      }
      continue;
    }

    if (
      (parsed.isClosing && containerTags?.has(parsed.tagName)) ||
      voidOrSelfStripTags?.has(parsed.tagName)
    ) {
      i = closeIdx + 1;
      continue;
    }

    if (!parsed.isClosing && typeof transformAttributes === 'function' && parsed.attrSlice) {
      const attrs = parseAttributesList(parsed.attrSlice);
      const nextAttrs = transformAttributes(parsed.tagName, attrs);
      out += serializeSanitizedTag({
        tagName: parsed.tagName,
        isClosing: false,
        isSelfClosing: parsed.isSelfClosing,
        attrs: nextAttrs
      });
    } else {
      out += str.slice(lt, closeIdx + 1);
    }

    i = closeIdx + 1;
  }

  return out;
}

export function runLinearTagSanitizer(input, options = {}) {
  if (typeof input !== 'string' || !input) return '';
  let out = String(input);
  let prev = '';
  let passes = 0;
  do {
    prev = out;
    out = singlePassHtmlFilter(out, options);
    passes += 1;
  } while (out !== prev && passes < 32);
  return out;
}

export function stripHtmlTagsForPlainText(input) {
  if (input === null || input === undefined) return '';
  let out = runLinearTagSanitizer(String(input), { stripAllTags: true, allowLeadingWhitespace: true });
  out = out.split('<').join('').split('>').join('');
  return out;
}
