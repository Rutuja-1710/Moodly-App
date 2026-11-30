process.env.NO_PERSIST = '1';
const test = require('node:test');
const assert = require('node:assert');
const { server } = require('../server');

let base;
test.before(async () => { await new Promise((r) => server.listen(0, r)); base = `http://localhost:${server.address().port}`; });
test.after(() => server.close());

async function api(method, path, body, token) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json() };
}
const reg = (u, extra = {}) => api('POST', '/api/auth/register', { name: u, username: u, email: u + '@t.io', password: 'password1', birth_year: 2000, ...extra });

test('auth: register, login, validation, under-13', async () => {
  assert.equal((await reg('alice')).status, 201);
  assert.equal((await reg('alice')).status, 409);
  assert.equal((await reg('kid', { birth_year: new Date().getFullYear() - 10 })).status, 400);
  assert.equal((await reg('weak', { password: 'short' })).status, 400);
  assert.equal((await api('POST', '/api/auth/login', { email: 'alice@t.io', password: 'nope' })).status, 401);
  const l = await api('POST', '/api/auth/login', { email: 'alice@t.io', password: 'password1' });
  assert.equal(l.status, 200);
  assert.equal((await api('GET', '/api/me', null, l.body.token)).body.username, 'alice');
  assert.equal((await api('GET', '/api/me')).status, 401);
});

test('pins: auto mood tag, like, comment, notifications, moderation hold', async () => {
  const a = (await reg('bob')).body.token, b = (await reg('carol')).body.token;
  const p = await api('POST', '/api/pins', { title: 'Cozy candle and coffee', media_url: 'https://x.io/a.jpg', tags: 'candle' }, a);
  assert.equal(p.status, 201);
  assert.ok(p.body.mood_tags.includes('Cozy'));
  assert.equal(p.body.palette.length, 5);
  await api('POST', `/api/pins/${p.body.id}/like`, null, b);
  await api('POST', `/api/pins/${p.body.id}/comments`, { text: 'Lovely!' }, b);
  const n = await api('GET', '/api/notifications', null, a);
  assert.equal(n.body.unread, 2);
  const held = await api('POST', '/api/pins', { title: 'nsfw stuff', media_url: 'https://x.io/b.jpg' }, a);
  assert.equal(held.body.held_for_review, true);
  assert.equal((await api('GET', `/api/pins/${held.body.id}`, null, b)).status, 404);
  const mod = (await api('POST', '/api/auth/login', { email: 'moderator', password: 'moderator123' })).body.token;
  const reports = (await api('GET', '/api/mod/reports', null, mod)).body;
  const rep = reports.find((r) => r.target_id === held.body.id);
  assert.ok(rep);
  assert.equal((await api('GET', '/api/mod/reports', null, a)).status, 403);
  await api('POST', `/api/mod/reports/${rep.id}/resolve`, { action: 'remove' }, mod);
  assert.equal((await api('GET', `/api/pins/${held.body.id}`, null, a)).status, 404);
});

test('mood feed gives >=70% matches, calm-scroll pagination', async () => {
  const f = await api('GET', '/api/feed?mood=Calm&limit=10');
  const match = f.body.pins.filter((p) => p.mood_tags.includes('Calm')).length;
  assert.ok(match >= 7, `matches ${match}`);
  const all = await api('GET', '/api/feed');
  assert.equal(all.body.pins.length, 20);
  assert.ok(all.body.next_cursor);
  const page2 = await api('GET', '/api/feed?cursor=' + all.body.next_cursor);
  assert.ok(page2.body.pins.length > 0);
  assert.ok(!page2.body.pins.some((p) => all.body.pins.find((q) => q.id === p.id)));
});

test('boards: time capsule stays sealed, shared access, search by colour', async () => {
  const a = (await reg('dave')).body.token, b = (await reg('erin')).body.token;
  const future = new Date(Date.now() + 864e5).toISOString();
  const bd = await api('POST', '/api/boards', { title: 'Capsule', visibility: 'public', unlock_at: future, note: 'hi future me' }, a);
  assert.equal(bd.status, 201);
  const pin = (await api('POST', '/api/pins', { title: 'Trek', media_url: 'https://x.io/c.jpg', board_id: bd.body.id, palette: ['#ff0000', '#00ff00', '#0000ff', '#ffff00', '#00ffff'] }, a)).body;
  const view = (await api('GET', `/api/boards/${bd.body.id}`, null, b)).body;
  assert.equal(view.locked, true); assert.equal(view.pin_count, 1); assert.equal(view.pins, undefined); assert.equal(view.note, undefined);
  assert.equal((await api('POST', '/api/boards', { title: 'bad', unlock_at: '2001-01-01' }, a)).status, 400);
  const s = await api('GET', '/api/search?color=%23ff0000');
  assert.ok(s.body.pins.some((p) => p.id === pin.id));
  const priv = (await api('POST', '/api/boards', { title: 'Secret', visibility: 'private' }, a)).body;
  assert.equal((await api('GET', `/api/boards/${priv.id}`, null, b)).status, 404);
});

test('follow, private profile, block, delete account, export', async () => {
  const a = (await reg('fay')).body.token, b = (await reg('gus')).body.token;
  await api('PATCH', '/api/me', { is_private: true }, a);
  await api('POST', '/api/pins', { title: 'Mine', media_url: 'https://x.io/d.jpg' }, a);
  assert.equal((await api('GET', '/api/users/fay', null, b)).body.pins.length, 0);
  await api('POST', '/api/users/fay/follow', null, b);
  assert.equal((await api('GET', '/api/users/fay', null, b)).body.pins.length, 1);
  await api('POST', '/api/users/gus/block', null, a);
  assert.equal((await api('GET', '/api/users/fay', null, b)).body.pins.length, 0);
  assert.ok((await api('GET', '/api/me/export', null, a)).body.pins.length === 1);
  assert.equal((await api('DELETE', '/api/me', null, a)).status, 200);
  assert.equal((await api('GET', '/api/users/fay')).status, 404);
});

test('creator dashboard needs creator role', async () => {
  const a = (await reg('hana')).body.token;
  assert.equal((await api('GET', '/api/creator/stats', null, a)).status, 403);
  await api('PATCH', '/api/me', { role: 'creator' }, a);
  assert.equal((await api('GET', '/api/creator/stats', null, a)).status, 200);
});
