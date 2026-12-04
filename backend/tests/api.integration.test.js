'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { once } = require('node:events');
const { createSession } = require('../middleware/adminAuth');

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

async function getFreePort() {
  const server = net.createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const port = server.address().port;
  await new Promise((resolve, reject) => {
    server.close(error => error ? reject(error) : resolve());
  });
  return port;
}

async function waitForHealth(url, child, getLogs) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    if (child.exitCode !== null) {
      throw new Error('Backend exited before health check: ' + getLogs());
    }
    try {
      const response = await fetch(url + '/health');
      if (response.ok) return;
    } catch (_) {}
    await delay(250);
  }
  throw new Error('Backend did not become healthy: ' + getLogs());
}

test('Bot-Hosting API starts, protects admin routes, and registers without starting WhatsApp', async t => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-autobot-test-'));
  const port = await getFreePort();
  const secret = 'integration-session-secret-at-least-32-chars';
  const adminToken = 'integration-admin-token-at-least-32-chars';
  let logs = '';

  const child = spawn(process.execPath, [path.join(__dirname, '..', 'server.js')], {
    cwd: path.join(__dirname, '..', '..'),
    env: {
      ...process.env,
      NODE_ENV: 'test',
      SERVER_PORT: String(port),
      WA_DATA_DIR: dataDir,
      RESTORE_WHATSAPP_ON_START: 'false',
      SESSION_SECRET: secret,
      ADMIN_API_TOKEN: adminToken
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });

  child.stdout.on('data', chunk => { logs += chunk.toString(); });
  child.stderr.on('data', chunk => { logs += chunk.toString(); });

  const baseUrl = 'http://127.0.0.1:' + port;
  const session = createSession(secret);

  t.after(async () => {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await Promise.race([once(child, 'exit'), delay(4000)]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill('SIGKILL');
      }
    }
    fs.rmSync(dataDir, { recursive: true, force: true });
  });

  await waitForHealth(baseUrl, child, () => logs);

  const health = await fetch(baseUrl + '/health');
  assert.equal(health.status, 200);
  assert.equal((await health.json()).status, 'healthy');

  const dashboard = await fetch(baseUrl + '/');
  assert.equal(dashboard.status, 200);
  const dashboardHtml = await dashboard.text();
  const scriptPath = dashboardHtml.match(/<script[^>]+src="([^"]+\.js)"/)?.[1];
  assert.ok(scriptPath, 'built dashboard JavaScript asset should be referenced');
  const dashboardScript = await fetch(new URL(scriptPath, baseUrl));
  assert.equal(dashboardScript.status, 200);

  const blockedAccounts = await fetch(baseUrl + '/api/accounts');
  assert.equal(blockedAccounts.status, 401);

  const blockedPairing = await fetch(baseUrl + '/api/pair/pairing-code/233200000000');
  assert.equal(blockedPairing.status, 401);

  const headers = {
    Authorization: 'Bearer ' + session,
    'Content-Type': 'application/json'
  };

  const accounts = await fetch(baseUrl + '/api/accounts', { headers });
  assert.equal(accounts.status, 200);
  assert.equal((await accounts.json()).success, true);

  const registration = await fetch(baseUrl + '/api/pair/register', {
    method: 'POST',
    headers,
    body: JSON.stringify({ phone: '233200000000' })
  });
  assert.equal(registration.status, 201);
  const registered = await registration.json();
  assert.equal(registered.success, true);
  assert.equal(registered.data.account.phone, '233200000000');
  assert.equal(Object.hasOwn(registered.data.account, 'pairingCode'), false);

  const pairing = await fetch(baseUrl + '/api/pair/pairing-code/233200000000', { headers });
  assert.equal(pairing.status, 200);
  const pairingData = await pairing.json();
  assert.equal(pairingData.success, true);
  assert.equal(pairingData.data.available, false);

  assert.match(logs, /Automatic WhatsApp account restoration is disabled/);
});
