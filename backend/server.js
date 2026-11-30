// Moodly API - implements the MVP + v1.1 scope of the Moodly SRS v1.0 with zero npm dependencies.
const http = require('http');
const crypto = require('crypto');
const store = require('./store');
const { seed } = require('./seed');
const { MOODS, autoTagMoods, paletteFor, scanContent } = require('./logic');

const PORT = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || crypto.randomBytes(32).toString('hex');
const FRONTEND_ORIGIN = process.env.FRONTEND_ORIGIN || '*';
const PAGE = 20; // Calm Scroll: sets of 20 (FR-15)

store.load();
const db = store.db;

// ---------- helpers ----------
class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (m) => new HttpError(400, m);
const now = () => new Date().toISOString();

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
}
function checkPassword(pw, stored) {
  const [salt, hash] = stored.split(':');
  const a = Buffer.from(hash, 'hex');
  const b = crypto.scryptSync(pw, salt, 64);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
function signToken(user) {
  const body = b64({ sub: user.id, exp: Date.now() + 7 * 864e5 });
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const sig = crypto.createHmac('sha256', JWT_SECRET).update(head + '.' + body).digest('base64url');
  return `${head}.${body}.${sig}`;
}
function verifyToken(t) {
  const [h, b, s] = (t || '').split('.');
  if (!h || !b || !s) return null;
  const exp = crypto.createHmac('sha256', JWT_SECRET).update(h + '.' + b).digest('base64url');
  if (exp.length !== s.length || !crypto.timingSafeEqual(Buffer.from(exp), Buffer.from(s))) return null;
  const p = JSON.parse(Buffer.from(b, 'base64url').toString());
  return p.exp > Date.now() ? p : null;
}

const byId = (arr, id) => arr.find((x) => x.id === Number(id));
const userByName = (n) => db.users.find((u) => u.username === String(n).toLowerCase());
const publicUser = (u, viewer) => u && ({
  id: u.id, name: u.name, username: u.username, bio: u.bio, avatar: u.avatar, role: u.role,
  is_private: u.is_private, followers: db.follows.filter((f) => f.type === 'user' && f.target === u.id).length,
  following: viewer ? db.follows.some((f) => f.user === viewer.id && f.type === 'user' && f.target === u.id) : false,
});
const selfUser = (u) => ({ ...publicUser(u, u), email: u.email, settings: u.settings, daily_goal_min: u.daily_goal_min, calm_scroll: u.calm_scroll, status: u.status });

const isBlocked = (a, b) => db.blocks.some((x) => (x.user === a && x.target === b) || (x.user === b && x.target === a));
const isFollowing = (uid, target) => db.follows.some((f) => f.user === uid && f.type === 'user' && f.target === target);

function canSeePin(pin, viewer) {
  if (pin.status === 'removed') return false;
  if (pin.status === 'held') return !!viewer && (viewer.id === pin.owner_id || viewer.role === 'moderator');
  const owner = byId(db.users, pin.owner_id);
  if (!owner || owner.status === 'suspended') return false;
  if (viewer && isBlocked(viewer.id, owner.id)) return false;
  if (owner.is_private && !(viewer && (viewer.id === owner.id || isFollowing(viewer.id, owner.id) || viewer.role === 'moderator'))) return false;
  return true;
}
function pinView(pin, viewer) {
  const owner = byId(db.users, pin.owner_id);
  return {
    id: pin.id, title: pin.title, description: pin.description, media_url: pin.media_url, link: pin.link,
    type: pin.type, tags: pin.tags, mood_tags: pin.mood_tags, palette: pin.palette, status: pin.status,
    created_at: pin.created_at, owner: owner && { id: owner.id, name: owner.name, username: owner.username, avatar: owner.avatar },
    likes: db.likes.filter((l) => l.pin === pin.id).length,
    saves: db.boardPins.filter((b) => b.pin_id === pin.id).length,
    comments: db.comments.filter((c) => c.pin === pin.id).length,
    liked: viewer ? db.likes.some((l) => l.pin === pin.id && l.user === viewer.id) : false,
  };
}
function boardUnlocked(b) { return !b.is_time_capsule || !b.unlock_at || new Date(b.unlock_at) <= new Date(); }
function canSeeBoard(b, viewer) {
  if (viewer && (viewer.id === b.owner_id || viewer.role === 'moderator')) return true;
  if (b.visibility === 'public') return true;
  if (b.visibility === 'shared') return !!viewer && b.collaborators.includes(viewer.id);
  return false;
}
function boardView(b, viewer, withPins) {
  const owner = byId(db.users, b.owner_id);
  const locked = !boardUnlocked(b);
  const links = db.boardPins.filter((x) => x.board_id === b.id).sort((x, y) => x.position - y.position);
  const out = {
    id: b.id, title: b.title, visibility: b.visibility, is_time_capsule: b.is_time_capsule, unlock_at: b.unlock_at,
    locked, owner: owner && { id: owner.id, name: owner.name, username: owner.username }, pin_count: links.length,
    collaborators: b.collaborators,
  };
  if (!locked) out.note = b.note;
  // FR-12: while locked only title + pin count are visible (owner included, so the capsule stays sealed)
  if (withPins && !locked) {
    out.pins = links.map((l) => byId(db.pins, l.pin_id)).filter((p) => p && canSeePin(p, viewer)).map((p) => pinView(p, viewer));
  }
  return out;
}

function notify(userId, type, text, data = {}) {
  const u = byId(db.users, userId);
  if (!u || (u.settings && u.settings[type] === false)) return;
  db.notifications.push({ id: store.nextId(), user: userId, type, text, data, read: false, created_at: now() });
}

// ---------- rate limiting (SRS: API rate limiting) ----------
const hits = new Map();
function rateLimit(ip, limit = 300, windowMs = 60000) {
  const t = Date.now();
  const rec = hits.get(ip) || { n: 0, reset: t + windowMs };
  if (t > rec.reset) { rec.n = 0; rec.reset = t + windowMs; }
  rec.n++; hits.set(ip, rec);
  if (rec.n > limit) throw new HttpError(429, 'Too many requests, slow down');
}
setInterval(() => { const t = Date.now(); for (const [k, v] of hits) if (t > v.reset) hits.delete(k); }, 60000).unref();

// ---------- routing ----------
const routes = [];
function route(method, pattern, handler, opts = {}) {
  const keys = [];
  const rx = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '([^/]+)'; }) + '/?$');
  routes.push({ method, rx, keys, handler, opts });
}
const needAuth = (ctx) => { if (!ctx.user) throw new HttpError(401, 'Login required'); return ctx.user; };
const needRole = (ctx, ...roles) => { const u = needAuth(ctx); if (!roles.includes(u.role)) throw new HttpError(403, 'Not allowed'); return u; };
const str = (v, max, name) => {
  if (typeof v !== 'string' || !v.trim()) throw bad(`${name} is required`);
  if (v.length > max) throw bad(`${name} is too long (max ${max})`);
  return v.trim();
};
const optStr = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const validUrl = (v, name) => { try { const u = new URL(v); if (!/^https?:$/.test(u.protocol)) throw 0; return v; } catch { throw bad(`${name} must be a valid http(s) URL`); } };

