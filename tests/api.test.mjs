import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { makeRuntime } from './harness.mjs';

const day = 86_400_000;
let runtime;
let counter = 0;
const future = (offset = day) => new Date(Date.now() + offset).toISOString().slice(0, 16);
const input = () => ({ title: 'Family Christmas', amount: '23,45', currency: 'PLN', local: future(), zone: 'UTC' });
const slip = (name, wishes = '', links = []) => ({ name, wishes, links });
before(async () => { runtime = await makeRuntime(); });
after(async () => { await runtime?.mf.dispose(); });

async function api(path, { method = 'GET', role, key, body, status = 200, env = runtime, headers = {}, ip } = {}) {
  const response = await env.mf.dispatchFetch(env.base + '/api' + path, {
    method,
    headers: {
      'CF-Connecting-IP': ip ?? ('198.51.100.' + ((counter++ % 240) + 1)),
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      ...(role ? { Authorization: role + ' ' + key } : {}), ...headers
    },
    body: body === undefined ? undefined : JSON.stringify(body)
  });
  const result = await response.json();
  if (status !== null) assert.equal(response.status, status, JSON.stringify(result));
  assert.equal(response.headers.get('cache-control'), 'no-store');
  assert.equal(response.headers.get('referrer-policy'), 'no-referrer');
  return status === null ? { status: response.status, result } : result;
}
const create = extra => api('/events', { method: 'POST', status: 201, body: { ...input(), ...extra } });
function withAuth(event, role) {
  return { role, key: event.token };
}
function ev(event, role, suffix = '', options = {}) {
  return api('/events/' + event.id + suffix, { ...withAuth(event, role), ...options });
}
function invite(event, suffix, options) {
  return ev({ id: event.id, token: event.invite }, 'Invite', suffix, options);
}
const organizer = (event, suffix, options) => ev(event, 'Organizer', suffix, options);
const participant = (event, suffix, options) => ev(event, 'Participant', suffix, options);
function join(event, body, status = 201) {
  return invite(event, '/join', { method: 'POST', body, status });
}
const sql = (query, ...values) => runtime.db.prepare(query).bind(...values);
const due = event => sql('UPDATE events SET draw_at = ? WHERE id = ?', Date.now() - 1500, event.id).run();
const rows = async event => (await sql('SELECT * FROM assignments WHERE event_id = ? ORDER BY giver_id', event.id).all()).results;
const redraw = (event, revision, status = 200) =>
  organizer(event, '/redraw', { method: 'POST', body: { revision }, status });
const reveal = (member, status = 200) => participant(member, '/reveal', { method: 'POST', status });

async function cron(expression = '* * * * *', expected = 200) {
  const response = await runtime.mf.dispatchFetch(runtime.base + '/_test/scheduled?cron=' + encodeURIComponent(expression));
  assert.equal(response.status, expected);
  await response.text();
}

async function pair() {
  const event = await create();
  const a = await join(event, slip('Ola', 'Ola wishes', ['https://example.com/book']));
  const b = await join(event, slip('Kris', 'Kris wishes'));
  return { event, a, b };
}
function assertBijection(assignment, count) {
  assert.equal(assignment.length, count);
  assert.equal(new Set(assignment.map(row => row.giver_id)).size, count);
  assert.equal(new Set(assignment.map(row => row.recipient_id)).size, count);
  assert.ok(assignment.every(row => row.giver_id !== row.recipient_id));
  assert.equal(new Set(assignment.map(row => row.draw_id)).size, 1);
}

test('creates exact budget and independent capabilities, with only hashed tokens in D1', async () => {
  const { event, a } = await pair();
  const publicView = await invite(event);
  const ownView = await participant(a);
  const manage = await organizer(event);
  assert.equal(publicView.budget, 2345);
  assert.equal(publicView.count, 2);
  assert.equal(publicView.members, undefined);
  assert.equal(manage.invite, event.invite);
  assert.deepEqual(ownView.members.map(member => member.name).sort(), ['Kris', 'Ola']);
  assert.equal(ownView.self.wishes, 'Ola wishes');
  assert.ok(!JSON.stringify(ownView).includes('Kris wishes'));
  assert.ok(!JSON.stringify(manage).includes('Ola wishes'));
  assert.ok(!JSON.stringify(publicView).includes('Ola'));
  const storage = JSON.stringify(await sql('SELECT * FROM events WHERE id = ?', event.id).first()) +
    JSON.stringify(await sql('SELECT * FROM participants WHERE event_id = ?', event.id).all());
  for (const key of [event.token, event.invite, a.token]) {
    assert.match(key, /^[\w-]{43}$/);
    assert.ok(!storage.includes(key));
  }
  assert.equal((await api('/events/' + event.id, { status: 401 })).error, 'accessRequired');
  assert.equal((await ev(event, 'Participant', '', { status: 404 })).error, 'missingEvent');
  const other = await create({ title: 'Another Christmas' });
  assert.equal((await ev({ ...event, token: other.token }, 'Organizer', '', { status: 404 })).error, 'missingEvent');
  await participant(a, '', { method: 'DELETE', status: 403 });
  await invite(event, '/reveal', { method: 'POST', status: 403 });
});

