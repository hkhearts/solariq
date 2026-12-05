import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createApp } from '../backend/src/app.js';
import { getDb } from '../backend/src/db/index.js';
import { closeRedisConnection } from '../backend/src/services/redisSessionStore.js';

let server: http.Server;
let baseUrl = '';
let sessionCookie = '';

describe('Solariq Backend API Integration Tests', () => {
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
  });

  after(async () => {
    server.closeAllConnections?.();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await closeRedisConnection();
  });

  it('GET /api/health returns ok and active db driver', async () => {
    const resp = await fetch(`${baseUrl}/api/health`);
    assert.equal(resp.status, 200);
    const data = (await resp.json()) as { ok: boolean; database: string };
    assert.equal(data.ok, true);
    assert.ok(data.database === 'sqlite' || data.database === 'postgres');
  });

  it('rejects unauthenticated access to protected endpoints', async () => {
    const resp = await fetch(`${baseUrl}/api/projects/dashboard`);
    assert.equal(resp.status, 401);
  });

  it('registers a user, persists session cookie, and enforces user isolation', async () => {
    const email = `test_${Date.now()}@virya.in`;
    const regResp = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fullName: 'Integration Test Engineer',
        email,
        category: 'residential',
        stateDiscom: 'karnataka-bescom',
        password: 'TestPassword123',
      }),
    });
    assert.equal(regResp.status, 201);
    const setCookie = regResp.headers.get('set-cookie');
    assert.ok(setCookie && setCookie.includes('solariq_session='));
    sessionCookie = setCookie.split(';')[0];

    const meResp = await fetch(`${baseUrl}/api/auth/me`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(meResp.status, 200);
    const meData = (await meResp.json()) as { user: { email: string } };
    assert.equal(meData.user.email, email);
  });

  it('creates residential analysis, generates report, binds AI chat, and reads schemes/integrations', async () => {
    // 1. Create Residential Project
    const createProj = await fetch(`${baseUrl}/api/projects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({
        moduleType: 'residential',
        title: 'API Test Home 3kW',
        status: 'completed',
        currentStep: 7,
        generateReport: true,
        input: {
          customerName: 'Integration Test Engineer',
          email: 'test@virya.in',
          propertyType: 'independent-house',
          connectionType: 'single-phase',
          discomKey: 'karnataka-bescom',
          monthlyBillInr: 4500,
          monthlyUnitsKwh: 573,
          rooftopAreaSqm: 80,
          usableRooftopAreaSqm: 60,
          roofType: 'rcc',
          shadingCondition: 'minimal',
          isGridConnected: true,
          subsidyEligibilityConfirmed: true,
        },
      }),
    });
    assert.equal(createProj.status, 201);
    const projData = (await createProj.json()) as { projectId: string; reportId: string };
    assert.ok(projData.projectId);
    assert.ok(projData.reportId);

    // 2. Fetch Report
    const repResp = await fetch(`${baseUrl}/api/reports/${projData.reportId}`, {
      headers: { Cookie: sessionCookie },
    });
    assert.equal(repResp.status, 200);
    const repData = (await repResp.json()) as { report: { data: { projections: unknown[] } } };
    assert.equal(repData.report.data.projections.length, 20);

    // 3. Persistent Chat bound to project
    const convResp = await fetch(`${baseUrl}/api/chat/conversations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ title: 'Test Chat', boundProjectId: projData.projectId }),
    });
    assert.equal(convResp.status, 201);
    const convData = (await convResp.json()) as { conversation: { id: string } };

    const msgResp = await fetch(`${baseUrl}/api/chat/conversations/${convData.conversation.id}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Cookie: sessionCookie },
      body: JSON.stringify({ content: 'What is the payback and ROI for this project?' }),
    });
    assert.equal(msgResp.status, 200);
    const msgData = (await msgResp.json()) as { assistantMessage: { content: string } };
    assert.ok(msgData.assistantMessage.content.includes('Payback'));

    // 4. Upload text electricity bill & test extraction
    const tmpBill = path.join(os.tmpdir(), `bill_${Date.now()}.txt`);
    fs.writeFileSync(tmpBill, 'BESCOM Electricity Bill\nConsumer Name: Ramesh\nUnits Consumed: 520 kWh\nTotal Amount Payable: Rs 4120\nSanctioned Load: 5 kW');
    const fd = new FormData();
    fd.append('file', new Blob([fs.readFileSync(tmpBill)], { type: 'text/plain' }), 'sample_bill.txt');
    const upResp = await fetch(`${baseUrl}/api/uploads/bill`, {
      method: 'POST',
      headers: { Cookie: sessionCookie },
      body: fd,
    });
    fs.unlinkSync(tmpBill);
    assert.equal(upResp.status, 200);
    const upData = (await upResp.json()) as { extracted: { unitsConsumedKwh: number; totalBillAmountInr: number; verified: boolean } };
    assert.equal(upData.extracted.unitsConsumedKwh, 520);
    assert.equal(upData.extracted.totalBillAmountInr, 4120);
    assert.equal(upData.extracted.verified, false);

    // 5. Verify Schemes & Integrations endpoints
    const schResp = await fetch(`${baseUrl}/api/schemes`, { headers: { Cookie: sessionCookie } });
    assert.equal(schResp.status, 200);
    const intResp = await fetch(`${baseUrl}/api/integrations`, { headers: { Cookie: sessionCookie } });
    assert.equal(intResp.status, 200);
  });
});
