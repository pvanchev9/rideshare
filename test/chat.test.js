const { test } = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const jwt = require('jsonwebtoken');
const { createChatRouter } = require('../app/routes/chatRoutes');

process.env.JWT_SECRET = 'chat-test-only-secret';

async function server(t, query) {
  const app = express();
  app.use(express.json());
  app.use('/chat', createChatRouter({ query }));
  const http = app.listen(0, '127.0.0.1');
  await new Promise(resolve => http.once('listening', resolve));
  t.after(() => new Promise(resolve => http.close(resolve)));
  return async (path, { accountId = 11, token, body, role = 'passenger', method } = {}) => {
    const result = await fetch(`http://127.0.0.1:${http.address().port}/chat${path}`, {
      method: method || (body ? 'POST' : 'GET'),
      headers: { 'Content-Type': 'application/json', Authorization: token ?? jwt.sign({ accountId, userId: 99, userType: role }, process.env.JWT_SECRET) },
      body: body && JSON.stringify(body),
    });
    return { status: result.status, body: await result.json(), cache: result.headers.get('cache-control') };
  };
}

test('chat rejects missing, forged, expired, and legacy credentials before database access', async t => {
  const request = await server(t, () => assert.fail('Must not query with invalid credentials'));
  for (const token of ['', 'forged', jwt.sign({ accountId: 11 }, process.env.JWT_SECRET, { expiresIn: -1 }), jwt.sign({ userId: 11 }, process.env.JWT_SECRET)]) {
    assert.equal((await request('/', { token })).status, 401);
  }
});

test('nonparticipants cannot read, send, or acknowledge messages', async t => {
  let calls = 0;
  const request = await server(t, async (sql, params) => {
    calls++;
    assert.match(sql, /p.user_id = \? OR d.user_id = \?/);
    assert.match(sql, /JOIN user_accounts passenger/);
    assert.deepEqual(params, ['5', 77, 77]);
    return [[]];
  });
  for (const [path, body] of [['/5/messages', undefined], ['/5/messages', { body: 'Hello', client_id: 'x' }], ['/5/read', { last_message_id: 1 }]]) {
    assert.equal((await request(path, { body, accountId: 77 })).status, 404);
  }
  assert.equal(calls, 3);
});

test('participant sends are attributed to shared identity, retries stay unique, and switching roles preserves access', async t => {
  const stored = new Map();
  const request = await server(t, async (sql, params) => {
    if (sql.startsWith('SELECT r.status')) {
      assert.deepEqual(params.slice(1), [11, 11]);
      return [[{ status: 'P' }]];
    }
    assert.match(sql, /ON DUPLICATE KEY UPDATE/);
    assert.deepEqual(params, [5, 11, 'send-1', 'Hello']);
    stored.set(params.slice(0, 3).join(':'), params[3]);
    return [{ insertId: 1 }];
  });
  for (const role of ['passenger', 'driver']) {
    const result = await request('/5/messages', { role, body: { body: ' Hello ', client_id: 'send-1', sender_id: 77 } });
    assert.equal(result.status, 201);
    assert.equal(result.cache, 'no-store');
  }
  assert.equal(stored.size, 1);
});

test('invalid content and cursors do not reach message queries', async t => {
  const request = await server(t, async sql => {
    assert.ok(sql.startsWith('SELECT r.status'));
    return [[{ status: 'R' }]];
  });
  for (const body of ['', ' ', 'x'.repeat(2001), 42, null]) {
    assert.equal((await request('/5/messages', { body: { body, client_id: 'x' } })).status, 400);
  }
  assert.equal((await request('/5/messages', { body: { body: 'hello', client_id: 'bad ID!' } })).status, 400);
  assert.equal((await request('/5/messages?after=-1')).status, 400);
  assert.equal((await request('/5/messages?after=abc')).status, 400);
  assert.equal((await request('/5/read', { body: { last_message_id: -1 } })).status, 400);
  assert.equal((await request('/bad/messages')).status, 400);
});

test('message pages return safe plain text, ordered cursors and JSON booleans', async t => {
  const request = await server(t, async (sql, params) => {
    if (sql.startsWith('SELECT r.status')) return [[{ status: 'C' }]];
    assert.match(sql, /ORDER BY id LIMIT 100/);
    assert.deepEqual(params, [11, 5, 100]);
    return [[{ id: 101, body: '<script>alert(1)</script>', mine: 0, created_at: new Date('2026-09-19T12:00:00Z') }]];
  });
  const result = await request('/5/messages?after=100');
  assert.equal(result.status, 200);
  assert.equal(result.body[0].mine, false);
  assert.equal(result.body[0].body, '<script>alert(1)</script>');
  assert.equal(result.body[0].created_at, '2026-09-19T12:00:00.000Z');
});

test('read receipts cannot advance to a future message or move backwards', async t => {
  const request = await server(t, async (sql, params) => {
    if (sql.startsWith('SELECT r.status')) return [[{ status: 'R' }]];
    assert.match(sql, /WHERE reservation_id = \? AND id = \?/);
    assert.match(sql, /GREATEST\(last_message_id, VALUES\(last_message_id\)\)/);
    assert.deepEqual(params, [11, 5, 100]);
    return [{ affectedRows: 0 }];
  });
  assert.equal((await request('/5/read', { body: { last_message_id: 100 } })).status, 200);
});

test('inbox restricts membership and normalizes SQL numeric values', async t => {
  const request = await server(t, async (sql, params) => {
    assert.match(sql, /WHERE \(p.user_id = \? OR d.user_id = \?\)/);
    assert.match(sql, /m.sender_id <> \?/);
    assert.deepEqual(params, [11, 11, 11, 11, 11]);
    return [[{ id: '5', ride_id: '8', partner_name: 'Driver', preview: null, unread: '3', status: 'P' }]];
  });
  const result = await request('/');
  assert.equal(result.body[0].unread, 3);
  assert.equal(result.body[0].id, 5);
});
