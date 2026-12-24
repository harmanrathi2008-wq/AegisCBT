/**
 * AegisCBT — Secure Bulk CSV Importer (Students & Question Banks)
 * Pure, decoupled RFC-4180 CSV parser and strict row validator supporting:
 *  - Dry-run preview with per-row validation errors before any DB write
 *  - Hard row count cap (MAX_IMPORT_ROWS = 500) and byte cap (2 MB) to prevent DoS
 *  - Formula/HTML sanitization to neutralize CSV injection and stored XSS payloads
 *  - LaTeX math preservation (`$...$`, `$$...$$`) in question stems and options
 */

import { isSafeEmailFormat } from './securityUtils.js';
import { runLinearTagSanitizer } from '../src/lib/htmlTagSanitizer.js';

const CSV_DANGEROUS_SELF_TAGS = new Set(['script', 'iframe', 'object', 'embed', 'style', 'svg', 'form', 'input']);

export const MAX_IMPORT_ROWS = 500;
export const MAX_CSV_BYTES = 2 * 1024 * 1024; // 2 MB

const ALLOWED_QUESTION_TYPES = new Set([
  'mcq_single',
  'mcq_multiple',
  'numerical',
  'numerical_integer',
  'numerical_decimal',
  'true_false',
  'subjective'
]);

/**
 * RFC-4180 compliant CSV parser supporting quoted fields, embedded commas,
 * escaped double quotes (`""`), and CRLF/LF line endings.
 */
export function parseCsvText(csvText) {
  const input = String(csvText || '').replace(/^\uFEFF/, ''); // Strip UTF-8 BOM
  if (Buffer.byteLength(input, 'utf8') > MAX_CSV_BYTES) {
    throw new Error(`CSV payload exceeds maximum size of ${MAX_CSV_BYTES / (1024 * 1024)} MB.`);
  }

  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    const next = input[i + 1];

    if (inQuotes) {
      if (ch === '"' && next === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\r' && next === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
      i++;
    } else if (ch === '\n' || ch === '\r') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  // Drop empty trailing lines
  return rows.filter((r) => r.some((cell) => String(cell).trim() !== ''));
}

/**
 * Sanitizes imported cell text: trims control chars, strips dangerous HTML tags,
 * and neutralizes leading spreadsheet formula prefixes when `blockFormulaPrefix` is true.
 */
export function sanitizeImportCell(value, { maxLen = 500, blockFormulaPrefix = true } = {}) {
  let str = String(value ?? '').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '');
  str = runLinearTagSanitizer(str, {
    voidOrSelfStripTags: CSV_DANGEROUS_SELF_TAGS,
    allowLeadingWhitespace: true
  }).trim();

  if (blockFormulaPrefix && /^[=+\-@\t\r]/.test(str)) {
    str = str.replace(/^[=+\-@\t\r]+/, '').trim();
  }
  return str.slice(0, maxLen);
}

function mapHeaders(headerRow) {
  return headerRow.map((h) => {
    let key = String(h || '')
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_');
    while (key.startsWith('_')) key = key.slice(1);
    while (key.endsWith('_')) key = key.slice(0, -1);
    return key;
  });
}

/**
 * Parses and validates a Student Roster CSV.
 * Required columns: `full_name`, `application_id`
 * Optional columns: `email`, `dob` (YYYY-MM-DD), `phone`, `batch_name`
 */
export function parseAndValidateStudentsCsv(csvText) {
  const matrix = parseCsvText(csvText);
  if (matrix.length < 2) {
    return {
      ok: false,
      error: 'CSV must contain a header row and at least one student row.',
      validRows: [],
      errors: []
    };
  }

  const headers = mapHeaders(matrix[0]);
  const dataRows = matrix.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `Import exceeds maximum of ${MAX_IMPORT_ROWS} rows per batch (received ${dataRows.length}).`,
      validRows: [],
      errors: []
    };
  }

  const validRows = [];
  const errors = [];
  const seenAppIds = new Set();

  dataRows.forEach((cols, idx) => {
    const lineNum = idx + 2;
    const obj = Object.create(null);
    headers.forEach((h, cIdx) => {
      if (!h || h === '__proto__' || h === 'constructor' || h === 'prototype') return;
      Object.defineProperty(obj, h, {
        value: cols[cIdx] ?? '',
        enumerable: true,
        writable: true,
        configurable: true
      });
    });

    const fullName = sanitizeImportCell(obj.full_name || obj.name || '', { maxLen: 120 });
    const applicationId = sanitizeImportCell(obj.application_id || obj.roll_no || obj.student_id || '', { maxLen: 64 }).toUpperCase();
    const email = sanitizeImportCell(obj.email || '', { maxLen: 180 }).toLowerCase();
    const dob = sanitizeImportCell(obj.dob || obj.date_of_birth || '', { maxLen: 20 });
    const phone = sanitizeImportCell(obj.phone || obj.mobile || '', { maxLen: 24, blockFormulaPrefix: false }).replace(/[^0-9+\-\s]/g, '');
    const batchName = sanitizeImportCell(obj.batch_name || obj.batch || '', { maxLen: 80 });

    const rowErrors = [];
    if (!fullName || fullName.length < 2) rowErrors.push('full_name is required (min 2 chars)');
    if (!applicationId || !/^[A-Z0-9._\-]{3,64}$/.test(applicationId)) {
      rowErrors.push('application_id must be 3-64 alphanumeric/._- chars');
    } else if (seenAppIds.has(applicationId)) {
      rowErrors.push(`duplicate application_id "${applicationId}" in CSV`);
    }
    if (email && !isSafeEmailFormat(email)) {
      rowErrors.push('invalid email format');
    }
    if (dob && !/^\d{4}-\d{2}-\d{2}$/.test(dob)) {
      rowErrors.push('dob must follow YYYY-MM-DD format');
    }

    if (rowErrors.length > 0) {
      errors.push({ line: lineNum, reasons: rowErrors });
      return;
    }

    seenAppIds.add(applicationId);
    validRows.push({
      full_name: fullName,
      application_id: applicationId,
      email: email || null,
      dob: dob || null,
      phone: phone || null,
      batch_name: batchName || null
    });
  });

  return {
    ok: errors.length === 0 && validRows.length > 0,
    totalRows: dataRows.length,
    validCount: validRows.length,
    errorCount: errors.length,
    validRows,
    errors
  };
}

