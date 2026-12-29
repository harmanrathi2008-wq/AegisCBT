/**
 * HRTA Portal — Turso AI Chat History Repository Service
 * Enforces strict student ownership verification on all operations
 */

import crypto from 'crypto';
import { v2 as cloudinary } from 'cloudinary';
import { getTursoClient } from '../../config/turso.js';
import { isOwnedAiAttachmentPublicId } from '../../../../services/securityHardeningHelpers.js';
import { getIstDayStartIso, toSqlUtcDatetime } from './aiQuotaService.js';

class TursoService {
  /**
   * Records ownership of a newly uploaded Cloudinary image in Turso so only
   * the uploading student can attach, sign, or destroy that public_id.
   */
  async registerUploadedAssetForStudent(publicId, studentId, mimeType = 'image/jpeg') {
    const validId = this._assertStudentId(studentId);
    const client = getTursoClient();
    if (!client || !publicId) return false;
    try {
      await client.execute({
        sql: `
          INSERT OR REPLACE INTO ai_uploaded_assets (cloudinary_public_id, student_id, mime_type)
          VALUES (?, ?, ?);
        `,
        args: [String(publicId).trim(), validId, mimeType || 'image/jpeg']
      });
      return true;
    } catch (err) {
      console.warn('[Turso Service] Could not register uploaded asset ownership:', err.message);
      return false;
    }
  }