test('enforces name normalization, field bounds, link restrictions and 50-person capacity under concurrency', async () => {
  const event = await create();
  await join(event, slip('Żółć'));
  assert.equal((await join(event, slip('zolc'), 409)).error, 'duplicateName');
  assert.equal((await join(event, slip('A'.repeat(81)), 400)).error, 'invalidName');
  assert.equal((await join(event, slip('Test', 'x'.repeat(3001)), 400)).error, 'invalidWishes');
  assert.equal((await join(event, slip('Test', '', ['javascript:alert(1)']), 400)).error, 'invalidLinks');
  assert.equal((await join(event, slip('Test', '', ['https://login:password@example.com']), 400)).error, 'invalidLinks');
  assert.equal((await join(event, slip('Test', '', Array(6).fill('https://example.com')), 400)).error, 'invalidLinks');
  assert.equal((await join(event, slip('Test', '', ['https://example.com/' + 'x'.repeat(2048)]), 400)).error, 'invalidLinks');
  assert.equal((await join(event, slip('Test', 'x'.repeat(25_000)), 413)).error, 'bodyTooLarge');
  for (let i = 1; i < 49; i++) await join(event, slip('Member ' + i));
  const attempts = await Promise.all(['One', 'Two', 'Three'].map(name => join(event, slip(name), null)));
  assert.deepEqual(attempts.map(result => result.status).sort(), [201, 409, 409]);
  assert.equal((await organizer(event)).count, 50);
  await due(event);
  await cron();
  assertBijection(await rows(event), 50);
});

test('removes participants, rotates credentials and rejects cross-event member IDs', async () => {
  const { event, a, b } = await pair();
  const state = await organizer(event);
  const aId = state.members.find(member => member.name === 'Ola').id;
  const bId = state.members.find(member => member.name === 'Kris').id;
  const other = await create();
  await organizer(other, '/members/' + aId + '/replace', { method: 'POST', status: 409 });
  const replacement = await organizer(event, '/members/' + aId + '/replace', { method: 'POST' });
  await participant(a, '', { status: 404 });
  assert.equal((await participant(replacement)).self.name, 'Ola');
  await organizer(event, '/members/' + bId + '/remove', { method: 'POST' });
  await participant(b, '', { status: 404 });
  await participant(replacement, '/slip', { method: 'PATCH', body: slip('Ola S.', 'Updated') });
  assert.equal((await organizer(event)).members[0].name, 'Ola S.');
});

test('blocks a draw with fewer than two members and reschedules within the original lifetime', async () => {
  const event = await create();
  await join(event, slip('First'));
  await due(event);
  assert.equal((await join(event, slip('Late'), 409)).error, 'registrationClosed');
  const blocked = await organizer(event);
  assert.equal(blocked.status, 'blocked');
  assert.equal((await rows(event)).length, 0);
  assert.equal((await organizer(event, '', { method: 'PATCH', body: { ...input(), local: future(91 * day) }, status: 400 })).error, 'dateRange');
  await organizer(event, '', { method: 'PATCH', body: { ...input(), title: 'New date', currency: 'GBP' } });
  const open = await organizer(event);
  assert.equal(open.status, 'open');
  assert.equal(open.title, 'New date');
  assert.equal(open.currency, 'GBP');
  assert.equal(open.expiresAt, blocked.expiresAt);
  await join(event, slip('Second'));
  await due(event);
  assert.equal((await invite(event)).status, 'drawn');
});

test('draws atomically when cron and concurrent requests run; prevents late joins, removals and rescheduling', async () => {
  const { event, a, b } = await pair();
  const giver = (await organizer(event)).members[0].id;
  await due(event);
  const [results, late, removal, edit] = await Promise.all([
    Promise.all([organizer(event), participant(a), participant(b), cron(), cron()]),
    join(event, slip('Late'), null),
    organizer(event, '/members/' + giver + '/remove', { method: 'POST', status: null }),
    organizer(event, '', { method: 'PATCH', body: input(), status: null })
  ]);
  assert.equal(results[0].status, 'drawn');
  for (const mutation of [late, removal, edit]) assert.equal(mutation.status, 409);
  const assigned = await rows(event);
  assertBijection(assigned, 2);
  await cron();
  await organizer(event);
  assert.deepEqual(await rows(event), assigned);
});