/**
 * Parses and validates an Exam Question Bank CSV (preserves LaTeX math `$...$`).
 * Required columns: `question_text`, `question_type`, `correct_answer`
 * Optional columns: `option_a`, `option_b`, `option_c`, `option_d`, `positive_marks`, `negative_marks`, `topic`
 */
export function parseAndValidateQuestionsCsv(csvText) {
  const matrix = parseCsvText(csvText);
  if (matrix.length < 2) {
    return {
      ok: false,
      error: 'CSV must contain a header row and at least one question row.',
      validRows: [],
      errors: []
    };
  }

  const headers = mapHeaders(matrix[0]);
  const dataRows = matrix.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) {
    return {
      ok: false,
      error: `Import exceeds maximum of ${MAX_IMPORT_ROWS} questions per batch (received ${dataRows.length}).`,
      validRows: [],
      errors: []
    };
  }

  const validRows = [];
  const errors = [];

  dataRows.forEach((cols, idx) => {
    const lineNum = idx + 2;
    const obj = Object.create(null);
    headers.forEach((h, cIdx) => {
      if (!h || h === '__proto__' || h === 'constructor' || h === 'prototype') return;
      Object.defineProperty(obj, h, {
        value: cols[cIdx] ?? '',
        enumerable: true,
        writable: true,
        configurable: true
      });
    });

    // Preserve LaTeX math expressions while stripping script/HTML tags
    const questionText = sanitizeImportCell(obj.question_text || obj.question || '', { maxLen: 2000, blockFormulaPrefix: false });
    const rawType = sanitizeImportCell(obj.question_type || obj.type || 'mcq_single', { maxLen: 32 }).toLowerCase();
    const TYPE_ALIASES = {
      single: 'mcq_single',
      multiple: 'mcq_multiple',
      integer: 'numerical_integer',
      decimal: 'numerical_decimal',
      boolean: 'true_false',
      tf: 'true_false'
    };
    const questionType = TYPE_ALIASES[rawType] || rawType;
    const options = [obj.option_a, obj.option_b, obj.option_c, obj.option_d]
      .map((opt) => sanitizeImportCell(opt || '', { maxLen: 400, blockFormulaPrefix: false }))
      .filter(Boolean);
    const correctAnswer = sanitizeImportCell(obj.correct_answer || obj.answer || '', { maxLen: 400, blockFormulaPrefix: false });
    const positiveMarks = (obj.positive_marks !== undefined && String(obj.positive_marks).trim() !== '')
      ? Number(obj.positive_marks)
      : 4;
    const negativeMarks = (obj.negative_marks !== undefined && String(obj.negative_marks).trim() !== '')
      ? Number(obj.negative_marks)
      : 0;
    const topic = sanitizeImportCell(obj.topic || obj.subject || 'General', { maxLen: 80 });

    const rowErrors = [];
    if (!questionText || questionText.length < 5) rowErrors.push('question_text is required (min 5 chars)');
    if (!ALLOWED_QUESTION_TYPES.has(questionType)) {
      rowErrors.push(`question_type must be one of: ${Array.from(ALLOWED_QUESTION_TYPES).join(', ')}`);
    }
    if ((questionType === 'mcq_single' || questionType === 'mcq_multiple') && options.length < 2) {
      rowErrors.push('MCQ questions require at least 2 options (option_a, option_b, ...)');
    }
    if (questionType !== 'subjective' && !correctAnswer) {
      rowErrors.push('correct_answer is required for non-subjective questions');
    }
    if (!Number.isFinite(positiveMarks) || positiveMarks < 0 || positiveMarks > 100) {
      rowErrors.push('positive_marks must be between 0 and 100');
    }
    if (!Number.isFinite(negativeMarks) || negativeMarks < 0 || negativeMarks > 100) {
      rowErrors.push('negative_marks must be between 0 and 100');
    }

    if (rowErrors.length > 0) {
      errors.push({ line: lineNum, reasons: rowErrors });
      return;
    }

    validRows.push({
      question_text: questionText,
      question_type: questionType,
      options: options.length > 0 ? options : null,
      correct_answer: correctAnswer || null,
      positive_marks: positiveMarks,
      negative_marks: negativeMarks,
      topic,
      order_index: idx + 1
    });
  });

  return {
    ok: errors.length === 0 && validRows.length > 0,
    totalRows: dataRows.length,
    validCount: validRows.length,
    errorCount: errors.length,
    validRows,
    errors
  };
}

export default {
  MAX_IMPORT_ROWS,
  MAX_CSV_BYTES,
  parseCsvText,
  sanitizeImportCell,
  parseAndValidateStudentsCsv,
  parseAndValidateQuestionsCsv
};
