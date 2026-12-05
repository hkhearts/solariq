import { Router } from 'express';
import { z } from 'zod';
import { getDb, logActivity, newId } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { generateChatReply, getAiStatus, type ConversationContext } from '../services/aiService.js';
import {
  clearConversationFromRedis,
  getRedisStatus,
  loadConversationFromRedis,
  saveConversationToRedis,
  setUserSessionCache,
} from '../services/redisSessionStore.js';
import {
  getSupabaseStatus,
  insertSupabaseMessageWithRetry,
  loadSupabaseConversationMessages,
  loadSupabaseUserConversations,
  upsertSupabaseConversation,
  upsertSupabaseStructuredJsonRow,
} from '../services/supabaseChatStore.js';
import type { ChatHistoryTurn } from '../types/chat.js';

export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.get('/status', (_req, res) => {
  res.json({
    ...getAiStatus(),
    redis: getRedisStatus(),
    supabase: getSupabaseStatus(),
  });
});

chatRouter.get('/conversations', async (req, res, next) => {
  try {
    const db = await getDb();
    let rows = await db.query<any>(
      `SELECT c.id, c.title, c.bound_project_id, c.status, c.created_at, c.updated_at,
              p.title as bound_project_title, p.module_type as bound_project_module
       FROM chat_conversations c
       LEFT JOIN projects p ON p.id = c.bound_project_id AND p.user_id = c.user_id
       WHERE c.user_id = $1
       ORDER BY c.updated_at DESC`,
      [req.user!.id],
    );
    if (rows.length === 0) {
      const supaConvs = await loadSupabaseUserConversations(req.user!.id);
      if (supaConvs.length > 0) {
        rows = supaConvs;
      }
    }
    res.json({ conversations: rows });
  } catch (err) {
    next(err);
  }
});

chatRouter.post('/conversations', async (req, res, next) => {
  try {
    const title =
      typeof req.body?.title === 'string' && req.body.title.trim()
        ? req.body.title.trim().slice(0, 120)
        : 'New Solar Analysis Chat';
    const boundProjectId = typeof req.body?.boundProjectId === 'string' ? req.body.boundProjectId : null;

    const db = await getDb();
    const id = newId('conv');
    const now = new Date().toISOString();
    await db.execute(
      `INSERT INTO chat_conversations (id, user_id, title, bound_project_id, status, context_json, created_at, updated_at)
       VALUES ($1, $2, $3, $4, 'active', '{}', $5, $6)`,
      [id, req.user!.id, title, boundProjectId, now, now],
    );

    const sessionId = req.user!.sessionId || `sess_${req.user!.id.slice(0, 12)}`;
    await Promise.all([
      upsertSupabaseConversation({
        id,
        userId: req.user!.id,
        title,
        boundProjectId,
        status: 'active',
        contextJson: {},
        createdAt: now,
        updatedAt: now,
      }),
      setUserSessionCache({
        userId: req.user!.id,
        sessionId,
        activeConversationId: id,
      }),
    ]);

    res.status(201).json({
      conversation: { id, title, bound_project_id: boundProjectId, status: 'active', created_at: now, updated_at: now },
    });
  } catch (err) {
    next(err);
  }
});

chatRouter.patch('/conversations/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    const boundProjectId =
      req.body?.boundProjectId === null || req.body?.boundProjectId === ''
        ? null
        : typeof req.body?.boundProjectId === 'string'
          ? req.body.boundProjectId
          : undefined;
    const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 120) : undefined;
    const now = new Date().toISOString();

    if (boundProjectId !== undefined) {
      await db.execute(
        `UPDATE chat_conversations SET bound_project_id = $1, updated_at = $2 WHERE id = $3 AND user_id = $4`,
        [boundProjectId, now, req.params.id, req.user!.id],
      );
    }
    if (title) {
      await db.execute(`UPDATE chat_conversations SET title = $1, updated_at = $2 WHERE id = $3 AND user_id = $4`, [
        title,
        now,
        req.params.id,
        req.user!.id,
      ]);
    }
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