test('leaves the event recoverable when an assignment insert fails in the transaction', async () => {
  const { event } = await pair();
  await due(event);
  await runtime.db.prepare(`CREATE TRIGGER test_fail BEFORE INSERT ON assignments BEGIN
    SELECT RAISE(ABORT, 'simulated failure'); END`).run();
  try {
    assert.equal((await organizer(event, '', { status: 503 })).error, 'unavailable');
    const state = await sql('SELECT status, original_draw_at FROM events WHERE id = ?', event.id).first();
    assert.deepEqual(state, { status: 'open', original_draw_at: null });
    assert.equal((await rows(event)).length, 0);
  } finally { await runtime.db.prepare('DROP TRIGGER test_fail').run(); }
  await cron();
  assertBijection(await rows(event), 2);
});

test('replays a redraw safely and preserves the original drawing time and expiry', async () => {
  const { event } = await pair();
  await due(event);
  await cron();
  const first = await organizer(event);
  const before = await rows(event);
  await redraw(event, first.revision);
  await redraw(event, first.revision, 409);
  const second = await organizer(event);
  const after = await rows(event);
  assert.notEqual(before[0].draw_id, after[0].draw_id);
  assert.equal(first.originalDrawAt, second.originalDrawAt);
  assert.equal(first.expiresAt, second.expiresAt);
  assert.equal(first.originalDrawAt + 60 * day, second.expiresAt);
  assertBijection(after, 2);
});

test('reveal and redraw serialize, and disclosure always records the returned assignment', async () => {
  const { event, a } = await pair();
  await due(event);
  const state = await organizer(event);
  const [opened, attempt] = await Promise.all([
    reveal(a), redraw(event, state.revision, null)
  ]);
  assert.ok([200, 409].includes(attempt.status));
  assert.equal(opened.name, 'Kris');
  const records = await rows(event);
  assert.ok(records.some(row => row.first_reveal_actor === 'participant' && row.opened_at !== null));
  const latest = await organizer(event);
  assert.equal(latest.canRedraw, false);
  await redraw(event, latest.revision, 409);
  const replay = await reveal(a);
  assert.deepEqual(replay, opened);
  assert.deepEqual(await rows(event), records);
});

test('emergency disclosure is tracked separately and wishes stay editable after drawing', async () => {
  const { event, a, b } = await pair();
  await due(event);
  const state = await organizer(event);
  const aId = state.members.find(member => member.name === 'Ola').id;
  await participant(b, '/members/' + aId + '/reveal', { method: 'POST', status: 403 });
  const emergency = await organizer(event, '/members/' + aId + '/reveal', { method: 'POST' });
  assert.equal(emergency.name, 'Kris');
  assert.equal((await participant(a)).self.openedAt, null);
  const manager = await organizer(event);
  assert.equal(manager.members.find(member => member.id === aId).revealActor, 'organizer');
  assert.equal(manager.canRedraw, false);
  await redraw(event, manager.revision, 409);
  await participant(b, '/slip', { method: 'PATCH', body: { wishes: '<script>danger</script>', links: ['https://example.com/new'] } });
  await participant(b, '/slip', { method: 'PATCH', body: slip('New identity'), status: 409 });
  const result = await reveal(a);
  assert.deepEqual(result, { name: 'Kris', wishes: '<script>danger</script>', links: ['https://example.com/new'], budget: 2345, currency: 'PLN' });
  const recorded = (await rows(event)).find(row => row.giver_id === aId);
  assert.equal(recorded.first_reveal_actor, 'organizer');
  assert.ok(recorded.organizer_reveal_at && recorded.opened_at);
  assert.ok(!JSON.stringify(await participant(b)).includes('Ola wishes'));
});

test('expiration revokes access, cleanup and organizer deletion cascade', async () => {
  const { event, a } = await pair();
  await due(event);
  await cron();
  await sql('UPDATE events SET expires_at = ? WHERE id = ?', Date.now() - 1, event.id).run();
  assert.equal((await participant(a, '', { status: 410 })).error, 'expired');
  await cron('*/5 * * * *');
  await participant(a, '', { status: 404 });
  for (const table of ['participants', 'assignments']) {
    assert.equal((await sql('SELECT COUNT(*) AS n FROM ' + table + ' WHERE event_id = ?', event.id).first()).n, 0);
  }
  const other = await pair();
  await organizer(other.event, '', { method: 'DELETE' });
  await participant(other.a, '', { status: 404 });
  assert.equal((await sql('SELECT COUNT(*) AS n FROM participants WHERE event_id = ?', other.event.id).first()).n, 0);
});

