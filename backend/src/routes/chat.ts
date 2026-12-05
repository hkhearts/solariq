import { Router } from 'express';
import { z } from 'zod';
import { getDb, logActivity, newId } from '../db/index.js';
import { requireAuth } from '../middleware/auth.js';
import { generateChatReply, getAiStatus, type ConversationContext } from '../services/aiService.js';

export const chatRouter = Router();
chatRouter.use(requireAuth);

chatRouter.get('/status', (_req, res) => {
  res.json(getAiStatus());
});

chatRouter.get('/conversations', async (req, res, next) => {
  try {
    const db = await getDb();
    const rows = await db.query<any>(
      `SELECT c.id, c.title, c.bound_project_id, c.created_at, c.updated_at,
              p.title as bound_project_title, p.module_type as bound_project_module
       FROM chat_conversations c
       LEFT JOIN projects p ON p.id = c.bound_project_id AND p.user_id = c.user_id
       WHERE c.user_id = $1
       ORDER BY c.updated_at DESC`,
      [req.user!.id],
    );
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
      `INSERT INTO chat_conversations (id, user_id, title, bound_project_id, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [id, req.user!.id, title, boundProjectId, now, now],
    );

    res.status(201).json({
      conversation: { id, title, bound_project_id: boundProjectId, created_at: now, updated_at: now },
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
    await db.execute(`UPDATE chat_conversations SET context_json = '{}', updated_at = $1 WHERE id = $2 AND user_id = $3`, [
      now,
      req.params.id,
      req.user!.id,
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
      `SELECT id, role, content, metadata_json, created_at FROM chat_messages WHERE conversation_id = $1 AND user_id = $2 ORDER BY created_at ASC`,
      [req.params.id, req.user!.id],
    );
    res.json({
      conversation: convRows[0],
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

    const conv = convRows[0];
    const effectiveBoundProjectId =
      parsed.data.boundProjectId !== undefined ? parsed.data.boundProjectId : conv.bound_project_id;

    if (parsed.data.boundProjectId !== undefined && parsed.data.boundProjectId !== conv.bound_project_id) {
      await db.execute(`UPDATE chat_conversations SET bound_project_id = $1 WHERE id = $2`, [
        effectiveBoundProjectId,
        conv.id,
      ]);
    }

    const historyDesc = await db.query<{ role: 'user' | 'assistant'; content: string }>(
      `SELECT role, content FROM chat_messages WHERE conversation_id = $1 ORDER BY created_at DESC LIMIT 20`,
      [conv.id],
    );
    const dbHistory = historyDesc.reverse();
    const historyRows = dbHistory.length > 0 ? dbHistory : parsed.data.history || [];

    const nowUser = new Date().toISOString();
    const userMsgId = newId('msg');
    await db.execute(
      `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, metadata_json, created_at)
       VALUES ($1,$2,$3,'user',$4,$5,$6)`,
      [
        userMsgId,
        conv.id,
        req.user!.id,
        parsed.data.content,
        JSON.stringify({ hasAttachment: Boolean(parsed.data.attachmentSummary) }),
        nowUser,
      ],
    );

    let convContext: ConversationContext = {};
    try {
      const parsedDbCtx = JSON.parse(conv.context_json || '{}') as ConversationContext;
      convContext = Object.keys(parsedDbCtx).length > 0
        ? parsedDbCtx
        : ((parsed.data.conversationContext || {}) as ConversationContext);
    } catch {
      convContext = (parsed.data.conversationContext || {}) as ConversationContext;
    }

    const aiResp = await generateChatReply({
      user: req.user!,
      userMessage: parsed.data.content,
      boundProjectId: effectiveBoundProjectId,
      conversationContext: convContext,
      history: historyRows,
      clientHour: parsed.data.clientHour,
      attachmentSummary: parsed.data.attachmentSummary,
    });

    const nowBot = new Date().toISOString();
    const botMsgId = newId('msg');
    await db.execute(
      `INSERT INTO chat_messages (id, conversation_id, user_id, role, content, metadata_json, created_at)
       VALUES ($1,$2,$3,'assistant',$4,$5,$6)`,
      [
        botMsgId,
        conv.id,
        req.user!.id,
        aiResp.reply,
        JSON.stringify({ mode: aiResp.mode, contextUsed: aiResp.contextUsed }),
        nowBot,
      ],
    );

    // Update conversation title on first message if generic, and persist updated session context
    const isFirst = historyRows.length === 0;
    const nextTitle = isFirst ? parsed.data.content.slice(0, 56) : conv.title;
    await db.execute(`UPDATE chat_conversations SET title = $1, context_json = $2, updated_at = $3 WHERE id = $4`, [
      nextTitle,
      JSON.stringify(aiResp.updatedContext || {}),
      nowBot,
      conv.id,
    ]);

    await logActivity(req.user!.id, 'chat_message', 'chat', conv.id, `Asked Solariq AI (${aiResp.contextUsed})`);

    res.json({
      userMessage: { id: userMsgId, role: 'user', content: parsed.data.content, created_at: nowUser },
      assistantMessage: {
        id: botMsgId,
        role: 'assistant',
        content: aiResp.reply,
        metadata: { mode: aiResp.mode, contextUsed: aiResp.contextUsed },
        created_at: nowBot,
      },
      title: nextTitle,
      sessionContext: aiResp.updatedContext,
    });
  } catch (err) {
    next(err);
  }
});
