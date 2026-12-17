#!/usr/bin/env node
/**
 * AegisCBT — One-Command Database Migration Runner
 *
 * Usage:
 *   npm run setup:db -- --dry-run
 *   npm run setup:db -- --bundle ./aegiscbt-setup.sql
 *   DATABASE_URL="postgresql://..." npm run setup:db -- --apply
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const MIGRATIONS_DIR = path.join(ROOT_DIR, 'supabase', 'migrations');

function parseArgs(argv) {
  const args = new Set(argv.slice(2));
  const bundleIdx = argv.indexOf('--bundle');
  const bundlePath = bundleIdx !== -1 && argv[bundleIdx + 1] ? argv[bundleIdx + 1] : null;
  return {
    dryRun: args.has('--dry-run') || (!args.has('--apply') && !bundlePath),
    apply: args.has('--apply'),
    bundlePath
  };
}

function collectMigrationFiles() {
  if (!fs.existsSync(MIGRATIONS_DIR)) {
    throw new Error(`Migrations directory not found: ${MIGRATIONS_DIR}`);
  }
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith('.sql'))
    .sort((a, b) => {
      // Base schema (05_hrta_shield_schema.sql) must run first on fresh databases
      if (a === '05_hrta_shield_schema.sql' && b !== '05_hrta_shield_schema.sql') return -1;
      if (b === '05_hrta_shield_schema.sql' && a !== '05_hrta_shield_schema.sql') return 1;
      return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
    });

  return files.map((file) => path.join(MIGRATIONS_DIR, file));
}

function buildSqlPlan() {
  return collectMigrationFiles();
}

function main() {
  const opts = parseArgs(process.argv);
  const files = buildSqlPlan();

  console.log(`[setup:db] Discovered ${files.length} SQL migration file(s) (deterministic order):`);
  const seenPrefixes = new Map();
  files.forEach((f, idx) => {
    const base = path.basename(f);
    const match = base.match(/^(\d+)_/);
    if (match) {
      const prefix = match[1];
      const list = seenPrefixes.get(prefix) || [];
      list.push(base);
      seenPrefixes.set(prefix, list);
    }
    console.log(`  ${String(idx + 1).padStart(2, '0')}. ${path.relative(ROOT_DIR, f)}`);
  });
  const sharedPrefixes = Array.from(seenPrefixes.entries()).filter(([, list]) => list.length > 1);
  if (sharedPrefixes.length > 0) {
    console.log(
      `[setup:db] Note: Historical shared numeric prefixes (${sharedPrefixes.map(([p]) => p).join(', ')}) are deterministically ordered via localeCompare; use "npm run setup:db" rather than raw "supabase db push".`
    );
  }

  if (opts.bundlePath) {
    const resolvedOut = path.resolve(ROOT_DIR, opts.bundlePath);
    const chunks = files.map((f) => {
      const rel = path.relative(ROOT_DIR, f);
      const sql = fs.readFileSync(f, 'utf8');
      return `-- ============================================================\n-- FILE: ${rel}\n-- ============================================================\n${sql}\n`;
    });
    fs.writeFileSync(resolvedOut, chunks.join('\n'), 'utf8');
    console.log(`[setup:db] Wrote combined SQL bundle to ${path.relative(ROOT_DIR, resolvedOut)}`);
    return;
  }

  if (opts.dryRun) {
    console.log('[setup:db] Dry-run complete. Re-run with --apply (and DATABASE_URL set) or --bundle <file.sql> to execute.');
    return;
  }

  const dbUrl = String(process.env.DATABASE_URL || '').trim();
  if (!dbUrl || !/^postgres(ql)?:\/\//i.test(dbUrl)) {
    console.error('[setup:db] Error: DATABASE_URL (postgresql://...) must be set when using --apply.');
    process.exit(1);
  }

  for (const file of files) {
    const rel = path.relative(ROOT_DIR, file);
    console.log(`[setup:db] Applying ${rel}...`);
    execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-f', file], {
      stdio: 'inherit'
    });
  }
  console.log('[setup:db] All migrations applied successfully.');
}

main();