test('database rejects cross-event and self assignments', async () => {
  const first = await pair();
  const second = await pair();
  const [a] = (await organizer(first.event)).members;
  const [b] = (await organizer(second.event)).members;
  const insert = (recipient, event = first.event) => sql(
    'INSERT INTO assignments (event_id,giver_id,recipient_id,draw_id) VALUES (?,?,?,?)', event.id, a.id, recipient, 'test'
  ).run();
  await assert.rejects(insert(a.id), /CHECK constraint/);
  await assert.rejects(insert(b.id), /FOREIGN KEY/);
});

test('rejects cross-origin writes, bad event input and abusive request bursts', async () => {
  assert.equal((await api('/events', { method: 'POST', status: 403, body: input(), headers: {
    Origin: 'https://other.example'
  } })).error, 'accessDenied');
  assert.equal((await api('/events', { method: 'POST', status: 400, body: { ...input(), title: 'a'.repeat(101) } })).error, 'invalidTitle');
  assert.equal((await api('/events', { method: 'POST', status: 400, body: { ...input(), amount: '0' } })).error, 'invalidBudget');
  for (let i = 0; i < 8; i++) {
    await api('/events', { method: 'POST', status: 400, body: {}, ip: '192.0.2.55' });
  }
  assert.equal((await api('/events', { method: 'POST', status: 429, body: input(), ip: '192.0.2.55' })).error, 'rateLimited');
});

test('requires a valid Turnstile verification on production create and join', async () => {
  const seen = [];
  const env = await makeRuntime({ production: true, overrides: { APP_MODE: 'local' }, outbound: async request => {
    assert.equal(new URL(request.url).hostname, 'challenges.cloudflare.com');
    const data = new URLSearchParams(await request.text());
    const proof = data.get('response');
    seen.push(proof);
    return Response.json(proof === 'reject' ? { success: false } : {
      success: true, hostname: proof === 'wrong-host' ? 'other.test' : 'app.example.test',
      action: proof === 'join' ? 'join' : 'create'
    });
  } });
  try {
    assert.equal((await api('/config', { env })).local, false);
    await api('/events', { method: 'POST', status: 400, env, body: input() });
    for (const challenge of ['reject', 'wrong-host', 'join']) {
      assert.equal((await api('/events', { method: 'POST', status: 400, env, body: { ...input(), challenge } })).error, 'challengeFailed');
    }
    const event = await api('/events', { method: 'POST', status: 201, env, body: { ...input(), challenge: 'create' } });
    await invite(event, '/join', { method: 'POST', status: 400, env, body: slip('Guest') });
    await invite(event, '/join', { method: 'POST', status: 400, env, body: { ...slip('Guest'), challenge: 'create' } });
    await invite(event, '/join', { method: 'POST', status: 201, env, body: { ...slip('Guest'), challenge: 'join' } });
    assert.deepEqual(seen, ['reject', 'wrong-host', 'join', 'create', 'create', 'join']);
  } finally { await env.mf.dispose(); }
});

test('dummy Cloudflare credentials fail closed on production host', async () => {
  const env = await makeRuntime({ production: true, overrides: { TURNSTILE_SECRET_KEY: '1x0000000000000000000000000000000AA' } });
  try {
    assert.equal((await api('/config', { env })).siteKey, null);
    assert.equal((await api('/events', { env, method: 'POST', status: 503, body: { ...input(), challenge: 'dummy' } })).error, 'unavailable');
  } finally { await env.mf.dispose(); }
});

test('two requests to redraw the same revision can commit only one replacement', async () => {
  const { event } = await pair();
  await due(event);
  const state = await organizer(event);
  const results = await Promise.all([
    redraw(event, state.revision, null), redraw(event, state.revision, null)
  ]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 409]);
  assert.equal((await organizer(event)).revision, state.revision + 1);
  assertBijection(await rows(event), 2);
});

test('a failed redraw keeps the previous assignments and drawing revision', async () => {
  const { event } = await pair();
  await due(event);
  const state = await organizer(event);
  const first = await rows(event);
  await runtime.db.prepare(`CREATE TRIGGER test_fail BEFORE INSERT ON assignments BEGIN
    SELECT RAISE(ABORT, 'simulated failure'); END`).run();
  try {
    await redraw(event, state.revision, 503);
    assert.deepEqual(await rows(event), first);
    assert.equal((await organizer(event)).revision, state.revision);
  } finally { await runtime.db.prepare('DROP TRIGGER test_fail').run(); }
  await redraw(event, state.revision);
  assert.notEqual((await rows(event))[0].draw_id, first[0].draw_id);
});
