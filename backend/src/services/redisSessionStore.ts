import { Redis as UpstashRedis } from '@upstash/redis';
import { Redis as IoRedis } from 'ioredis';
import { config } from '../config.js';
import type { ChatHistoryTurn, ConversationContext, RedisSessionRecord } from '../types/chat.js';

interface MemoryCacheEntry {
  value: string;
  expiresAtMs: number;
}

interface RedisKvDriver {
  providerName: 'upstash-redis' | 'ioredis' | 'memory-ttl-fallback';
  isExternal: boolean;
  get(key: string): Promise<string | null>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
  del(...keys: string[]): Promise<void>;
}

const memoryFallbackStore = new Map<string, MemoryCacheEntry>();

function createMemoryDriver(): RedisKvDriver {
  return {
    providerName: 'memory-ttl-fallback',
    isExternal: false,
    async get(key: string): Promise<string | null> {
      const entry = memoryFallbackStore.get(key);
      if (!entry) return null;
      if (Date.now() > entry.expiresAtMs) {
        memoryFallbackStore.delete(key);
        return null;
      }
      return entry.value;
    },
    async set(key: string, value: string, ttlSeconds: number): Promise<void> {
      memoryFallbackStore.set(key, {
        value,
        expiresAtMs: Date.now() + ttlSeconds * 1000,
      });
    },
    async del(...keys: string[]): Promise<void> {
      for (const k of keys) memoryFallbackStore.delete(k);
    },
  };
}

let cachedDriver: RedisKvDriver | null = null;
let rawIoRedisClient: IoRedis | null = null;

export async function closeRedisConnection(): Promise<void> {
  if (rawIoRedisClient) {
    try {
      await rawIoRedisClient.quit();
    } catch {
      rawIoRedisClient.disconnect();
    }
    rawIoRedisClient = null;
  }
  cachedDriver = null;
}

function getRedisDriver(): RedisKvDriver {
  if (cachedDriver) return cachedDriver;

  if (config.redis.upstashRestUrl && config.redis.upstashRestToken) {
    const client = new UpstashRedis({
      url: config.redis.upstashRestUrl,
      token: config.redis.upstashRestToken,
    });
    cachedDriver = {
      providerName: 'upstash-redis',
      isExternal: true,
      async get(key: string): Promise<string | null> {
        const val = await client.get<string>(key);
        if (val === null || val === undefined) return null;
        return typeof val === 'string' ? val : JSON.stringify(val);
      },
      async set(key: string, value: string, ttlSeconds: number): Promise<void> {
        await client.set(key, value, { ex: ttlSeconds });
      },
      async del(...keys: string[]): Promise<void> {
        if (keys.length > 0) await client.del(...keys);
      },
    };
    return cachedDriver;
  }

  if (config.redis.url) {
    const client = new IoRedis(config.redis.url, {
      maxRetriesPerRequest: 2,
      connectTimeout: 4000,
      lazyConnect: true,
    });
    rawIoRedisClient = client;
    client.on('error', (err: Error) => {
      console.warn('[SolarIQ Redis Warning]', err.message);
    });
    cachedDriver = {
      providerName: 'ioredis',
      isExternal: true,
      async get(key: string): Promise<string | null> {
        try {
          return await client.get(key);
        } catch {
          return memoryFallbackStore.get(key)?.value ?? null;
        }
      },
      async set(key: string, value: string, ttlSeconds: number): Promise<void> {
        try {
          await client.set(key, value, 'EX', ttlSeconds);
        } catch {
          memoryFallbackStore.set(key, { value, expiresAtMs: Date.now() + ttlSeconds * 1000 });
        }
      },
      async del(...keys: string[]): Promise<void> {
        try {
          if (keys.length > 0) await client.del(...keys);
        } catch {
          for (const k of keys) memoryFallbackStore.delete(k);
        }
      },
    };
    return cachedDriver;
  }

  cachedDriver = createMemoryDriver();
  return cachedDriver;
}

export function redisKeys(userId: string, sessionId: string, conversationId: string) {
  return {
    userSession: `user:${userId}:session:${sessionId}`,
    chatContext: `chat:${conversationId}:context`,
    chatHistory: `chat:${conversationId}:history`,
    chatState: `chat:${conversationId}:state`,
  };
}

export function getRedisStatus() {
  const driver = getRedisDriver();
  return {
    configured: driver.isExternal,
    provider: driver.providerName,
    ttlSeconds: config.redis.ttlSeconds,
    note: driver.isExternal
      ? `Connected to ${driver.providerName} (TTL ${config.redis.ttlSeconds}s).`
      : 'REDIS_URL / UPSTASH_REDIS_REST_URL not set; using TTL-backed in-memory session cache with automatic Supabase/DB reconstruction.',
  };
}

