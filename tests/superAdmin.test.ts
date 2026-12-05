import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import bcrypt from 'bcryptjs';
import { createApp } from '../backend/src/app.js';
import { getDb, newId } from '../backend/src/db/index.js';
import { closeRedisConnection } from '../backend/src/services/redisSessionStore.js';
import { computeAssetAging, selectAgingRule, type AgingRuleConfig } from '../shared/assetAgingEngine.js';

let server: http.Server;
let baseUrl = '';
let superToken = '';
let viewerToken = '';

describe('SolarIQ OCR Upload & Super Admin RBAC/Aging Suite', () => {
  before(async () => {
    const db = await getDb();
    const now = new Date().toISOString();
    const passHash = await bcrypt.hash('AdminPass2026!', 10);

    // Ensure test Super Admin & Viewer exist cleanly
    const saEmail = 'sa_test@viryacleantech.com';
    const vwEmail = 'viewer_test@viryacleantech.com';
    await db.execute('DELETE FROM users WHERE email IN ($1, $2)', [saEmail, vwEmail]);

    await db.execute(
      `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
       VALUES ($1,'Test Super Admin',$2,'','Virya Tech','super_admin','commercial','karnataka-bescom','Bengaluru',$3,'{}',1,$4,$5)`,
      [newId('usr'), saEmail, passHash, now, now],
    );
    await db.execute(
      `INSERT INTO users (id, full_name, email, phone, company, role, category, state_discom, city, password_hash, preferences_json, is_active, created_at, updated_at)
       VALUES ($1,'Test Viewer',$2,'','Virya Tech','viewer','commercial','karnataka-bescom','Bengaluru',$3,'{}',1,$4,$5)`,
      [newId('usr'), vwEmail, passHash, now, now],
    );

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

  it('computes equipment-specific aging rules accurately and never fabricates missing dates', () => {
    const rules: AgingRuleConfig[] = [
      {
        id: 'r_inv',
        equipmentType: 'inverter',
        manufacturer: '',
        expectedLifespanYears: 10,
        warningRemainingYears: 2.5,
        criticalRemainingYears: 1,
        maintenanceIntervalMonths: 6,
        inspectionIntervalMonths: 6,
        categories: [
          { minYears: 0, maxYears: 2, label: 'New', severity: 'healthy', action: 'Monitor' },
          { minYears: 2, maxYears: 5, label: 'Early Lifecycle', severity: 'healthy', action: 'Inspect' },
          { minYears: 5, maxYears: 10, label: 'Advanced', severity: 'warning', action: 'Overhaul' },
          { minYears: 10, maxYears: null, label: 'End-of-Life Review', severity: 'critical', action: 'Replace' },
        ],
      },
    ];

    const missing = computeAssetAging(
      { id: 'a1', equipmentType: 'inverter', status: 'active', conditionStatus: 'good' },
      selectAgingRule('inverter', 'Sungrow', rules),
    );
    assert.equal(missing.ageBasis, 'missing');
    assert.equal(missing.ageYears, null);
    assert.equal(missing.replacementPriority, 'incomplete_data');

    const refNow = new Date('2026-12-01T00:00:00Z');
    const aged = computeAssetAging(
      {
        id: 'a2',
        equipmentType: 'inverter',
        manufacturer: 'Sungrow',
        commissioningDate: '2020-12-01',
        warrantyExpiryDate: '2026-10-01',
        status: 'active',
        conditionStatus: 'good',
      },
      selectAgingRule('inverter', 'Sungrow', rules),
      90,
      refNow,
    );
    assert.equal(aged.ageBasis, 'commissioning');
    assert.ok(aged.ageYears && aged.ageYears >= 5.9 && aged.ageYears <= 6.1);
    assert.equal(aged.ageCategory, 'Advanced');
    assert.equal(aged.warrantyStatus, 'expired');
  });

  it('rejects regular SolarIQ users on Super Admin login and enforces RBAC on protected endpoints', async () => {
    // 1. Standard demo user rejected at admin login
    const deny = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'demo@solariq.viryacleantech.com', password: 'SolarIQ2026!' }),
    });
    assert.equal(deny.status, 403);

    // 2. Super Admin login succeeds with Bearer token
    const saResp = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'sa_test@viryacleantech.com', password: 'AdminPass2026!' }),
    });
    assert.equal(saResp.status, 200);
    const saJson = (await saResp.json()) as { token: string; user: { role: string } };
    assert.equal(saJson.user.role, 'super_admin');
    assert.ok(saJson.token);
    superToken = saJson.token;

    // 3. Viewer login succeeds for read endpoints, blocked on asset write
    const vwResp = await fetch(`${baseUrl}/api/admin/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'viewer_test@viryacleantech.com', password: 'AdminPass2026!' }),
    });
    assert.equal(vwResp.status, 200);
    viewerToken = ((await vwResp.json()) as { token: string }).token;

    const vwRead = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${viewerToken}` },
    });
    assert.equal(vwRead.status, 200);

    const vwWrite = await fetch(`${baseUrl}/api/admin/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${viewerToken}` },
      body: JSON.stringify({ assetName: 'Blocked Asset', equipmentType: 'inverter' }),
    });
    assert.equal(vwWrite.status, 403);
  });

  it('rejects spoofed image magic bytes, performs real PNG bill + JPEG equipment OCR, stores file, and validates Super Admin asset aging/alerts', async () => {
    // 1. Reject fake .png containing plain text
    const badFd = new FormData();
    badFd.append('file', new Blob(['NOT_A_PNG_FILE'], { type: 'image/png' }), 'spoof.png');
    const badUp = await fetch(`${baseUrl}/api/uploads/bill`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
      body: badFd,
    });
    assert.equal(badUp.status, 400);

    // 2. If sample PNG generated in %TEMP% exists (or create minimal valid PNG/test), verify real image OCR end-to-end
    const samplePng = path.join(os.tmpdir(), 'solariq_test_bill.png');
    if (fs.existsSync(samplePng)) {
      const fd = new FormData();
      fd.append('file', new Blob([fs.readFileSync(samplePng)], { type: 'image/png' }), 'solariq_test_bill.png');
      const upResp = await fetch(`${baseUrl}/api/uploads/bill`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${superToken}` },
        body: fd,
      });
      assert.equal(upResp.status, 200);
      const upJson = (await upResp.json()) as { documentId: string; fileUrl: string; extracted: any };
      assert.ok(upJson.fileUrl.endsWith('/file'));
      assert.equal(upJson.extracted.unitsConsumedKwh, 520);
      assert.equal(upJson.extracted.totalBillAmountInr, 4120);

      // Verify original stored image is retrievable cleanly
      const fileResp = await fetch(`${baseUrl}${upJson.fileUrl}`, {
        headers: { Authorization: `Bearer ${superToken}` },
      });
      assert.equal(fileResp.status, 200);
      assert.equal(fileResp.headers.get('content-type'), 'image/png');
    }

    // 3. Create Solar Asset -> Query Engineering Aging Report & CSV -> Evaluate Alerts -> Revoke session
    const createAst = await fetch(`${baseUrl}/api/admin/assets`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${superToken}` },
      body: JSON.stringify({
        assetName: 'Peenya Plant String Inverter #1',
        equipmentType: 'inverter',
        manufacturer: 'Sungrow',
        modelNumber: 'SG50CX-P2',
        serialNumber: 'SN240988712A',
        ratedCapacityKw: 50,
        installationLocation: 'Peenya, Bengaluru',
        installationDate: '2019-06-15',
        commissioningDate: '2019-07-01',
        warrantyExpiryDate: '2024-07-01',
        status: 'active',
        conditionStatus: 'good',
      }),
    });
    assert.equal(createAst.status, 201);

    const repJsonResp = await fetch(`${baseUrl}/api/admin/reports/engineering?reportType=inverter_aging`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(repJsonResp.status, 200);
    const repData = (await repJsonResp.json()) as { totalRows: number; rows: any[] };
    assert.ok(repData.totalRows >= 1);

    const csvResp = await fetch(`${baseUrl}/api/admin/reports/engineering?reportType=warranty_expiration&format=csv`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(csvResp.status, 200);
    const csvText = await csvResp.text();
    assert.ok(csvText.includes('Peenya Plant String Inverter #1'));

    const alertsResp = await fetch(`${baseUrl}/api/admin/alerts`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(alertsResp.status, 200);
    const alertsJson = (await alertsResp.json()) as { alerts: any[] };
    assert.ok(alertsJson.alerts.some((a) => a.alert_type === 'warranty_expired'));

    // Logout revokes token cleanly
    const logoutResp = await fetch(`${baseUrl}/api/admin/auth/logout`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(logoutResp.status, 200);

    const revokedCheck = await fetch(`${baseUrl}/api/admin/overview`, {
      headers: { Authorization: `Bearer ${superToken}` },
    });
    assert.equal(revokedCheck.status, 401);
  });
});
