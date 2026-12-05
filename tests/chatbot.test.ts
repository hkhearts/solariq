import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { createApp } from '../backend/src/app.js';
import { getDb } from '../backend/src/db/index.js';

let server: http.Server;
let baseUrl = '';
let demoCookie = '';

async function sendChat(convId: string, content: string, clientHour?: number) {
  const res = await fetch(`${baseUrl}/api/chat/conversations/${convId}/messages`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: demoCookie },
    body: JSON.stringify({ content, clientHour }),
  });
  assert.equal(res.status, 200);
  return (await res.json()) as {
    userMessage: { id: string; content: string };
    assistantMessage: { id: string; content: string; metadata?: { contextUsed?: string } };
  };
}

async function newConv(title = 'Chatbot Test') {
  const res = await fetch(`${baseUrl}/api/chat/conversations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Cookie: demoCookie },
    body: JSON.stringify({ title }),
  });
  assert.equal(res.status, 201);
  const data = (await res.json()) as { conversation: { id: string } };
  return data.conversation.id;
}

describe('Virya Tech Solar Assistant — Conversational & Data-Aware Suite', () => {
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
  });

  it('Test 1: Responds naturally to greetings and casual messages without dumping project reports', async () => {
    const cid = await newConv('Greetings');
    const greetings: Array<[string, RegExp, number?]> = [
      ['Hi', /Hi!|Welcome to Virya Tech Solar Assistant/i, 10],
      ['Hello', /Hello!|explore your solar data/i, 10],
      ['Good morning', /Good morning/i, 9],
      ['Good afternoon', /Good afternoon/i, 14],
      ['Good evening', /Good evening/i, 19],
      ['Good night', /Good night/i, 23],
      ['How are you?', /doing great|Ready to help/i, 10],
      ['Thank you', /welcome|Happy to help/i, 10],
    ];
    for (const [prompt, regex, hr] of greetings) {
      const r = await sendChat(cid, prompt, hr);
      assert.match(r.assistantMessage.content, regex);
      assert.ok(!r.assistantMessage.content.includes('50 recorded solar projects'), `Greeting "${prompt}" should not dump projects`);
    }
  });

  it('Test 2: Answers general solar knowledge accurately', async () => {
    const cid = await newConv('Solar Knowledge');
    const q1 = await sendChat(cid, 'What is solar energy?');
    assert.match(q1.assistantMessage.content, /photovoltaic|PV/i);

    const q2 = await sendChat(cid, 'Explain rooftop solar');
    assert.match(q2.assistantMessage.content, /rooftop|net meter/i);

    const q3 = await sendChat(cid, 'What is the difference between kW and kWh?');
    assert.match(q3.assistantMessage.content, /power/i);
    assert.match(q3.assistantMessage.content, /energy/i);

    const q4 = await sendChat(cid, 'How does a solar inverter work?');
    assert.match(q4.assistantMessage.content, /DC|AC|MPPT/i);
  });

  it('Test 3: Retrieves actual database-backed stats across all 3 project modules', async () => {
    const cid = await newConv('Actual Data');
    const r1 = await sendChat(cid, 'How many solar projects do we have?');
    const countMatch = r1.assistantMessage.content.match(/\*\*(\d+)\s+solar projects\*\*/i);
    assert.ok(countMatch && Number(countMatch[1]) >= 50);
    assert.match(r1.assistantMessage.content, /Residential/i);
    assert.match(r1.assistantMessage.content, /Commercial/i);
    assert.match(r1.assistantMessage.content, /Satellite/i);

    const r2 = await sendChat(cid, 'What is the total solar capacity?');
    assert.match(r2.assistantMessage.content, /kWp/i);

    const r3 = await sendChat(cid, 'Analyse our rooftop data');
    assert.match(r3.assistantMessage.content, /Total Usable Rooftop Area/i);
    assert.match(r3.assistantMessage.content, /m²/i);
  });

  it('Test 4: Maintains conversation context across follow-up turns', async () => {
    const cid = await newConv('Context Chain');
    await sendChat(cid, 'Tell me about our three projects');
    const highest = await sendChat(cid, 'Which project has the highest capacity?');
    assert.match(highest.assistantMessage.content, /highest recorded solar capacity/i);

    const itsGen = await sendChat(cid, 'What about its generation?');
    assert.match(itsGen.assistantMessage.content, /kWh\/yr/i);

    const cmp = await sendChat(cid, 'Compare it with the second-highest project');
    assert.match(cmp.assistantMessage.content, /\| Metric \|/);
    assert.match(cmp.assistantMessage.content, /Capacity difference/i);
  });

  it('Test 5: Politely redirects out-of-scope questions', async () => {
    const cid = await newConv('Out of Scope');
    for (const q of ["Who won yesterday's cricket match?", 'Tell me a movie story', 'Write an unrelated Java program']) {
      const r = await sendChat(cid, q);
      assert.match(r.assistantMessage.content, /Virya Tech|solar/i);
      assert.ok(!r.assistantMessage.content.includes('public class'), 'Should not write Java code');
    }
  });

  it('Test 6: Explicitly handles missing telemetry without fabricating values', async () => {
    const cid = await newConv('Missing Metric');
    const r = await sendChat(cid, 'What is the real-time voltage telemetry on our inverter?');
    assert.match(r.assistantMessage.content, /couldn't find that information/i);
  });
});