export async function setUserSessionCache(params: {
  userId: string;
  sessionId: string;
  activeConversationId: string | null;
}): Promise<void> {
  const driver = getRedisDriver();
  const key = `user:${params.userId}:session:${params.sessionId}`;
  const payload: RedisSessionRecord = {
    userId: params.userId,
    sessionId: params.sessionId,
    activeConversationId: params.activeConversationId,
    lastActiveAt: new Date().toISOString(),
    ttlSeconds: config.sessionTtlSeconds,
  };
  await driver.set(key, JSON.stringify(payload), config.sessionTtlSeconds);
}

export async function getUserSessionCache(userId: string, sessionId: string): Promise<RedisSessionRecord | null> {
  const driver = getRedisDriver();
  const raw = await driver.get(`user:${userId}:session:${sessionId}`);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as RedisSessionRecord;
  } catch {
    return null;
  }
}

export async function loadConversationFromRedis(params: {
  userId: string;
  conversationId: string;
}): Promise<{
  context: ConversationContext | null;
  history: ChatHistoryTurn[] | null;
  cacheHit: boolean;
}> {
  const driver = getRedisDriver();
  const ctxKey = `chat:${params.conversationId}:context`;
  const histKey = `chat:${params.conversationId}:history`;
  const stateKey = `chat:${params.conversationId}:state`;

  const [ctxRaw, histRaw, stateRaw] = await Promise.all([
    driver.get(ctxKey),
    driver.get(histKey),
    driver.get(stateKey),
  ]);

  let context: ConversationContext | null = null;
  if (ctxRaw) {
    try {
      const parsed = JSON.parse(ctxRaw) as ConversationContext;
      // Enforce strict multi-user isolation at the cache layer as well
      if (!parsed.userId || parsed.userId === params.userId) {
        context = parsed;
      }
    } catch {
      context = null;
    }
  } else if (stateRaw) {
    try {
      const parsedState = JSON.parse(stateRaw) as { context?: ConversationContext; userId?: string };
      if ((!parsedState.userId || parsedState.userId === params.userId) && parsedState.context) {
        context = parsedState.context;
      }
    } catch {
      context = null;
    }
  }

  let history: ChatHistoryTurn[] | null = null;
  if (histRaw) {
    try {
      const parsedHist = JSON.parse(histRaw) as { userId?: string; turns?: ChatHistoryTurn[] } | ChatHistoryTurn[];
      if (Array.isArray(parsedHist)) {
        history = parsedHist;
      } else if (parsedHist && (!parsedHist.userId || parsedHist.userId === params.userId)) {
        history = parsedHist.turns || [];
      }
    } catch {
      history = null;
    }
  }

  return {
    context,
    history,
    cacheHit: context !== null || history !== null,
  };
}

export async function saveConversationToRedis(params: {
  userId: string;
  sessionId: string;
  conversationId: string;
  context: ConversationContext;
  history: ChatHistoryTurn[];
  ttlSeconds?: number;
}): Promise<void> {
  const driver = getRedisDriver();
  const ttl = params.ttlSeconds ?? config.redis.ttlSeconds;
  const keys = redisKeys(params.userId, params.sessionId, params.conversationId);

  const boundedHistory = params.history.slice(-24);
  const fullContext: ConversationContext = {
    ...params.context,
    userId: params.userId,
    sessionId: params.sessionId,
    conversationId: params.conversationId,
  };

  const statePayload = {
    userId: params.userId,
    sessionId: params.sessionId,
    conversationId: params.conversationId,
    currentIntent: fullContext.currentIntent || null,
    selectedDataset: fullContext.selectedDataset || null,
    focusedProjectId: fullContext.focusedProjectId || null,
    lastMetric: fullContext.lastMetric || null,
    pendingClarification: fullContext.pendingClarification || null,
    pendingOffer: fullContext.pendingOffer || null,
    hasCalcState: Boolean(fullContext.calcInputs),
    updatedAt: new Date().toISOString(),
    context: fullContext,
  };

  await Promise.all([
    setUserSessionCache({
      userId: params.userId,
      sessionId: params.sessionId,
      activeConversationId: params.conversationId,
    }),
    driver.set(keys.chatContext, JSON.stringify(fullContext), ttl),
    driver.set(keys.chatHistory, JSON.stringify({ userId: params.userId, turns: boundedHistory }), ttl),
    driver.set(keys.chatState, JSON.stringify(statePayload), ttl),
  ]);
}

export async function clearConversationFromRedis(conversationId: string): Promise<void> {
  const driver = getRedisDriver();
  await driver.del(
    `chat:${conversationId}:context`,
    `chat:${conversationId}:history`,
    `chat:${conversationId}:state`,
  );
}
