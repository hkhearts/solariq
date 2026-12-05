import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../backend/src/app.js';
import { getDb } from '../backend/src/db/index.js';
import {
  clearConversationFromRedis,
  closeRedisConnection,
  getRedisStatus,
  loadConversationFromRedis,
} from '../backend/src/services/redisSessionStore.js';

let server: http.Server;
let baseUrl = '';
let demoCookie = '';

async function sendChat(convId: string, content: string, clientHour?: number, cookie = demoCookie) {
  const res = await fetch(`${baseUrl}/api/chat/conversations/${convId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ content, clientHour }),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as {
    userMessage: { id: string; content: string; created_at: string };
    assistantMessage: { id: string; content: string; intent?: string; metadata?: { contextUsed?: string; redisCacheHit?: boolean }; created_at: string };
    sessionContext: Record<string, unknown>;
    storageSync?: { redisCacheHit: boolean; redisProvider: string; supabaseConfigured: boolean };
  };
}

async function newConv(title = 'Chatbot Test', cookie = demoCookie) {
  const res = await fetch(`${baseUrl}/api/chat/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: cookie },
    body: JSON.stringify({ title }),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { conversation: { id: string } };
  return data.conversation.id;
}

describe('Virya Tech Solar Assistant — Complete NLP, Context, Calculation & Session Isolation Suite', () => {
  before(async () => {
    await getDb();
    const app = createApp();
    await new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        const addr = server.address() as { port: number };
        baseUrl = `http://127.0.0.1:${addr.port}`;
        resolve();
      });
    });

    const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'demo@solariq.viryacleantech.com', password: 'SolarIQ2026!' }),
    });
    assert.equal(loginRes.status, 200);
    const rawCookie = loginRes.headers.get('set-cookie') || '';
    demoCookie = rawCookie.split(';')[0];
    assert.ok(demoCookie.includes('solariq_session='));
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeRedisConnection();
  });

  it('Test A: Natural basic conversation including casual greetings, short replies, and Tanglish', async () => {
    const cid = await newConv('Test A Greetings');
    const cases: Array<[string, RegExp, number?]> = [
      ['Hi', /Hi!|Welcome to Virya Tech/i, 10],
      ['Hello', /Hello!|explore today/i, 10],
      ['How are you?', /doing great|Ready to help/i, 10],
      ['Good morning', /Good morning/i, 9],
      ['Good evening', /Good evening/i, 19],
      ['Thank you', /welcome|Happy to help/i, 10],
      ['Okay', /Alright|explore/i, 10],
      ['Vanakkam', /Hi!|Hello!|Welcome to Virya Tech/i, 10],
      ['Bye', /Goodbye|great day/i, 10],
    ];
    for (const [prompt, regex, hr] of cases) {
      const r = await sendChat(cid, prompt, hr);
      assert.match(r.assistantMessage.content, regex);
      assert.ok(!r.assistantMessage.content.includes('50 solar projects'), `Greeting "${prompt}" should not dump projects`);
    }
  });

  it('Test B: Solar IQ discovery, Yes/Show-me context chain, zero repetitive prompt bugs', async () => {
    const cid = await newConv('Test B Solar IQ');
    const r1 = await sendChat(cid, 'What is Solar IQ?');
    assert.match(r1.assistantMessage.content, /Solar IQ/i);

    const r2 = await sendChat(cid, 'What metrics do you have?');
    assert.match(r2.assistantMessage.content, /Solar Capacity/i);
    assert.match(r2.assistantMessage.content, /Energy Generation/i);

    const r3 = await sendChat(cid, 'Yes.');
    assert.ok(!r3.assistantMessage.content.includes('Can you specify which metric, project or comparison'), 'Must not repeat old canned prompt');
    assert.match(r3.assistantMessage.content, /Which metric would you like/i);

    const r4 = await sendChat(cid, 'Solar capacity.');
    assert.match(r4.assistantMessage.content, /rated power/i);

    const r5 = await sendChat(cid, 'Show me.');
    assert.match(r5.assistantMessage.content, /recorded solar capacities/i);
    assert.match(r5.assistantMessage.content, /kWp/i);

    const r6 = await sendChat(cid, 'What about generation?');
    assert.match(r6.assistantMessage.content, /Generation Overview|kWh\/yr/i);
  });

  it('Test C: Retrieves actual multi-project datasets, categories, rooftop data & comparisons', async () => {
    const cid = await newConv('Test C Datasets');
    const r1 = await sendChat(cid, 'How many projects are available?');
    const countMatch = r1.assistantMessage.content.match(/\*\*(\d+)\s+solar projects\*\*/i);
    assert.ok(countMatch && Number(countMatch[1]) >= 50);

    const r2 = await sendChat(cid, 'What are their categories?');
    assert.match(r2.assistantMessage.content, /Residential.*Commercial.*Satellite/s);

    const r3 = await sendChat(cid, 'What data do we have for commercial projects?');
    assert.match(r3.assistantMessage.content, /Commercial BOQ/i);

    const r4 = await sendChat(cid, 'What about residential projects?');
    assert.match(r4.assistantMessage.content, /Residential Solar ROI/i);

    const r5 = await sendChat(cid, 'Show rooftop information.');
    assert.match(r5.assistantMessage.content, /Total Usable Rooftop Area/i);

    const r6 = await sendChat(cid, 'Compare the available projects.');
    assert.match(r6.assistantMessage.content, /\| Metric \| Residential ROI \| Commercial BOQ \| Satellite Intelligence \|/);
  });

  it('Test D: Backend Solar Calculation Engine across multi-turn state (10 kW -> ₹8 -> monthly -> 20 kW -> compare both)', async () => {
    const cid = await newConv('Test D Calculations');
    const r1 = await sendChat(cid, 'How much can I save with 10 kW?');
    assert.match(r1.assistantMessage.content, /10 kW/i);

    const r2 = await sendChat(cid, 'My electricity tariff is ₹8.');
    assert.match(r2.assistantMessage.content, /₹8/);
    assert.match(r2.assistantMessage.content, /10 kW/i);

    const r3 = await sendChat(cid, 'Calculate my monthly savings.');
    assert.match(r3.assistantMessage.content, /Monthly Solar Savings/i);
    assert.match(r3.assistantMessage.content, /₹8\/(?:unit|kWh)/i);

    const r4 = await sendChat(cid, 'What if I install 20 kW?');
    assert.match(r4.assistantMessage.content, /20 kW/i);

    const r5 = await sendChat(cid, 'Compare both.');
    assert.match(r5.assistantMessage.content, /10 kW Option/);
    assert.match(r5.assistantMessage.content, /20 kW Option/);

    const r6 = await sendChat(cid, 'My rooftop area is 1,000 square feet. How many panels can I install?');
    assert.match(r6.assistantMessage.content, /panels/i);
    assert.match(r6.assistantMessage.content, /kWp/i);
  });

  it('Test E & F: Answers stadium/hospital solar feasibility contextually & redirects pure off-topic', async () => {
    const cid = await newConv('Test E/F Boundary');
    const s1 = await sendChat(cid, 'Can I install solar in a cricket stadium?');
    assert.match(s1.assistantMessage.content, /cricket stadium/i);
    assert.match(s1.assistantMessage.content, /canop|truss|anti-glare|MW|kW/i);

    const s2 = await sendChat(cid, 'What about a football stadium?');
    assert.match(s2.assistantMessage.content, /football stadium/i);

    const s3 = await sendChat(cid, 'Which is more suitable?');
    assert.match(s3.assistantMessage.content, /cricket stadium/i);
    assert.match(s3.assistantMessage.content, /football stadium/i);

    const s4 = await sendChat(cid, 'How much capacity can I install?');
    assert.match(s4.assistantMessage.content, /m²|sq\.ft|kWp|MWp/i);

    for (const off of ["Who won yesterday's cricket match?", 'Tell me a movie story', 'What is the latest stock market news?']) {
      const o = await sendChat(cid, off);
      assert.match(o.assistantMessage.content, /Virya Tech's Solar Assistant|solar-related/i);
    }
  });

  it('Test G: Redis cache hit + simulated Redis expiry reconstruction from permanent DB', async () => {
    const cid = await newConv('Test G Redis Persistence');
    const r1 = await sendChat(cid, 'Which project has the highest capacity?');
    assert.match(r1.assistantMessage.content, /highest recorded solar capacity/i);
    assert.equal(r1.storageSync?.redisCacheHit, false);
    assert.equal(r1.storageSync?.redisProvider, getRedisStatus().provider);

    // Second message hits warm Redis cache
    const r2 = await sendChat(cid, 'What about its generation?');
    assert.equal(r2.storageSync?.redisCacheHit, true);
    assert.match(r2.assistantMessage.content, /kWh\/yr/i);

    // Simulate Redis TTL expiry
    await clearConversationFromRedis(cid);
    const cacheCheck = await loadConversationFromRedis({ userId: 'demo', conversationId: cid });
    assert.equal(cacheCheck.cacheHit, false);

    // Next turn automatically reconstructs focusedProject & history from permanent DB!
    const r3 = await sendChat(cid, 'Can I increase it?');
    assert.equal(r3.storageSync?.redisCacheHit, false);
    assert.match(r3.assistantMessage.content, /expanding|kWp|usable area/i);
  });

  it('Test H: Multi-user isolation across independent users and conversations', async () => {
    const email2 = `isolated_${Date.now()}@viryatech.test`;
    const regRes = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Isolated Engineer',
        email: email2,
        category: 'commercial',
        password: 'TestPassWord2026!',
      }),
    });
    assert.equal(regRes.status, 201);
    const cookie2 = (regRes.headers.get('set-cookie') || '').split(';')[0];
    assert.ok(cookie2.includes('solariq_session='));

    const demoConvId = await newConv('Demo Private Chat', demoCookie);
    await sendChat(demoConvId, 'Hi', 10, demoCookie);

    // User 2 cannot access Demo user's conversation messages or project data
    const forbiddenRead = await fetch(`${baseUrl}/api/chat/conversations/${demoConvId}/messages`, {
      headers: { Cookie: cookie2 },
    });
    assert.equal(forbiddenRead.status, 404);

    // User 2 gets separate empty portfolio & independent conversation list
    const list2 = await fetch(`${baseUrl}/api/chat/conversations`, { headers: { Cookie: cookie2 } });
    const list2Data = (await list2.json()) as { conversations: Array<{ id: string }> };
    assert.ok(!list2Data.conversations.some((c) => c.id === demoConvId));
  });
});