// ----- health -----
route('GET', '/api/health', () => ({ ok: true, time: now(), moods: MOODS }));
route('GET', '/api/moods', () => MOODS);

// ----- auth (FR-1: email + password; phone OTP / Google / Apple are out of scope here) -----
route('POST', '/api/auth/register', ({ body }) => {
  const email = str(body.email, 120, 'email').toLowerCase();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw bad('Enter a valid email');
  const username = str(body.username, 30, 'username').toLowerCase();
  if (!/^[a-z0-9_]{3,30}$/.test(username)) throw bad('Username: 3-30 letters, numbers or underscore');
  const password = str(body.password, 200, 'password');
  if (password.length < 8) throw bad('Password must be at least 8 characters');
  const year = Number(body.birth_year);
  if (!year || year < 1900 || year > new Date().getFullYear()) throw bad('birth_year is required');
  if (new Date().getFullYear() - year < 13) throw bad('You must be at least 13 to create an account'); // Privacy: no under-13 accounts
  if (db.users.some((u) => u.email === email)) throw new HttpError(409, 'Email already registered');
  if (userByName(username)) throw new HttpError(409, 'Username taken');
  const u = {
    id: store.nextId(), name: str(body.name, 60, 'name'), username, email, password_hash: hashPassword(password),
    role: 'user', bio: '', avatar: '', is_private: false, status: 'active', birth_year: year,
    settings: { follow: true, comment: true, save: true, invite: true, unlock: true }, daily_goal_min: 30, calm_scroll: false,
    created_at: now(),
  };
  db.users.push(u); store.save();
  return { status: 201, body: { token: signToken(u), user: selfUser(u) } };
}, { limit: 20 });

route('POST', '/api/auth/login', ({ body }) => {
  const id = String(body.email || body.username || '').toLowerCase();
  const u = db.users.find((x) => x.email === id || x.username === id);
  if (!u || !checkPassword(String(body.password || ''), u.password_hash)) throw new HttpError(401, 'Wrong email or password');
  if (u.status === 'suspended') throw new HttpError(403, 'This account is suspended');
  return { token: signToken(u), user: selfUser(u) };
}, { limit: 20 });