chatRouter.delete('/conversations/:id', async (req, res, next) => {
  try {
    const db = await getDb();
    await db.execute(`DELETE FROM chat_conversations WHERE id = $1 AND user_id = $2`, [req.params.id, req.user!.id]);
    await clearConversationFromRedis(req.params.id);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

chatRouter.delete('/conversations/:id/messages', async (req, res, next) => {
  try {
    const db = await getDb();
    const convRows = await db.query<any>(
      `SELECT id FROM chat_conversations WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [req.params.id, req.user!.id],
    );
    if (convRows.length === 0) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const now = new Date().toISOString();
    await db.execute(`DELETE FROM chat_messages WHERE conversation_id = $1 AND user_id = $2`, [
      req.params.id,
      req.user!.id,
    ]);
    await db.execute(`UPDATE chat_conversations SET context_json = '{}', status = 'cleared', updated_at = $1 WHERE id = $2 AND user_id = $3`, [
      now,
      req.params.id,
      req.user!.id,
    ]);
    await Promise.all([
      clearConversationFromRedis(req.params.id),
      upsertSupabaseConversation({
        id: req.params.id,
        userId: req.user!.id,
        title: 'Cleared Solar Analysis Chat',
        status: 'cleared',
        contextJson: {},
        updatedAt: now,
      }),
    ]);
    res.json({ ok: true });
  } catch (err) {
    next(err);
  }
});

chatRouter.get('/conversations/:id/messages', async (req, res, next) => {
  try {
    const db = await getDb();
    const convRows = await db.query<any>(
      `SELECT * FROM chat_conversations WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [req.params.id, req.user!.id],
    );
    if (convRows.length === 0) {
      res.status(404).json({ error: 'Conversation not found' });
      return;
    }
    const messages = await db.query<any>(
      `SELECT id, role, content, intent, metadata_json, created_at FROM chat_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC`,
      [req.params.id, req.user!.id],
    );
    let parsedCtx: ConversationContext = {};
    try {
      parsedCtx = JSON.parse(convRows[0].context_json || '{}') as ConversationContext;
    } catch {
      parsedCtx = {};
    }
    // Warm Redis cache cleanly on conversation reopen
    const sessionId = req.user!.sessionId || `sess_${req.user!.id.slice(0, 12)}`;
    await saveConversationToRedis({
      userId: req.user!.id,
      sessionId,
      conversationId: req.params.id,
      context: parsedCtx,
      history: messages.map((m) => ({
        role: m.role as 'user' | 'assistant',
        content: String(m.content || ''),
        intent: m.intent || undefined,
        createdAt: m.created_at,
      })),
    });

    res.json({
      conversation: convRows[0],
      sessionContext: parsedCtx,
      messages: messages.map((m) => ({
        ...m,
        metadata: JSON.parse(m.metadata_json || '{}'),
      })),
    });
  } catch (err) {
    next(err);
  }
});

const messageSchema = z.object({
  content: z.string().trim().min(1).max(4000),
  boundProjectId: z.string().nullable().optional(),
  clientHour: z.number().int().min(0).max(23).optional(),
  attachmentSummary: z.string().max(4000).optional(),
  conversationTitle: z.string().max(120).optional(),
  conversationContext: z.record(z.unknown()).optional(),
  history: z
    .array(z.object({ role: z.enum(['user', 'assistant']), content: z.string().max(4000) }))
    .max(20)
    .optional(),
});

chatRouter.post('/conversations/:id/messages', async (req, res, next) => {
  try {
    const parsed = messageSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: parsed.error.issues[0]?.message || 'Message content required' });
      return;
    }

    const db = await getDb();
    let convRows = await db.query<any>(
      `SELECT * FROM chat_conversations WHERE id = $1 AND user_id = $2 LIMIT 1`,
      [req.params.id, req.user!.id],
    );
    if (convRows.length === 0) {
      // Serverless /tmp SQLite resilience: if Vercel routed this turn to a fresh warm container,
      // transparently restore the conversation row from the authenticated client's turn payload.
      const nowInit = new Date().toISOString();
      const restoredTitle = (parsed.data.conversationTitle || parsed.data.content).trim().slice(0, 120);
      const restoredCtx = JSON.stringify(parsed.data.conversationContext || {});
      await db.execute(
        `INSERT INTO chat_conversations (id, user_id, title, bound_project_id, context_json, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [
          req.params.id,
          req.user!.id,
          restoredTitle,
          parsed.data.boundProjectId || null,
          restoredCtx,
          nowInit,
          nowInit,
        ],
      );
      convRows = [
        {
          id: req.params.id,
          user_id: req.user!.id,
          title: restoredTitle,
          bound_project_id: parsed.data.boundProjectId || null,
          context_json: restoredCtx,
        },
      ];
    }

    const userId = req.user!.id;
    const sessionId = req.user!.sessionId || `sess_${userId.slice(0, 12)}`;
    const conv = convRows[0];
    const effectiveBoundProjectId =
      parsed.data.boundProjectId !== undefined ? parsed.data.boundProjectId : conv.bound_project_id;

    if (parsed.data.boundProjectId !== undefined && parsed.data.boundProjectId !== conv.bound_project_id) {
      await db.execute(`UPDATE chat_conversations SET bound_project_id = $1 WHERE id = $2 AND user_id = $3`, [
        effectiveBoundProjectId,
        conv.id,
        userId,
      ]);
    }

    // 1. Check Redis active session/context cache first
    const redisCached = await loadConversationFromRedis({ userId, conversationId: conv.id });

    // 2. Reconstruct from permanent DB / Supabase whenever Redis expired or missed
    let historyRows: ChatHistoryTurn[] = [];
    if (redisCached.history && redisCached.history.length > 0) {
      historyRows = redisCached.history;
    } else {
      const historyDesc = await db.query<{ role: 'user' | 'assistant'; content: string; intent?: string }>(
        `SELECT role, content, intent FROM chat_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at DESC LIMIT 24`,
        [conv.id, userId],
      );
      const dbHistory = historyDesc.reverse().map((h) => ({
        role: h.role,
        content: h.content,
        intent: h.intent as ChatHistoryTurn['intent'],
      }));
      if (dbHistory.length > 0) {
        historyRows = dbHistory;
      } else {
        const supaHistory = await loadSupabaseConversationMessages({ conversationId: conv.id, userId });
        historyRows = supaHistory && supaHistory.length > 0 ? supaHistory : parsed.data.history || [];
      }
    }

    let convContext: ConversationContext = {};
    if (redisCached.context && Object.keys(redisCached.context).length > 0) {
      convContext = redisCached.context;
    } else {
      try {
        const parsedDbCtx = JSON.parse(conv.context_json || '{}') as ConversationContext;
        convContext =
          Object.keys(parsedDbCtx).length > 0
            ? parsedDbCtx
            : ((parsed.data.conversationContext || {}) as ConversationContext);
      } catch {
        convContext = (parsed.data.conversationContext || {}) as ConversationContext;
      }
    }
    convContext = {
      ...convContext,
      userId,
      sessionId,
      conversationId: conv.id,
    };

    // 3. Process message via Hybrid NLP + Calculation + Metadata + Knowledge + 3-Project Pipeline
    const aiResp = await generateChatReply({
      user: req.user!,
      userMessage: parsed.data.content,
      boundProjectId: effectiveBoundProjectId,
      conversationContext: convContext,
      history: historyRows,
      clientHour: parsed.data.clientHour,
      attachmentSummary: parsed.data.attachmentSummary,
    });

    // 4. Persist user message and assistant message reliably to permanent DB & Supabase
    const nowUser = new Date().toISOString();
    const userMsgId = newId('msg');
    await db.execute(
      `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, intent, metadata_json, created_at)
       VALUES ($1,$2,$3,'user',$4,$5,$6,$7)`,
      [
        userMsgId,
        conv.id,
        userId,
        parsed.data.content,
        aiResp.intent,
        JSON.stringify({ hasAttachment: Boolean(parsed.data.attachmentSummary) }),
        nowUser,
      ],
    );

    const nowBot = new Date().toISOString();
    const botMsgId = newId('msg');
    const botMeta = {
      mode: aiResp.mode,
      intent: aiResp.intent,
      contextUsed: aiResp.contextUsed,
      redisCacheHit: redisCached.cacheHit,
    };
    await db.execute(
      `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, intent, metadata_json, created_at)
       VALUES ($1,$2,$3,'assistant',$4,$5,$6,$7)`,
      [botMsgId, conv.id, userId, aiResp.reply, aiResp.intent, JSON.stringify(botMeta), nowBot],
    );

    const isFirst = historyRows.length === 0;
    const nextTitle = isFirst ? parsed.data.content.slice(0, 56) : conv.title;
    const updatedCtx: ConversationContext = {
      ...(aiResp.updatedContext || {}),
      userId,
      sessionId,
      conversationId: conv.id,
    };

    await db.execute(
      `UPDATE chat_conversations SET title = $1, status = 'active', context_json = $2, updated_at = $3 WHERE id = $4 AND user_id = $5`,
      [nextTitle, JSON.stringify(updatedCtx), nowBot, conv.id, userId],
    );
    await db.execute(`UPDATE user_sessions SET last_active_at = $1 WHERE id = $2 AND user_id = $3`, [
      nowBot,
      sessionId,
      userId,
    ]).catch(() => {});

    // 5. Sync Supabase permanent storage & update Redis active session/context state
    const updatedHistory: ChatHistoryTurn[] = [
      ...historyRows,
      { role: 'user', content: parsed.data.content, intent: aiResp.intent, createdAt: nowUser },
      { role: 'assistant', content: aiResp.reply, intent: aiResp.intent, createdAt: nowBot },
    ];

    await Promise.all([
      upsertSupabaseConversation({
        id: conv.id,
        userId,
        title: nextTitle,
        boundProjectId: effectiveBoundProjectId,
        status: 'active',
        contextJson: updatedCtx,
        updatedAt: nowBot,
      }),
      insertSupabaseMessageWithRetry({
        id: userMsgId,
        conversationId: conv.id,
        userId,
        role: 'user',
        content: parsed.data.content,
        intent: aiResp.intent,
        metadata: { hasAttachment: Boolean(parsed.data.attachmentSummary) },
        createdAt: nowUser,
      }),
      insertSupabaseMessageWithRetry({
        id: botMsgId,
        conversationId: conv.id,
        userId,
        role: 'assistant',
        content: aiResp.reply,
        intent: aiResp.intent,
        metadata: botMeta,
        createdAt: nowBot,
      }),
      upsertSupabaseStructuredJsonRow({
        id: `json_chat_${conv.id}`,
        userId,
        sessionId,
        recordType: 'chat_session',
        moduleType: String(updatedCtx.selectedDataset || updatedCtx.lastModuleFilter || 'chatbot'),
        title: nextTitle,
        chatSessionJson: {
          conversationId: conv.id,
          userId,
          sessionId,
          boundProjectId: effectiveBoundProjectId || null,
          status: 'active',
          context: updatedCtx,
          messageCount: updatedHistory.length,
          recentMessages: updatedHistory.slice(-15),
        },
        metricsJson: { messageCount: updatedHistory.length },
      }),
      saveConversationToRedis({
        userId,
        sessionId,
        conversationId: conv.id,
        context: updatedCtx,
        history: updatedHistory,
      }),
    ]);

    await logActivity(userId, 'chat_message', 'chat', conv.id, `Asked Solariq AI (${aiResp.intent})`);

    res.json({
      userMessage: { id: userMsgId, role: 'user', content: parsed.data.content, intent: aiResp.intent, created_at: nowUser },
      assistantMessage: {
        id: botMsgId,
        role: 'assistant',
        content: aiResp.reply,
        intent: aiResp.intent,
        metadata: botMeta,
        created_at: nowBot,
      },
      title: nextTitle,
      sessionContext: updatedCtx,
      storageSync: {
        redisCacheHit: redisCached.cacheHit,
        redisProvider: getRedisStatus().provider,
        supabaseConfigured: getSupabaseStatus().configured,
      },
    });
  } catch (err) {
    next(err);
  }
});