  /**
   * Verifies a Cloudinary public_id strictly belongs to one of the student's IDs
   * either via scoped folder namespace OR explicit Turso ownership registry.
   */
  async isAssetOwnedByStudent(publicId, studentIds = []) {
    const validIds = this._assertStudentIds(studentIds);
    const cleanId = String(publicId || '').trim();
    if (!cleanId) return false;
    if (isOwnedAiAttachmentPublicId(cleanId, validIds)) {
      return true;
    }
    const client = getTursoClient();
    if (!client) return false;
    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      const rs = await client.execute({
        sql: `
          SELECT cloudinary_public_id
          FROM ai_uploaded_assets
          WHERE cloudinary_public_id = ? AND LOWER(student_id) IN (${placeholders})
          LIMIT 1;
        `,
        args: [cleanId, ...lowerIds]
      });
      return Boolean(rs.rows && rs.rows.length > 0);
    } catch (_) {
      return false;
    }
  }
  /**
   * Internal Guardrail: Structurally enforces that studentId (or array of candidate alias IDs) is provided.
   * Throws a Security Exception if studentId is missing or falsy.
   */
  _assertStudentIds(studentIdOrIds) {
    const ids = Array.isArray(studentIdOrIds)
      ? studentIdOrIds.filter(Boolean).map(s => String(s).trim())
      : (studentIdOrIds ? [String(studentIdOrIds).trim()] : []);
    const valid = Array.from(new Set(ids.filter(Boolean)));
    if (valid.length === 0) {
      throw new Error('Security Exception: studentId is strictly required for all Turso operations.');
    }
    return valid;
  }

  _assertStudentId(studentId) {
    if (Array.isArray(studentId)) {
      const first = studentId.find(s => s && String(s).trim());
      if (first) return String(first).trim();
    }
    if (!studentId || typeof studentId !== 'string' || !studentId.trim()) {
      throw new Error('Security Exception: studentId is strictly required for all Turso operations.');
    }
    return studentId.trim();
  }

  /**
   * List active AI conversations for an authenticated student (matching any alias ID)
   * GET /api/ai/conversations
   */
  async listConversationsForStudent(studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!client) return [];

    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      const rs = await client.execute({
        sql: `
          SELECT id, title, subject, message_count, created_at, updated_at, last_message_at
          FROM ai_conversations
          WHERE LOWER(student_id) IN (${placeholders}) AND deleted_at IS NULL
          ORDER BY last_message_at DESC
          LIMIT 100;
        `,
        args: lowerIds
      });

      return rs.rows.map(row => ({
        id: row.id,
        title: row.title,
        subject: row.subject,
        messageCount: row.message_count,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        lastMessageAt: row.last_message_at
      }));
    } catch (err) {
      console.error('[Turso Service] Error listing conversations:', err.message);
      throw err;
    }
  }

  /**
   * Create a new AI conversation for an authenticated student
   * POST /api/ai/conversations
   */
  async createConversationForStudent({ title = 'New Doubt', subject = 'General' }, studentIdOrIds) {
    const validStudentId = this._assertStudentId(studentIdOrIds);
    const conversationId = `conv_${crypto.randomUUID()}`;
    const sanitizedTitle = (title || 'New Doubt').trim().substring(0, 120);

    const client = getTursoClient();
    if (!client) {
      const err = new Error('AI conversation history storage is not configured.');
      err.code = 'AI_HISTORY_UNAVAILABLE';
      err.status = 503;
      throw err;
    }

    try {
      await client.execute({
        sql: `
          INSERT INTO ai_conversations (id, student_id, title, subject, created_at, updated_at, last_message_at)
          VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
        `,
        args: [conversationId, validStudentId, sanitizedTitle, subject]
      });

      return {
        id: conversationId,
        studentId: validStudentId,
        title: sanitizedTitle,
        subject,
        createdAt: new Date().toISOString()
      };
    } catch (err) {
      console.error('[Turso Service] Error creating conversation:', err.message);
      throw err;
    }
  }

  /**
   * Get single conversation details for an authenticated student (supporting candidate alias IDs)
   */
  async getConversationForStudent(conversationId, studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!conversationId || !client) return null;

    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      const rs = await client.execute({
        sql: `
          SELECT id, student_id, title, subject, summary, message_count, created_at, last_message_at
          FROM ai_conversations
          WHERE id = ? AND LOWER(student_id) IN (${placeholders}) AND deleted_at IS NULL;
        `,
        args: [conversationId, ...lowerIds]
      });

      if (!rs.rows || rs.rows.length === 0) return null;
      const row = rs.rows[0];
      return {
        id: row.id,
        studentId: row.student_id,
        title: row.title,
        subject: row.subject,
        summary: row.summary,
        messageCount: row.message_count,
        createdAt: row.created_at,
        lastMessageAt: row.last_message_at
      };
    } catch (err) {
      console.error('[Turso Service] Error fetching conversation:', err.message);
      throw err;
    }
  }

  /**
   * Fetch thread messages for an authenticated student's conversation
   * Enforces full-chain JOIN verification with multiple alias IDs
   */
  async getMessagesForStudentConversation(conversationId, studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!conversationId || !client) return [];

    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      // 1. Fetch messages with full-chain JOIN ownership verification
      const msgsRs = await client.execute({
        sql: `
          SELECT m.id, m.conversation_id, m.role, m.content, m.model_used, m.created_at
          FROM ai_messages m
          JOIN ai_conversations c ON c.id = m.conversation_id
          WHERE m.conversation_id = ? 
            AND LOWER(c.student_id) IN (${placeholders}) 
            AND c.deleted_at IS NULL
          ORDER BY m.created_at ASC;
        `,
        args: [conversationId, ...lowerIds]
      });

      if (!msgsRs.rows || msgsRs.rows.length === 0) return [];

      // 2. Fetch attachments associated with this conversation
      const attsRs = await client.execute({
        sql: `
          SELECT a.id, a.message_id, a.cloudinary_public_id, a.mime_type
          FROM ai_attachments a
          JOIN ai_conversations c ON c.id = a.conversation_id
          WHERE a.conversation_id = ? 
            AND LOWER(c.student_id) IN (${placeholders}) 
            AND c.deleted_at IS NULL;
        `,
        args: [conversationId, ...lowerIds]
      });

      // Group attachments by message_id and generate short-lived signed delivery URLs dynamically
      const attachmentsByMsg = {};
      for (const att of (attsRs.rows || [])) {
        if (!attachmentsByMsg[att.message_id]) {
          attachmentsByMsg[att.message_id] = [];
        }

        // Security check: only sign assets verified as owned by this student
        const isOwned = await this.isAssetOwnedByStudent(att.cloudinary_public_id, validIds);
        if (!isOwned) {
          continue;
        }

        // Generate short-lived signed URL dynamically (expires in 1 hour)
        let signedUrl = '';
        try {
          if (process.env.CLOUDINARY_API_SECRET && att.cloudinary_public_id) {
            signedUrl = cloudinary.url(att.cloudinary_public_id, {
              secure: true,
              sign_url: true,
              type: 'authenticated',
              expires_at: Math.floor(Date.now() / 1000) + 3600
            });
          }
        } catch (signErr) {
          console.warn('[Turso Service] Failed to generate signed URL:', signErr.message);
        }

        attachmentsByMsg[att.message_id].push({
          id: att.id,
          publicId: att.cloudinary_public_id,
          mimeType: att.mime_type,
          signedUrl: signedUrl
        });
      }

      // Construct final messages list
      return msgsRs.rows.map(msg => ({
        id: msg.id,
        conversationId: msg.conversation_id,
        role: msg.role,
        content: msg.content,
        modelUsed: msg.model_used,
        timestamp: msg.created_at,
        images: (attachmentsByMsg[msg.id] || []).map(a => a.signedUrl).filter(Boolean),
        attachments: attachmentsByMsg[msg.id] || []
      }));
    } catch (err) {
      console.error('[Turso Service] Error fetching messages:', err.message);
      throw err;
    }
  }

  /**
   * Add user question and assistant AI response pair to Turso
   */
  async addMessagePairForStudentConversation(conversationId, { userContent, aiContent, modelUsed, attachments = [] }, studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const primaryId = validIds[0];
    const client = getTursoClient();
    if (!client) return null;

    try {
      // First verify conversation belongs to student, or auto-create if missing/stale
      let targetConvId = conversationId;
      let conv = targetConvId ? await this.getConversationForStudent(targetConvId, validIds) : null;
      if (!conv) {
        const autoTitle = this._extractTitleFromPrompt(userContent) || 'New Doubt';
        const newConv = await this.createConversationForStudent(
          { title: autoTitle, subject: 'General' },
          primaryId
        );
        targetConvId = newConv.id;
        conv = newConv;
      }

      const userMsgId = `msg_${crypto.randomUUID()}`;
      const aiMsgId = `msg_${crypto.randomUUID()}`;

      // Insert user message
      await client.execute({
        sql: `
          INSERT INTO ai_messages (id, conversation_id, student_id, role, content, created_at)
          VALUES (?, ?, ?, 'user', ?, CURRENT_TIMESTAMP);
        `,
        args: [userMsgId, targetConvId, primaryId, userContent]
      });

      // Insert Cloudinary public_id attachments ONLY after verifying caller ownership
      if (attachments && Array.isArray(attachments) && attachments.length > 0) {
        for (const att of attachments.slice(0, 5)) {
          const cleanPublicId = String(att?.publicId || '').trim();
          if (cleanPublicId && (await this.isAssetOwnedByStudent(cleanPublicId, validIds))) {
            const attId = `att_${crypto.randomUUID()}`;
            await client.execute({
              sql: `
                INSERT INTO ai_attachments (id, message_id, conversation_id, student_id, cloudinary_public_id, mime_type)
                VALUES (?, ?, ?, ?, ?, ?);
              `,
              args: [attId, userMsgId, targetConvId, primaryId, cleanPublicId, att.mimeType || 'image/jpeg']
            });
          }
        }
      }

      // Insert AI assistant response
      await client.execute({
        sql: `
          INSERT INTO ai_messages (id, conversation_id, student_id, role, content, model_used, created_at)
          VALUES (?, ?, ?, 'assistant', ?, ?, CURRENT_TIMESTAMP);
        `,
        args: [aiMsgId, targetConvId, primaryId, aiContent, modelUsed || 'HRTA AI Core']
      });

      // Update conversation message count and last_message_at
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      await client.execute({
        sql: `
          UPDATE ai_conversations
          SET message_count = message_count + 2,
              last_message_at = CURRENT_TIMESTAMP,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND LOWER(student_id) IN (${placeholders});
        `,
        args: [targetConvId, ...lowerIds]
      });

      // Auto-generate title from first question if title is default 'New Doubt'
      if (conv.title === 'New Doubt' && userContent && userContent.trim().length > 3) {
        const autoTitle = this._extractTitleFromPrompt(userContent);
        await this.renameConversationForStudent(targetConvId, autoTitle, validIds);
      }

      return { userMsgId, aiMsgId, conversationId: targetConvId };
    } catch (err) {
      console.error('[Turso Service] Error adding message pair:', err.message);
      throw err;
    }
  }

  /**
   * Helper: Extract clean title from prompt text
   */
  _extractTitleFromPrompt(prompt) {
    const clean = prompt.replace(/[#*`_~]/g, '').trim();
    if (clean.length <= 40) return clean;
    return clean.substring(0, 38) + '...';
  }

  /**
   * Rename an authenticated student's conversation
   */
  async renameConversationForStudent(conversationId, newTitle, studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!conversationId || !newTitle || !client) return false;

    const sanitized = newTitle.trim().substring(0, 100);
    if (!sanitized) return false;

    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      const rs = await client.execute({
        sql: `
          UPDATE ai_conversations
          SET title = ?, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND LOWER(student_id) IN (${placeholders}) AND deleted_at IS NULL;
        `,
        args: [sanitized, conversationId, ...lowerIds]
      });

      return rs.rowsAffected > 0;
    } catch (err) {
      console.error('[Turso Service] Error renaming conversation:', err.message);
      return false;
    }
  }

  /**
   * Soft delete a conversation for an authenticated student
   * Transaction Safety: Marks deleted_at, collects Cloudinary public_ids, attempts destruction,
   * and queues any failed deletions in ai_cleanup_queue for retries.
   */
  async softDeleteConversationForStudent(conversationId, studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!conversationId || !client) return false;

    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      // 1. Collect Cloudinary public_id list before deletion
      const attsRs = await client.execute({
        sql: `
          SELECT a.cloudinary_public_id
          FROM ai_attachments a
          JOIN ai_conversations c ON c.id = a.conversation_id
          WHERE a.conversation_id = ? AND LOWER(c.student_id) IN (${placeholders});
        `,
        args: [conversationId, ...lowerIds]
      });

      const publicIds = (attsRs.rows || []).map(r => r.cloudinary_public_id).filter(Boolean);

      // 2. Mark conversation deleted in Turso
      const delRs = await client.execute({
        sql: `
          UPDATE ai_conversations
          SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
          WHERE id = ? AND LOWER(student_id) IN (${placeholders}) AND deleted_at IS NULL;
        `,
        args: [conversationId, ...lowerIds]
      });

      if (delRs.rowsAffected === 0) return false;

      // 3. Attempt Cloudinary image destruction ONLY for verified student-owned AI uploads
      if (publicIds.length > 0) {
        for (const pubId of publicIds) {
          const isOwned = await this.isAssetOwnedByStudent(pubId, validIds);
          if (!isOwned) {
            console.warn(`[Cloudinary Cleanup] Skipped unowned asset destruction attempt: ${pubId}`);
            continue;
          }
          try {
            await cloudinary.uploader.destroy(pubId, { type: 'authenticated' });
            console.log(`[Cloudinary Cleanup] Destroyed image: ${pubId}`);
          } catch (cErr) {
            console.warn(`[Cloudinary Cleanup] Direct deletion failed for ${pubId}, queuing retry:`, cErr.message);
            await client.execute({
              sql: `
                INSERT INTO ai_cleanup_queue (id, cloudinary_public_id, student_id, status, error_message)
                VALUES (?, ?, ?, 'PENDING', ?);
              `,
              args: [`clean_${crypto.randomUUID()}`, pubId, validIds[0], cErr.message]
            });
          }
        }
      }

      return true;
    } catch (err) {
      console.error('[Turso Service] Error soft-deleting conversation:', err.message);
      return false;
    }
  }

  /**
   * Wipe ALL AI conversation history for an authenticated student
   */
  async wipeAllConversationsForStudent(studentIdOrIds) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!client) return false;

    try {
      const lowerIds = validIds.map((id) => id.toLowerCase());
      const placeholders = lowerIds.map(() => '?').join(', ');
      // 1. Collect all Cloudinary public_ids for this student
      const attsRs = await client.execute({
        sql: `SELECT cloudinary_public_id FROM ai_attachments WHERE LOWER(student_id) IN (${placeholders});`,
        args: lowerIds
      });

      const publicIds = (attsRs.rows || []).map(r => r.cloudinary_public_id).filter(Boolean);

      // 2. Soft delete all active conversations
      await client.execute({
        sql: `
          UPDATE ai_conversations
          SET deleted_at = CURRENT_TIMESTAMP, updated_at = CURRENT_TIMESTAMP
          WHERE LOWER(student_id) IN (${placeholders}) AND deleted_at IS NULL;
        `,
        args: lowerIds
      });

      // 3. Attempt Cloudinary image destruction ONLY for verified student-owned AI uploads
      if (publicIds.length > 0) {
        for (const pubId of publicIds) {
          const isOwned = await this.isAssetOwnedByStudent(pubId, validIds);
          if (!isOwned) continue;
          try {
            await cloudinary.uploader.destroy(pubId, { type: 'authenticated' });
          } catch (cErr) {
            await client.execute({
              sql: `
                INSERT INTO ai_cleanup_queue (id, cloudinary_public_id, student_id, status, error_message)
                VALUES (?, ?, ?, 'PENDING', ?);
              `,
              args: [`clean_${crypto.randomUUID()}`, pubId, validIds[0], cErr.message]
            });
          }
        }
      }

      return true;
    } catch (err) {
      console.error('[Turso Service] Error wiping history for student:', err.message);
      return false;
    }
  }

  /**
   * Hard-delete all AI attachments, conversations, messages, usage, and uploaded assets
   * for a deleted student (including backing Cloudinary authenticated images).
   */
  async purgeAllDataForStudent(studentIdOrIds, { cloudinaryClient = cloudinary } = {}) {
    const validIds = this._assertStudentIds(studentIdOrIds);
    const client = getTursoClient();
    if (!client) {
      return { ok: true, skipped: true, destroyedCount: 0 };
    }

    const lowerIds = validIds.map((id) => id.toLowerCase());
    const placeholders = lowerIds.map(() => '?').join(', ');
    const publicIdSet = new Set();

    try {
      const [attsRs, assetsRs] = await Promise.all([
        client.execute({
          sql: `SELECT cloudinary_public_id FROM ai_attachments WHERE LOWER(student_id) IN (${placeholders});`,
          args: lowerIds
        }),
        client.execute({
          sql: `SELECT cloudinary_public_id FROM ai_uploaded_assets WHERE LOWER(student_id) IN (${placeholders});`,
          args: lowerIds
        })
      ]);
      for (const r of [...(attsRs.rows || []), ...(assetsRs.rows || [])]) {
        if (r?.cloudinary_public_id) publicIdSet.add(String(r.cloudinary_public_id).trim());
      }

      let destroyedCount = 0;
      const failedRetryIds = [];
      for (const pubId of publicIdSet) {
        try {
          const isOwned = await this.isAssetOwnedByStudent(pubId, validIds);
          if (!isOwned) continue;
          if (cloudinaryClient?.uploader && typeof cloudinaryClient.uploader.destroy === 'function') {
            await cloudinaryClient.uploader.destroy(pubId, { type: 'authenticated' });
            destroyedCount += 1;
          }
        } catch (cErr) {
          failedRetryIds.push({ pubId, error: cErr?.message || 'destroy_failed' });
        }
      }

      await Promise.all([
        client.execute({ sql: `DELETE FROM ai_attachments WHERE LOWER(student_id) IN (${placeholders});`, args: lowerIds }),
        client.execute({ sql: `DELETE FROM ai_uploaded_assets WHERE LOWER(student_id) IN (${placeholders});`, args: lowerIds }),
        client.execute({ sql: `DELETE FROM ai_usage WHERE LOWER(student_id) IN (${placeholders});`, args: lowerIds }),
        client.execute({ sql: `DELETE FROM ai_cleanup_queue WHERE LOWER(student_id) IN (${placeholders});`, args: lowerIds }),
        client.execute({
          sql: `DELETE FROM ai_messages WHERE conversation_id IN (SELECT id FROM ai_conversations WHERE LOWER(student_id) IN (${placeholders}));`,
          args: lowerIds
        })
      ]);
      await client.execute({ sql: `DELETE FROM ai_conversations WHERE LOWER(student_id) IN (${placeholders});`, args: lowerIds });

      for (const failed of failedRetryIds) {
        await client.execute({
          sql: `INSERT INTO ai_cleanup_queue (id, cloudinary_public_id, student_id, status, error_message) VALUES (?, ?, ?, 'PENDING', ?);`,
          args: [`clean_${crypto.randomUUID()}`, failed.pubId, validIds[0], failed.error]
        });
      }

      return { ok: true, destroyedCount, queuedRetries: failedRetryIds.length };
    } catch (err) {
      console.error('[Turso Service] Error purging deleted student AI data:', err.message);
      return { ok: false, error: err.message };
    }
  }

  /**
   * Get total number of user doubt questions asked today by an authenticated student.
   * Supports multiple case-insensitive identifier aliases (UUID, email, application_id, roll_no)
   * and anchors counting to explicit sinceTimestamp or current IST midnight (00:00:00 IST).
   */
  async getDailyUserMessageCount(studentIdOrIds, sinceTimestamp = null) {
    const client = getTursoClient();
    if (!client) return 0;
    const ids = Array.isArray(studentIdOrIds)
      ? studentIdOrIds.filter(Boolean).map(s => String(s).trim().toLowerCase())
      : (studentIdOrIds ? [String(studentIdOrIds).trim().toLowerCase()] : []);
    const uniqueLowerIds = Array.from(new Set(ids));
    if (uniqueLowerIds.length === 0) return 0;

    try {
      const placeholders = uniqueLowerIds.map(() => '?').join(', ');
      const effectiveSinceIso = sinceTimestamp || getIstDayStartIso();
      const normalizedSince = toSqlUtcDatetime(effectiveSinceIso) || toSqlUtcDatetime(getIstDayStartIso());

      const sql = `
        SELECT COUNT(*) as cnt
        FROM ai_messages
        WHERE LOWER(student_id) IN (${placeholders})
          AND role = 'user'
          AND (created_at >= ? OR datetime(created_at) >= datetime(?));
      `;
      const args = [...uniqueLowerIds, normalizedSince, normalizedSince];

      const rs = await client.execute({ sql, args });
      return Number(rs.rows[0]?.cnt || 0);
    } catch (err) {
      console.warn('[Turso Service] Error getting daily usage count:', err.message);
      throw err;
    }
  }
}

export default new TursoService();