route('GET', '/api/me', (ctx) => selfUser(needAuth(ctx)));
route('PATCH', '/api/me', (ctx) => { // FR-2 profile + settings, creator upgrade
  const u = needAuth(ctx), b = ctx.body;
  if (b.name !== undefined) u.name = str(b.name, 60, 'name');
  if (b.bio !== undefined) u.bio = optStr(b.bio, 300);
  if (b.avatar !== undefined) u.avatar = b.avatar ? validUrl(b.avatar, 'avatar') : '';
  if (b.is_private !== undefined) u.is_private = !!b.is_private;
  if (b.calm_scroll !== undefined) u.calm_scroll = !!b.calm_scroll;
  if (b.daily_goal_min !== undefined) u.daily_goal_min = Math.min(480, Math.max(5, Number(b.daily_goal_min) || 30));
  if (b.settings && typeof b.settings === 'object') for (const k of Object.keys(u.settings)) if (k in b.settings) u.settings[k] = !!b.settings[k];
  if (b.role === 'creator' && u.role === 'user') u.role = 'creator';
  store.save();
  return selfUser(u);
});
route('DELETE', '/api/me', (ctx) => { // FR-3 delete account and all data
  const u = needAuth(ctx);
  if (u.role === 'moderator') throw new HttpError(403, 'Moderator accounts cannot be self-deleted');
  const pinIds = new Set(db.pins.filter((p) => p.owner_id === u.id).map((p) => p.id));
  const boardIds = new Set(db.boards.filter((b) => b.owner_id === u.id).map((b) => b.id));
  db.pins = db.pins.filter((p) => !pinIds.has(p.id));
  db.boards = db.boards.filter((b) => !boardIds.has(b.id));
  db.boardPins = db.boardPins.filter((x) => !pinIds.has(x.pin_id) && !boardIds.has(x.board_id));
  db.likes = db.likes.filter((l) => l.user !== u.id && !pinIds.has(l.pin));
  db.comments = db.comments.filter((c) => c.user !== u.id && !pinIds.has(c.pin));
  db.follows = db.follows.filter((f) => f.user !== u.id && !(f.type === 'user' && f.target === u.id));
  db.blocks = db.blocks.filter((x) => x.user !== u.id && x.target !== u.id);
  db.notifications = db.notifications.filter((n) => n.user !== u.id);
  db.reports = db.reports.filter((r) => r.reporter !== u.id);
  db.users = db.users.filter((x) => x.id !== u.id);
  store.save();
  return { deleted: true };
});
route('GET', '/api/me/export', (ctx) => { // DPDP: data export
  const u = needAuth(ctx);
  return {
    profile: selfUser(u),
    pins: db.pins.filter((p) => p.owner_id === u.id),
    boards: db.boards.filter((b) => b.owner_id === u.id),
    likes: db.likes.filter((l) => l.user === u.id),
    comments: db.comments.filter((c) => c.user === u.id),
    follows: db.follows.filter((f) => f.user === u.id),
  };
});

// ----- users, follow (FR-9) -----
route('GET', '/api/users/:username', (ctx) => {
  const u = userByName(ctx.params.username);
  if (!u || u.status === 'suspended') throw new HttpError(404, 'User not found');
  const pins = db.pins.filter((p) => p.owner_id === u.id && canSeePin(p, ctx.user)).sort((a, b) => b.id - a.id).map((p) => pinView(p, ctx.user));
  const boards = db.boards.filter((b) => b.owner_id === u.id && canSeeBoard(b, ctx.user)).map((b) => boardView(b, ctx.user));
  const hidden = u.is_private && !(ctx.user && (ctx.user.id === u.id || isFollowing(ctx.user.id, u.id)));
  return { user: publicUser(u, ctx.user), pins: hidden ? [] : pins, boards: hidden ? [] : boards, private_hidden: hidden };
});
route('POST', '/api/users/:username/follow', (ctx) => {
  const me = needAuth(ctx), u = userByName(ctx.params.username);
  if (!u) throw new HttpError(404, 'User not found');
  if (u.id === me.id) throw bad("You can't follow yourself");
  if (isBlocked(me.id, u.id)) throw new HttpError(403, 'Not allowed');
  if (!isFollowing(me.id, u.id)) {
    db.follows.push({ user: me.id, type: 'user', target: u.id, created_at: now() });
    notify(u.id, 'follow', `${me.name} started following you`, { username: me.username });
    store.save();
  }
  return publicUser(u, me);
});
route('DELETE', '/api/users/:username/follow', (ctx) => {
  const me = needAuth(ctx), u = userByName(ctx.params.username);
  if (!u) throw new HttpError(404, 'User not found');
  db.follows = db.follows.filter((f) => !(f.user === me.id && f.type === 'user' && f.target === u.id));
  store.save();
  return publicUser(u, me);
});
route('POST', '/api/users/:username/block', (ctx) => { // FR-17
  const me = needAuth(ctx), u = userByName(ctx.params.username);
  if (!u || u.id === me.id) throw bad('Cannot block this user');
  if (!db.blocks.some((b) => b.user === me.id && b.target === u.id)) db.blocks.push({ user: me.id, target: u.id });
  db.follows = db.follows.filter((f) => !(f.type === 'user' && ((f.user === me.id && f.target === u.id) || (f.user === u.id && f.target === me.id))));
  store.save();
  return { blocked: true };
});
route('DELETE', '/api/users/:username/block', (ctx) => {
  const me = needAuth(ctx), u = userByName(ctx.params.username);
  if (!u) throw new HttpError(404, 'User not found');
  db.blocks = db.blocks.filter((b) => !(b.user === me.id && b.target === u.id));
  store.save();
  return { blocked: false };
});

