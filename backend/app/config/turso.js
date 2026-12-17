/**
 * HRTA Portal — Turso SQLite Edge Database Configuration
 * Decouples AI Doubt Solver chat history & attachments from core Supabase platform
 */

import { createClient } from '@libsql/client';

import fs from 'fs';
import path from 'path';

const tursoUrl = (process.env.TURSO_DATABASE_URL || '').trim();
const tursoAuthToken = (process.env.TURSO_AUTH_TOKEN || '').trim();
const isValidTursoUrl = /^(libsql|https?|wss?):\/\//i.test(tursoUrl) && !/your_|placeholder|YOUR_DOMAIN_HERE/i.test(tursoUrl);

let tursoClient = null;
let usingRemoteTurso = false;

function initLocalLibsqlFallback() {
  if (process.env.NODE_ENV === 'production') return null;
  try {
    const dataDir = path.resolve(process.cwd(), 'data');
    if (!fs.existsSync(dataDir)) {
      fs.mkdirSync(dataDir, { recursive: true });
    }

    const localDbPath = path.join(dataDir, 'ai_chats.db');
    const client = createClient({
      url: `file:${localDbPath}`
    });
    console.log(`[Turso DB] Initialized local LibSQL SQLite database at ${localDbPath}`);
    return client;
  } catch (err) {
    console.warn('[Turso DB] Local LibSQL fallback unavailable:', err.message);
    return null;
  }
}

if (isValidTursoUrl && tursoAuthToken) {
  try {
    tursoClient = createClient({
      url: tursoUrl,
      authToken: tursoAuthToken
    });
    usingRemoteTurso = true;
    console.log('[Turso DB] Turso libSQL Edge Client initialized successfully.');
  } catch (err) {
    console.warn('[Turso DB] Remote Turso client init warning:', err.message);
  }
}

// Local storage is development-only. Production must use the configured remote Turso database
// so history is not silently lost on process restart or across multiple API instances.
if (!tursoClient) {
  tursoClient = initLocalLibsqlFallback();
}

export function getTursoClient() {
  return tursoClient;
}

export function isTursoAvailable() {
  return Boolean(tursoClient);
}

export const isTursoConfigured = Boolean(tursoClient);

async function ensureTursoSchema(client) {
  // 1. AI Conversations Table
  await client.execute(`
    CREATE TABLE IF NOT EXISTS ai_conversations (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT 'New Doubt',
      subject TEXT NOT NULL DEFAULT 'General',
      summary TEXT DEFAULT NULL,
      message_count INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      last_message_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      deleted_at DATETIME DEFAULT NULL
    );
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_conversations_student 
    ON ai_conversations(student_id, deleted_at, last_message_at DESC);
  `);

  // 2. AI Messages Table
  await client.execute(`
    CREATE TABLE IF NOT EXISTS ai_messages (
      id TEXT PRIMARY KEY,
      conversation_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      role TEXT NOT NULL CHECK(role IN ('user', 'assistant', 'system')),
      content TEXT NOT NULL,
      model_used TEXT DEFAULT 'HRTA AI Core',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (conversation_id) REFERENCES ai_conversations(id) ON DELETE CASCADE
    );
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_messages_conversation 
    ON ai_messages(conversation_id, created_at ASC);
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_messages_student 
    ON ai_messages(student_id);
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_messages_daily_quota 
    ON ai_messages(student_id, role, created_at);
  `);

  // 3. AI Attachments Table (Cloudinary Public IDs only - zero signed URLs stored)
  await client.execute(`
    CREATE TABLE IF NOT EXISTS ai_attachments (
      id TEXT PRIMARY KEY,
      message_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      cloudinary_public_id TEXT NOT NULL,
      resource_type TEXT DEFAULT 'image',
      mime_type TEXT DEFAULT 'image/jpeg',
      file_size INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (message_id) REFERENCES ai_messages(id) ON DELETE CASCADE
    );
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_attachments_message 
    ON ai_attachments(message_id);
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_attachments_student 
    ON ai_attachments(student_id);
  `);

  // 4. Cloudinary Cleanup Queue Table
  await client.execute(`
    CREATE TABLE IF NOT EXISTS ai_cleanup_queue (
      id TEXT PRIMARY KEY,
      cloudinary_public_id TEXT NOT NULL,
      student_id TEXT NOT NULL,
      status TEXT DEFAULT 'PENDING',
      retry_count INTEGER DEFAULT 0,
      error_message TEXT DEFAULT NULL,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_cleanup_status 
    ON ai_cleanup_queue(status, created_at);
  `);

  // 5. AI Usage Table
  await client.execute(`
    CREATE TABLE IF NOT EXISTS ai_usage (
      id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      conversation_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      model TEXT NOT NULL,
      prompt_tokens INTEGER DEFAULT 0,
      completion_tokens INTEGER DEFAULT 0,
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_usage_student 
    ON ai_usage(student_id, created_at);
  `);

  // 6. AI Uploaded Asset Ownership Registry (prevents cross-student publicId attachment/signing/deletion)
  await client.execute(`
    CREATE TABLE IF NOT EXISTS ai_uploaded_assets (
      cloudinary_public_id TEXT PRIMARY KEY,
      student_id TEXT NOT NULL,
      mime_type TEXT DEFAULT 'image/jpeg',
      created_at DATETIME DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await client.execute(`
    CREATE INDEX IF NOT EXISTS idx_uploaded_assets_student
    ON ai_uploaded_assets(student_id);
  `);
}

/**
 * Auto-initialize database tables and indexes on server startup
 */
export async function initTursoTables() {
  if (!tursoClient) return;

  try {
    await ensureTursoSchema(tursoClient);
    console.log('[Turso DB] Database tables and indexes verified & initialized.');
  } catch (err) {
    if (usingRemoteTurso && process.env.NODE_ENV !== 'production') {
      console.warn(`[Turso DB] Remote Turso unavailable (${err?.message || 'error'}); falling back to local LibSQL.`);
      usingRemoteTurso = false;
      tursoClient = initLocalLibsqlFallback();
      if (tursoClient) {
        try {
          await ensureTursoSchema(tursoClient);
          console.log('[Turso DB] Local LibSQL fallback tables initialized.');
          return;
        } catch (localErr) {
          console.warn('[Turso DB] Local LibSQL schema warning:', localErr.message);
        }
      }
    } else {
      console.warn('[Turso DB] Table initialization skipped:', err.message);
    }
  }
}

const tursoClientProxy = new Proxy(
  {},
  {
    get(_target, prop) {
      if (!tursoClient) return undefined;
      const val = Reflect.get(tursoClient, prop, tursoClient);
      return typeof val === 'function' ? val.bind(tursoClient) : val;
    }
  }
);

export default tursoClient ? tursoClientProxy : null;