// ----- pins (FR-4, FR-5, FR-9, FR-14, FR-16) -----
route('POST', '/api/pins', (ctx) => {
  const u = needAuth(ctx), b = ctx.body;
  const title = str(b.title, 120, 'title');
  const media_url = validUrl(str(b.media_url, 600, 'media_url'), 'media_url');
  const description = optStr(b.description, 1000);
  const tags = (Array.isArray(b.tags) ? b.tags : String(b.tags || '').split(','))
    .map((t) => String(t).trim().toLowerCase().replace(/^#/, '')).filter(Boolean).slice(0, 10);
  const scan = scanContent(`${title} ${description} ${tags.join(' ')}`);
  let mood_tags = Array.isArray(b.mood_tags) ? b.mood_tags.filter((m) => MOODS.includes(m)) : [];
  if (!mood_tags.length) mood_tags = autoTagMoods(`${title} ${description} ${tags.join(' ')}`); // FR-11 auto-tag, creator may override
  const palette = Array.isArray(b.palette) && b.palette.length === 5 && b.palette.every((c) => /^#[0-9a-f]{6}$/i.test(c)) ? b.palette : paletteFor(title + media_url, mood_tags);
  const pin = {
    id: store.nextId(), owner_id: u.id, title, description, media_url, link: b.link ? validUrl(b.link, 'link') : '',
    type: b.type === 'video' ? 'video' : 'image', tags, mood_tags, palette,
    status: scan.flagged ? 'held' : 'active', created_at: now(), impressions: 0,
  };
  db.pins.push(pin);
  if (scan.flagged) db.reports.push({ id: store.nextId(), reporter: 0, target_type: 'pin', target_id: pin.id, reason: 'Auto-scan: ' + scan.reason, status: 'open', created_at: now() });
  if (b.board_id) { const bd = byId(db.boards, b.board_id); if (bd && bd.owner_id === u.id) addToBoard(bd, pin, u); }
  store.save();
  return { status: 201, body: { ...pinView(pin, u), held_for_review: scan.flagged } };
});
route('GET', '/api/pins/:id', (ctx) => {
  const p = byId(db.pins, ctx.params.id);
  if (!p || !canSeePin(p, ctx.user)) throw new HttpError(404, 'Pin not found');
  p.impressions = (p.impressions || 0) + 1; store.save();
  const related = db.pins.filter((x) => x.id !== p.id && canSeePin(x, ctx.user) && x.status === 'active' &&
    (x.mood_tags.some((m) => p.mood_tags.includes(m)) || x.tags.some((t) => p.tags.includes(t))))
    .sort((a, b) => b.id - a.id).slice(0, 12).map((x) => pinView(x, ctx.user));
  return { ...pinView(p, ctx.user), related };
});
route('PATCH', '/api/pins/:id', (ctx) => {
  const u = needAuth(ctx), p = byId(db.pins, ctx.params.id);
  if (!p || p.owner_id !== u.id) throw new HttpError(404, 'Pin not found');
  const b = ctx.body;
  if (b.title !== undefined) p.title = str(b.title, 120, 'title');
  if (b.description !== undefined) p.description = optStr(b.description, 1000);
  if (b.link !== undefined) p.link = b.link ? validUrl(b.link, 'link') : '';
  if (b.tags !== undefined) p.tags = (Array.isArray(b.tags) ? b.tags : String(b.tags).split(',')).map((t) => String(t).trim().toLowerCase()).filter(Boolean).slice(0, 10);
  if (Array.isArray(b.mood_tags)) p.mood_tags = b.mood_tags.filter((m) => MOODS.includes(m)); // creator override
  store.save();
  return pinView(p, u);
});
route('DELETE', '/api/pins/:id', (ctx) => {
  const u = needAuth(ctx), p = byId(db.pins, ctx.params.id);
  if (!p || p.owner_id !== u.id) throw new HttpError(404, 'Pin not found');
  removePin(p.id); store.save();
  return { deleted: true };
});
function removePin(id) {
  db.pins = db.pins.filter((p) => p.id !== id);
  db.boardPins = db.boardPins.filter((x) => x.pin_id !== id);
  db.likes = db.likes.filter((l) => l.pin !== id);
  db.comments = db.comments.filter((c) => c.pin !== id);
}
route('POST', '/api/pins/:id/like', (ctx) => {
  const u = needAuth(ctx), p = byId(db.pins, ctx.params.id);
  if (!p || !canSeePin(p, u)) throw new HttpError(404, 'Pin not found');
  if (!db.likes.some((l) => l.pin === p.id && l.user === u.id)) {
    db.likes.push({ pin: p.id, user: u.id });
    if (p.owner_id !== u.id) notify(p.owner_id, 'like', `${u.name} liked "${p.title}"`, { pin: p.id });
    store.save();
  }
  return pinView(p, u);
});
route('DELETE', '/api/pins/:id/like', (ctx) => {
  const u = needAuth(ctx), p = byId(db.pins, ctx.params.id);
  if (!p) throw new HttpError(404, 'Pin not found');
  db.likes = db.likes.filter((l) => !(l.pin === p.id && l.user === u.id)); store.save();
  return pinView(p, u);
});
route('GET', '/api/pins/:id/comments', (ctx) => {
  const p = byId(db.pins, ctx.params.id);
  if (!p || !canSeePin(p, ctx.user)) throw new HttpError(404, 'Pin not found');
  return db.comments.filter((c) => c.pin === p.id).map((c) => ({ ...c, user: publicUser(byId(db.users, c.user)) })).filter((c) => c.user);
});
route('POST', '/api/pins/:id/comments', (ctx) => {
  const u = needAuth(ctx), p = byId(db.pins, ctx.params.id);
  if (!p || !canSeePin(p, u)) throw new HttpError(404, 'Pin not found');
  const text = str(ctx.body.text, 500, 'text');
  if (scanContent(text).flagged) throw bad('Comment blocked by content filter');
  const c = { id: store.nextId(), pin: p.id, user: u.id, text, created_at: now() };
  db.comments.push(c);
  if (p.owner_id !== u.id) notify(p.owner_id, 'comment', `${u.name} commented on "${p.title}"`, { pin: p.id });
  store.save();
  return { status: 201, body: { ...c, user: publicUser(u) } };
});
route('DELETE', '/api/comments/:id', (ctx) => {
  const u = needAuth(ctx), c = byId(db.comments, ctx.params.id);
  if (!c) throw new HttpError(404, 'Comment not found');
  const pin = byId(db.pins, c.pin);
  if (c.user !== u.id && !(pin && pin.owner_id === u.id) && u.role !== 'moderator') throw new HttpError(403, 'Not allowed');
  db.comments = db.comments.filter((x) => x.id !== c.id); store.save();
  return { deleted: true };
});

// ----- boards (FR-5, FR-12) -----
function addToBoard(board, pin, user) {
  if (db.boardPins.some((x) => x.board_id === board.id && x.pin_id === pin.id)) return false;
  const pos = db.boardPins.filter((x) => x.board_id === board.id).length;
  db.boardPins.push({ board_id: board.id, pin_id: pin.id, position: pos, added_by: user.id });
  if (pin.owner_id !== user.id) notify(pin.owner_id, 'save', `${user.name} saved "${pin.title}" to a board`, { pin: pin.id });
  return true;
}
route('POST', '/api/boards', (ctx) => {
  const u = needAuth(ctx), b = ctx.body;
  const vis = ['public', 'private', 'shared'].includes(b.visibility) ? b.visibility : 'public';
  let unlock_at = null, is_time_capsule = false;
  if (b.unlock_at) {
    const d = new Date(b.unlock_at);
    if (isNaN(d) || d <= new Date()) throw bad('unlock_at must be a future date');
    unlock_at = d.toISOString(); is_time_capsule = true;
  }
  const board = {
    id: store.nextId(), owner_id: u.id, title: str(b.title, 80, 'title'), visibility: vis, is_time_capsule, unlock_at,
    note: optStr(b.note, 1000), collaborators: [], created_at: now(), notified_unlock: false,
  };
  db.boards.push(board); store.save();
  return { status: 201, body: boardView(board, u, true) };
});
route('GET', '/api/boards/:id', (ctx) => {
  const b = byId(db.boards, ctx.params.id);
  if (!b || !canSeeBoard(b, ctx.user)) throw new HttpError(404, 'Board not found');
  return boardView(b, ctx.user, true);
});
route('GET', '/api/me/boards', (ctx) => {
  const u = needAuth(ctx);
  return db.boards.filter((b) => b.owner_id === u.id || b.collaborators.includes(u.id)).map((b) => boardView(b, u));
});
route('PATCH', '/api/boards/:id', (ctx) => {
  const u = needAuth(ctx), b = byId(db.boards, ctx.params.id);
  if (!b || b.owner_id !== u.id) throw new HttpError(404, 'Board not found');
  if (ctx.body.title !== undefined) b.title = str(ctx.body.title, 80, 'title');
  if (['public', 'private', 'shared'].includes(ctx.body.visibility)) b.visibility = ctx.body.visibility;
  if (ctx.body.note !== undefined && boardUnlocked(b)) b.note = optStr(ctx.body.note, 1000);
  store.save();
  return boardView(b, u, true);
});
route('DELETE', '/api/boards/:id', (ctx) => {
  const u = needAuth(ctx), b = byId(db.boards, ctx.params.id);
  if (!b || b.owner_id !== u.id) throw new HttpError(404, 'Board not found');
  db.boards = db.boards.filter((x) => x.id !== b.id);
  db.boardPins = db.boardPins.filter((x) => x.board_id !== b.id); store.save();
  return { deleted: true };
});
route('POST', '/api/boards/:id/collaborators', (ctx) => { // shared boards + invite notification (FR-10)
  const u = needAuth(ctx), b = byId(db.boards, ctx.params.id);
  if (!b || b.owner_id !== u.id) throw new HttpError(404, 'Board not found');
  const t = userByName(ctx.body.username || '');
  if (!t || t.id === u.id) throw bad('User not found');
  if (!b.collaborators.includes(t.id)) { b.collaborators.push(t.id); b.visibility = b.visibility === 'private' ? 'shared' : b.visibility; notify(t.id, 'invite', `${u.name} invited you to "${b.title}"`, { board: b.id }); }
  store.save();
  return boardView(b, u);
});
route('POST', '/api/boards/:id/pins', (ctx) => {
  const u = needAuth(ctx), b = byId(db.boards, ctx.params.id), p = byId(db.pins, ctx.body.pin_id);
  if (!b || !(b.owner_id === u.id || b.collaborators.includes(u.id))) throw new HttpError(404, 'Board not found');
  if (!p || !canSeePin(p, u)) throw new HttpError(404, 'Pin not found');
  if (!boardUnlocked(b) && b.owner_id !== u.id) throw new HttpError(403, 'Board is sealed');
  const added = addToBoard(b, p, u); store.save();
  return { status: added ? 201 : 200, body: { added, pin_count: db.boardPins.filter((x) => x.board_id === b.id).length } };
});
route('DELETE', '/api/boards/:id/pins/:pinId', (ctx) => {
  const u = needAuth(ctx), b = byId(db.boards, ctx.params.id);
  if (!b || b.owner_id !== u.id) throw new HttpError(404, 'Board not found');
  db.boardPins = db.boardPins.filter((x) => !(x.board_id === b.id && x.pin_id === Number(ctx.params.pinId)));
  db.boardPins.filter((x) => x.board_id === b.id).sort((a, c) => a.position - c.position).forEach((x, i) => (x.position = i));
  store.save();
  return { removed: true };
});
route('PUT', '/api/boards/:id/order', (ctx) => { // reorder pins
  const u = needAuth(ctx), b = byId(db.boards, ctx.params.id);
  if (!b || b.owner_id !== u.id) throw new HttpError(404, 'Board not found');
  const order = Array.isArray(ctx.body.pin_ids) ? ctx.body.pin_ids.map(Number) : [];
  order.forEach((pid, i) => { const l = db.boardPins.find((x) => x.board_id === b.id && x.pin_id === pid); if (l) l.position = i; });
  store.save();
  return boardView(b, u, true);
});

// ----- feed with Mood Mode + Calm Scroll (FR-7, FR-11, FR-15) -----
route('GET', '/api/feed', (ctx) => {
  const mood = MOODS.includes(ctx.query.mood) ? ctx.query.mood : null;
  const limit = Math.min(50, Math.max(1, Number(ctx.query.limit) || PAGE));
  const offset = Math.max(0, parseInt(Buffer.from(ctx.query.cursor || '', 'base64url').toString() || '0', 10) || 0);
  const u = ctx.user;
  const following = new Set(u ? db.follows.filter((f) => f.user === u.id && f.type === 'user').map((f) => f.target) : []);
  const nowMs = Date.now();
  const pool = db.pins.filter((p) => p.status === 'active' && canSeePin(p, u)).map((p) => {
    const likes = db.likes.filter((l) => l.pin === p.id).length;
    const ageDays = (nowMs - new Date(p.created_at)) / 864e5;
    const score = Math.log1p(likes) * 2 + Math.max(0, 5 - ageDays) + (following.has(p.owner_id) ? 3 : 0);
    return { p, score, match: mood ? p.mood_tags.includes(mood) : false };
  }).sort((a, b) => b.score - a.score || b.p.id - a.p.id);
  let ordered;
  if (mood) { // FR-11: at least 70% of the feed matches the chosen mood: pattern of 7 matching : 3 others
    const m = pool.filter((x) => x.match), o = pool.filter((x) => !x.match);
    ordered = [];
    while (m.length || o.length) {
      for (let i = 0; i < 7 && m.length; i++) ordered.push(m.shift());
      for (let i = 0; i < 3 && o.length; i++) ordered.push(o.shift());
      if (!m.length) { ordered.push(...o.splice(0)); }
    }
  } else ordered = pool;
  const page = ordered.slice(offset, offset + limit);
  const next = offset + limit < ordered.length ? Buffer.from(String(offset + limit)).toString('base64url') : null;
  return { mood, pins: page.map((x) => pinView(x.p, u)), next_cursor: next, break_reminder: !!(u && u.calm_scroll), daily_goal_min: u ? u.daily_goal_min : null };
});

// ----- search (FR-8, FR-14) -----
route('GET', '/api/search', (ctx) => {
  const q = String(ctx.query.q || '').toLowerCase().trim();
  const type = ctx.query.type || 'pins';
  const mood = MOODS.includes(ctx.query.mood) ? ctx.query.mood : null;
  const color = /^#?[0-9a-f]{6}$/i.test(ctx.query.color || '') ? '#' + ctx.query.color.replace('#', '').toLowerCase() : null;
  const u = ctx.user;
  if (type === 'users') {
    return { users: db.users.filter((x) => x.status === 'active' && (x.username.includes(q) || x.name.toLowerCase().includes(q))).slice(0, 20).map((x) => publicUser(x, u)) };
  }
  if (type === 'boards') {
    return { boards: db.boards.filter((b) => b.title.toLowerCase().includes(q) && canSeeBoard(b, u)).slice(0, 20).map((b) => boardView(b, u)) };
  }
  const dist = (a, b) => { const p = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)); const x = p(a), y = p(b); return Math.hypot(x[0] - y[0], x[1] - y[1], x[2] - y[2]); };
  const pins = db.pins.filter((p) => p.status === 'active' && canSeePin(p, u))
    .filter((p) => !q || (p.title + ' ' + p.description + ' ' + p.tags.join(' ')).toLowerCase().includes(q))
    .filter((p) => !mood || p.mood_tags.includes(mood))
    .filter((p) => !color || p.palette.some((c) => dist(c, color) < 90))
    .filter((p) => !ctx.query.media || p.type === ctx.query.media)
    .sort((a, b) => b.id - a.id).slice(0, 60);
  return { pins: pins.map((p) => pinView(p, u)) };
});
route('GET', '/api/search/suggest', (ctx) => {
  const q = String(ctx.query.q || '').toLowerCase().trim();
  if (!q) return [];
  const set = new Set();
  db.pins.filter((p) => p.status === 'active').forEach((p) => { p.tags.forEach((t) => t.startsWith(q) && set.add(t)); if (p.title.toLowerCase().startsWith(q)) set.add(p.title); });
  return [...set].slice(0, 8);
});

// ----- notifications (FR-10) -----
route('GET', '/api/notifications', (ctx) => {
  const u = needAuth(ctx);
  const list = db.notifications.filter((n) => n.user === u.id).sort((a, b) => b.id - a.id).slice(0, 50);
  return { unread: list.filter((n) => !n.read).length, notifications: list };
});
route('POST', '/api/notifications/read', (ctx) => {
  const u = needAuth(ctx);
  db.notifications.filter((n) => n.user === u.id).forEach((n) => (n.read = true)); store.save();
  return { ok: true };
});

// ----- reports + moderation (FR-16, FR-17, FR-18) -----
route('POST', '/api/reports', (ctx) => {
  const u = needAuth(ctx), b = ctx.body;
  if (!['pin', 'user', 'comment', 'board'].includes(b.target_type)) throw bad('Invalid target_type');
  const r = { id: store.nextId(), reporter: u.id, target_type: b.target_type, target_id: Number(b.target_id), reason: str(b.reason, 300, 'reason'), kind: b.copyright ? 'copyright' : 'content', status: 'open', created_at: now() };
  if (r.kind === 'copyright') r.due_at = new Date(Date.now() + 48 * 36e5).toISOString(); // FR-18: 48h SLA
  db.reports.push(r); store.save();
  return { status: 201, body: r };
});
route('GET', '/api/mod/reports', (ctx) => {
  needRole(ctx, 'moderator');
  const status = ctx.query.status || 'open';
  return db.reports.filter((r) => r.status === status).sort((a, b) => (a.due_at || 'z').localeCompare(b.due_at || 'z') || b.id - a.id).map((r) => {
    const pin = r.target_type === 'pin' ? byId(db.pins, r.target_id) : null;
    return { ...r, pin: pin ? pinView(pin, ctx.user) : null };
  });
});
route('POST', '/api/mod/reports/:id/resolve', (ctx) => {
  const m = needRole(ctx, 'moderator'), r = byId(db.reports, ctx.params.id);
  if (!r) throw new HttpError(404, 'Report not found');
  const action = ctx.body.action;
  if (!['dismiss', 'remove', 'approve', 'warn', 'suspend'].includes(action)) throw bad('action must be dismiss, remove, approve, warn or suspend');
  const pin = r.target_type === 'pin' ? byId(db.pins, r.target_id) : null;
  const ownerId = pin ? pin.owner_id : r.target_type === 'user' ? r.target_id : null;
  if (action === 'remove' && pin) { pin.status = 'removed'; notify(pin.owner_id, 'moderation', `Your pin "${pin.title}" was removed by moderators`); }
  if (action === 'approve' && pin && pin.status === 'held') pin.status = 'active';
  if (action === 'warn' && ownerId) notify(ownerId, 'moderation', 'You received a warning from moderators for violating community guidelines');
  if (action === 'suspend' && ownerId) { const t = byId(db.users, ownerId); if (t && t.role !== 'moderator') t.status = 'suspended'; }
  r.status = 'resolved'; r.resolution = action; r.resolved_by = m.id; r.resolved_at = now();
  store.save();
  return r;
});

// ----- creator dashboard (FR-19) -----
route('GET', '/api/creator/stats', (ctx) => {
  const u = needRole(ctx, 'creator', 'moderator');
  const mine = db.pins.filter((p) => p.owner_id === u.id);
  const ids = new Set(mine.map((p) => p.id));
  const followers = db.follows.filter((f) => f.type === 'user' && f.target === u.id);
  const days = [...Array(7)].map((_, i) => { const d = new Date(Date.now() - (6 - i) * 864e5).toISOString().slice(0, 10); return { date: d, followers: followers.filter((f) => f.created_at.slice(0, 10) === d).length }; });
  return {
    pins: mine.length,
    impressions: mine.reduce((s, p) => s + (p.impressions || 0), 0),
    saves: db.boardPins.filter((b) => ids.has(b.pin_id)).length,
    likes: db.likes.filter((l) => ids.has(l.pin)).length,
    followers: followers.length,
    follower_growth_7d: days,
    top_pins: mine.map((p) => pinView(p, u)).sort((a, b) => b.saves + b.likes - (a.saves + a.likes)).slice(0, 5),
  };
});

// ---------- time capsule unlock job (FR-12) ----------
function runUnlockJob() {
  let changed = false;
  for (const b of db.boards) {
    if (b.is_time_capsule && !b.notified_unlock && boardUnlocked(b)) {
      b.notified_unlock = true; changed = true;
      [b.owner_id, ...b.collaborators].forEach((id) => notify(id, 'unlock', `Your time capsule "${b.title}" is now open!`, { board: b.id }));
    }
  }
  if (changed) store.save();
}
setInterval(runUnlockJob, 30000).unref();

// ---------- server ----------
function cors(res, req) {
  res.setHeader('Access-Control-Allow-Origin', FRONTEND_ORIGIN === '*' ? '*' : FRONTEND_ORIGIN);
  res.setHeader('Vary', 'Origin');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'no-referrer');
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > 1e6) { reject(new HttpError(413, 'Body too large')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => {
      if (!chunks.length) return resolve({});
      try { const j = JSON.parse(Buffer.concat(chunks).toString()); resolve(j && typeof j === 'object' ? j : {}); } catch { reject(bad('Invalid JSON')); }
    });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  cors(res, req);
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const send = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
  try {
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/' ) return send(200, { name: 'Moodly API', docs: '/api/health' });
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').toString().split(',')[0].trim();
    rateLimit(ip);
    const r = routes.find((x) => x.method === req.method && x.rx.test(url.pathname));
    if (!r) {
      if (routes.some((x) => x.rx.test(url.pathname))) throw new HttpError(405, 'Method not allowed');
      throw new HttpError(404, 'Not found');
    }
    if (r.opts.limit) rateLimit('auth:' + ip, r.opts.limit);
    const m = url.pathname.match(r.rx);
    const params = {}; r.keys.forEach((k, i) => (params[k] = decodeURIComponent(m[i + 1])));
    const auth = (req.headers.authorization || '').replace(/^Bearer /, '');
    const claims = verifyToken(auth);
    const user = claims ? byId(db.users, claims.sub) : null;
    if (user && user.status === 'suspended') throw new HttpError(403, 'This account is suspended');
    const body = ['POST', 'PUT', 'PATCH'].includes(req.method) ? await readBody(req) : {};
    runUnlockJob();
    const out = await r.handler({ params, query: Object.fromEntries(url.searchParams), body, user });
    if (out && out.status && out.body !== undefined) send(out.status, out.body); else send(200, out);
  } catch (e) {
    if (e instanceof HttpError) return send(e.status, { error: e.message });
    console.error(e); send(500, { error: 'Internal server error' });
  }
});

if (!db.users.length) seed(db, store, hashPassword);
if (require.main === module) server.listen(PORT, () => console.log(`Moodly API listening on :${PORT}`));
module.exports = { server };
