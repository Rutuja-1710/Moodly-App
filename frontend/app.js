/* Moodly web app - vanilla JS single page app (no build step needed). */
const API = window.MOODLY_API;
const MOODS = ['Calm', 'Cozy', 'Energetic', 'Nostalgic', 'Focused', 'Adventurous'];
const TINT = { Calm: '#1f7385', Cozy: '#a8405a', Energetic: '#d0104f', Nostalgic: '#7d6c0c', Focused: '#3f4fc0', Adventurous: '#2a7a41', none: '#5b3fd0' };
const $ = (s) => document.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

const S = {
  token: localStorage.getItem('mo_token'),
  user: null,
  mood: localStorage.getItem('mo_mood') || '',
  theme: localStorage.getItem('mo_theme') || (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'),
  unread: 0, feed: { cursor: null, loading: false, done: false }, sessionStart: Date.now(), reminded: false,
};

async function api(path, { method = 'GET', body } = {}) {
  let res;
  try {
    res = await fetch(API + path, { method, headers: { 'Content-Type': 'application/json', ...(S.token ? { Authorization: 'Bearer ' + S.token } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch { throw new Error('Cannot reach the server. Check your connection and try again.'); }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && S.token) { logout(true); }
    throw new Error(data.error || 'Something went wrong');
  }
  return data;
}
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => t.classList.remove('show'), 2800); }

// ---------- theme + mood tint (Mood Mode re-skins the whole app) ----------
function applyTheme() {
  document.documentElement.dataset.theme = S.theme;
  const t = TINT[S.mood || 'none'];
  document.documentElement.style.setProperty('--tint', t);
  if (S.theme === 'dark') document.documentElement.style.removeProperty('--accent'); else document.documentElement.style.setProperty('--accent', t);
}
function renderMoods() {
  $('#moods').innerHTML = [''].concat(MOODS).map((m) =>
    `<button class="mood" role="radio" aria-checked="${S.mood === m}" data-m="${m}" style="--c:${TINT[m || 'none']}">${m || 'All moods'}</button>`).join('');
}
$('#moods').addEventListener('click', (e) => {
  const b = e.target.closest('.mood'); if (!b) return;
  S.mood = b.dataset.m; localStorage.setItem('mo_mood', S.mood);
  applyTheme(); renderMoods();
  if ((location.hash || '#/') === '#/' || location.hash === '') route(); else location.hash = '#/';
});

// ---------- auth ----------
function logout(silent) {
  S.token = null; S.user = null; localStorage.removeItem('mo_token'); renderNav();
  if (!silent) toast('Logged out');
  location.hash = '#/'; route();
}
async function loadMe() {
  if (!S.token) return;
  try { S.user = await api('/api/me'); const n = await api('/api/notifications'); S.unread = n.unread; } catch { S.user = null; }
}
function renderNav() {
  const u = S.user;
  $('#nav').innerHTML = u
    ? `<button class="btn primary" id="newPin">Create pin</button>
       <a class="btn" href="#/boards">Boards</a>
       <a class="btn" href="#/notifications">Notifications ${S.unread ? `<span class="dot">${S.unread}</span>` : ''}</a>
       ${u.role === 'creator' ? '<a class="btn" href="#/creator">Dashboard</a>' : ''}
       ${u.role === 'moderator' ? '<a class="btn" href="#/mod">Reports</a>' : ''}
       <a class="btn" href="#/u/${esc(u.username)}">${esc(u.name.split(' ')[0])}</a>
       <a class="btn" href="#/settings">Settings</a>`
    : `<button class="btn" id="login">Log in</button><button class="btn primary" id="signup">Sign up</button>`;
  $('#nav').insertAdjacentHTML('beforeend', `<button class="btn" id="themeBtn" aria-label="Switch light or dark theme">${S.theme === 'dark' ? 'Light' : 'Dark'}</button>`);
}
$('#nav').addEventListener('click', (e) => {
  const id = e.target.closest('button')?.id;
  if (id === 'login') authDialog('login'); if (id === 'signup') authDialog('signup'); if (id === 'newPin') pinDialog();
  if (id === 'themeBtn') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; localStorage.setItem('mo_theme', S.theme); applyTheme(); renderNav(); }
});

// ---------- dialogs ----------
const dlg = $('#dlg');
function openDlg(html) { dlg.innerHTML = `<div class="dlg">${html}<div class="row" style="justify-content:flex-end;margin-top:14px"><button class="btn" data-close>Close</button></div></div>`; if (!dlg.open) dlg.showModal(); }
dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.closest('[data-close]')) dlg.close(); });

function authDialog(mode) {
  const signup = mode === 'signup';
  openDlg(`<h1>${signup ? 'Create your account' : 'Welcome back'}</h1>
  <form class="f" id="authForm" style="max-width:420px">
    ${signup ? '<label>Name<input name="name" required maxlength="60" autocomplete="name"></label><label>Username<input name="username" required pattern="[A-Za-z0-9_]{3,30}" autocomplete="username"></label><label>Birth year<input name="birth_year" type="number" min="1900" max="2026" required></label>' : ''}
    <label>${signup ? 'Email' : 'Email or username'}<input name="email" required autocomplete="${signup ? 'email' : 'username'}"></label>
    <label>Password<input name="password" type="password" required minlength="${signup ? 8 : 1}" autocomplete="${signup ? 'new-password' : 'current-password'}"></label>
    <div class="err" id="authErr" role="alert"></div>
    <button class="btn primary" style="justify-content:center">${signup ? 'Sign up' : 'Log in'}</button>
    <button type="button" class="btn" id="swap">${signup ? 'I already have an account' : 'Create an account'}</button>
  </form>`);
  $('#swap').onclick = () => authDialog(signup ? 'login' : 'signup');
  $('#authForm').onsubmit = async (e) => {
    e.preventDefault();
    const body = Object.fromEntries(new FormData(e.target));
    try {
      const r = await api(signup ? '/api/auth/register' : '/api/auth/login', { method: 'POST', body });
      S.token = r.token; localStorage.setItem('mo_token', r.token); dlg.close();
      await loadMe(); renderNav(); route(); toast(signup ? 'Welcome to Moodly' : 'Logged in');
    } catch (err) { $('#authErr').textContent = err.message; }
  };
}
function needLogin() { if (!S.user) { authDialog('login'); return true; } return false; }

// ---------- pins ----------
function pinCard(p) {
  return `<a class="pin" href="#/pin/${p.id}" data-pin="${p.id}" aria-label="${esc(p.title)}">
    ${p.status === 'held' ? '<span class="held">Under review</span>' : ''}
    <img loading="lazy" src="${esc(safeUrl(p.media_url))}" alt="${esc(p.title)}">
    <div class="pal" aria-hidden="true">${(p.palette || []).map((c) => `<i style="background:${esc(c)}"></i>`).join('')}</div>
    <div class="meta"><div class="t">${esc(p.title)}</div><div class="by">${esc(p.owner?.name || '')}</div></div></a>`;
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-pin]'); if (!a) return;
  e.preventDefault(); openPin(a.dataset.pin);
});

async function openPin(id) {
  try {
    const p = await api('/api/pins/' + id);
    const cm = await api(`/api/pins/${id}/comments`);
    const mine = S.user && S.user.id === p.owner.id;
    openDlg(`<div class="split">
      <div><img class="big" src="${esc(safeUrl(p.media_url))}" alt="${esc(p.title)}">
        <div class="row" style="margin-top:10px">${p.palette.map((c) => `<span class="swatch" style="background:${esc(c)}" title="${esc(c)}"></span>`).join('')}</div></div>
      <div>
        <h1 style="font-size:1.8rem">${esc(p.title)}</h1>
        <p class="sub">by <a href="#/u/${esc(p.owner.username)}" data-close>${esc(p.owner.name)}</a></p>
        ${p.description ? `<p>${esc(p.description)}</p>` : ''}
        ${p.link ? `<p><a href="${esc(safeUrl(p.link))}" target="_blank" rel="noopener noreferrer">${esc(p.link)}</a></p>` : ''}
        <div class="chips">${p.mood_tags.map((m) => `<span class="chip" style="border-color:${TINT[m]}">${esc(m)}</span>`).join('')}${p.tags.map((t) => `<span class="chip">#${esc(t)}</span>`).join('')}</div>
        <div class="row" style="margin:14px 0">
          <button class="btn ${p.liked ? 'primary' : ''}" id="likeBtn">${p.liked ? 'Liked' : 'Like'} · ${p.likes}</button>
          <button class="btn" id="saveBtn">Save to board</button>
          <button class="btn" id="shareBtn">Share</button>
          ${mine ? '<button class="btn danger" id="delPin">Delete</button>' : '<button class="btn" id="repBtn">Report</button>'}
        </div>
        <h2>Comments (${cm.length})</h2>
        <div id="cms">${cm.map((c) => `<div class="cm"><b>${esc(c.user.name)}</b> ${esc(c.text)}</div>`).join('') || '<div class="empty" style="padding:8px 0">No comments yet. Start the conversation.</div>'}</div>
        <form class="row" id="cmForm" style="margin-top:10px"><input name="text" placeholder="Add a comment" maxlength="500" required style="flex:1"><button class="btn primary">Post</button></form>
      </div></div>
      ${p.related.length ? `<h2>More like this</h2><div class="grid">${p.related.map(pinCard).join('')}</div>` : ''}`);
    $('#likeBtn').onclick = async () => { if (needLogin()) return; await api(`/api/pins/${id}/like`, { method: p.liked ? 'DELETE' : 'POST' }); openPin(id); };
    $('#saveBtn').onclick = () => saveDialog(id);
    $('#shareBtn').onclick = async () => { const url = location.origin + location.pathname + '#/pin/' + id; try { await navigator.clipboard.writeText(url); toast('Link copied'); } catch { prompt('Copy this link', url); } };
    $('#cmForm').onsubmit = async (e) => { e.preventDefault(); if (needLogin()) return; try { await api(`/api/pins/${id}/comments`, { method: 'POST', body: { text: new FormData(e.target).get('text') } }); openPin(id); } catch (er) { toast(er.message); } };
    if ($('#delPin')) $('#delPin').onclick = async () => { if (!confirm('Delete this pin?')) return; await api('/api/pins/' + id, { method: 'DELETE' }); dlg.close(); toast('Pin deleted'); route(); };
    if ($('#repBtn')) $('#repBtn').onclick = async () => {
      if (needLogin()) return;
      const reason = prompt('What is wrong with this pin?'); if (!reason) return;
      const copyright = confirm('Is this a copyright issue? OK = yes (reviewed within 48 hours)');
      try { await api('/api/reports', { method: 'POST', body: { target_type: 'pin', target_id: id, reason, copyright } }); toast('Report sent'); } catch (er) { toast(er.message); }
    };
  } catch (e) { toast(e.message); }
}
async function saveDialog(pinId) {
  if (needLogin()) return;
  const boards = await api('/api/me/boards');
  openDlg(`<h1 style="font-size:1.6rem">Save to a board</h1>
    <div class="cards">${boards.filter((b) => !b.locked || b.owner.id === S.user.id).map((b) => `<button class="btn" data-b="${b.id}" style="justify-content:flex-start">${esc(b.title)} (${b.pin_count})</button>`).join('') || '<div class="empty">You have no boards yet.</div>'}</div>
    <p><button class="btn primary" id="newB">New board</button></p>`);
  dlg.querySelectorAll('[data-b]').forEach((b) => (b.onclick = async () => { await api(`/api/boards/${b.dataset.b}/pins`, { method: 'POST', body: { pin_id: pinId } }); dlg.close(); toast('Saved'); }));
  $('#newB').onclick = () => boardDialog(pinId);
}
function boardDialog(pinId) {
  openDlg(`<h1 style="font-size:1.6rem">New board</h1>
  <form class="f" id="bForm" style="max-width:440px">
    <label>Title<input name="title" required maxlength="80"></label>
    <label>Who can see it<select name="visibility"><option value="public">Everyone</option><option value="private">Only me</option><option value="shared">Me and invited people</option></select></label>
    <label>Seal until (optional, makes it a time capsule)<input name="unlock_at" type="datetime-local"></label>
    <label>Note to your future self (shown when it opens)<textarea name="note" rows="2" maxlength="1000"></textarea></label>
    <div class="err" id="bErr" role="alert"></div><button class="btn primary">Create board</button></form>`);
  $('#bForm').onsubmit = async (e) => {
    e.preventDefault(); const f = Object.fromEntries(new FormData(e.target));
    if (f.unlock_at) f.unlock_at = new Date(f.unlock_at).toISOString(); else delete f.unlock_at;
    try {
      const b = await api('/api/boards', { method: 'POST', body: f });
      if (pinId) await api(`/api/boards/${b.id}/pins`, { method: 'POST', body: { pin_id: pinId } });
      dlg.close(); toast('Board created'); if (!pinId) route();
    } catch (er) { $('#bErr').textContent = er.message; }
  };
}
async function extractPalette(url) { // client-side colour extraction preview (Canvas API), server falls back if CORS blocks it
  return new Promise((resolve) => {
    const img = new Image(); img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 40; const x = c.getContext('2d'); x.drawImage(img, 0, 0, 40, 40);
        const d = x.getImageData(0, 0, 40, 40).data, buckets = new Map();
        for (let i = 0; i < d.length; i += 4) { const k = [d[i], d[i + 1], d[i + 2]].map((v) => v >> 6).join(','); const b = buckets.get(k) || { n: 0, r: 0, g: 0, b: 0 }; b.n++; b.r += d[i]; b.g += d[i + 1]; b.b += d[i + 2]; buckets.set(k, b); }
        const top = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 5).map((b) => '#' + [b.r, b.g, b.b].map((v) => Math.round(v / b.n).toString(16).padStart(2, '0')).join(''));
        resolve(top.length === 5 ? top : null);
      } catch { resolve(null); }
    };
    img.onerror = () => resolve(null); img.src = url;
  });
}
async function pinDialog() {
  if (needLogin()) return;
  const boards = await api('/api/me/boards');
  openDlg(`<h1 style="font-size:1.6rem">Create pin</h1>
  <form class="f" id="pForm" style="max-width:520px">
    <label>Image link<input name="media_url" type="url" required placeholder="https://..."></label>
    <label>Title<input name="title" required maxlength="120"></label>
    <label>Description<textarea name="description" rows="2" maxlength="1000"></textarea></label>
    <label>Tags (comma separated)<input name="tags" placeholder="rain, chai, books"></label>
    <fieldset class="chips" style="border:0;padding:0;margin:0"><legend style="font-weight:600;font-size:.92rem;margin-bottom:4px">Moods (leave empty to tag automatically)</legend>
      ${MOODS.map((m) => `<label class="chip" style="display:inline-flex;gap:6px;font-weight:400"><input type="checkbox" name="mood" value="${m}"> ${m}</label>`).join('')}</fieldset>
    <label>Add to board<select name="board_id"><option value="">None</option>${boards.filter((b) => b.owner.id === S.user.id).map((b) => `<option value="${b.id}">${esc(b.title)}</option>`).join('')}</select></label>
    <div class="err" id="pErr" role="alert"></div><button class="btn primary">Publish pin</button></form>`);
  $('#pForm').onsubmit = async (e) => {
    e.preventDefault(); const fd = new FormData(e.target); const body = Object.fromEntries(fd);
    body.mood_tags = fd.getAll('mood'); delete body.mood; if (!body.board_id) delete body.board_id; else body.board_id = Number(body.board_id);
    const pal = await extractPalette(body.media_url); if (pal) body.palette = pal;
    try {
      const p = await api('/api/pins', { method: 'POST', body });
      dlg.close(); toast(p.held_for_review ? 'Pin is held for review' : 'Pin published'); route();
    } catch (er) { $('#pErr').textContent = er.message; }
  };
}

// ---------- views ----------
const main = $('#main');
function gridInto(el, pins, append) {
  const html = pins.map(pinCard).join('');
  if (append) el.insertAdjacentHTML('beforeend', html); else el.innerHTML = html;
}
async function viewFeed() {
  const m = S.mood;
  main.innerHTML = `<h1>${m ? `${esc(m)} picks` : 'Pin what you feel'}</h1>
    <p class="sub">${m ? `Your feed now leans ${esc(m.toLowerCase())}. Pick another mood any time.` : 'Choose a mood above and Moodly re-ranks your feed to match it.'}</p>
    <div class="grid" id="grid"></div><div class="more" id="more"></div>`;
  S.feed = { cursor: null, loading: false, done: false };
  await loadMore(false);
}
async function loadMore(append = true) {
  const f = S.feed; if (f.loading || f.done) return; f.loading = true;
  try {
    const r = await api(`/api/feed?${new URLSearchParams({ ...(S.mood ? { mood: S.mood } : {}), ...(f.cursor ? { cursor: f.cursor } : {}) })}`);
    if (!r.pins.length && !append) $('#grid').innerHTML = '<div class="empty">Nothing here yet. Create the first pin for this mood.</div>';
    else gridInto($('#grid'), r.pins, append);
    f.cursor = r.next_cursor; f.done = !r.next_cursor;
    const calm = S.user?.calm_scroll;
    $('#more').innerHTML = f.done ? (r.pins.length ? '<span class="sub">You have seen everything for now.</span>' : '') : calm ? '<button class="btn primary" id="moreBtn">Show 20 more</button>' : '';
    if ($('#moreBtn')) $('#moreBtn').onclick = () => loadMore(true);
    if (S.user?.calm_scroll && !S.reminded && (Date.now() - S.sessionStart) / 60000 >= S.user.daily_goal_min) { S.reminded = true; toast(`You have reached your ${S.user.daily_goal_min} minute goal. Time for a break?`); }
  } catch (e) { $('#more').innerHTML = `<div class="err">${esc(e.message)}</div>`; }
  f.loading = false;
}
window.addEventListener('scroll', () => { if (!S.user?.calm_scroll && innerHeight + scrollY > document.body.scrollHeight - 700 && $('#grid') && ['', '#/'].includes(location.hash)) loadMore(true); }, { passive: true });

async function viewSearch(qs) {
  const p = new URLSearchParams(qs); const q = p.get('q') || '', color = p.get('color');
  main.innerHTML = `<h1>${color ? 'Pins in this colour' : `Results for "${esc(q)}"`}</h1>
    <div class="row" style="margin-bottom:14px">${['pins', 'boards', 'users'].map((t) => `<a class="btn ${(p.get('type') || 'pins') === t ? 'primary' : ''}" href="#/search?${new URLSearchParams({ q, type: t })}">${t[0].toUpperCase() + t.slice(1)}</a>`).join('')}
    ${color ? `<span class="swatch" style="background:${esc(color)}"></span>` : ''}</div><div id="res"></div>`;
  const qq = new URLSearchParams({ q, type: p.get('type') || 'pins', ...(S.mood ? { mood: S.mood } : {}), ...(color ? { color } : {}) });
  const r = await api('/api/search?' + qq); const el = $('#res');
  if (r.pins) el.innerHTML = r.pins.length ? `<div class="grid">${r.pins.map(pinCard).join('')}</div>` : '<div class="empty">No pins found. Try another word, or clear the mood filter.</div>';
  if (r.boards) el.innerHTML = r.boards.length ? `<div class="cards">${r.boards.map(boardTile).join('')}</div>` : '<div class="empty">No boards found.</div>';
  if (r.users) el.innerHTML = r.users.length ? `<div class="cards">${r.users.map((u) => `<a class="card" href="#/u/${esc(u.username)}"><b>${esc(u.name)}</b><div class="by">@${esc(u.username)}</div></a>`).join('')}</div>` : '<div class="empty">No people found.</div>';
}
const boardTile = (b) => `<a class="card" href="#/board/${b.id}" style="text-decoration:none"><b>${esc(b.title)}</b><div class="by">${b.locked ? 'Sealed · ' : ''}${b.pin_count} pins · ${esc(b.visibility)}</div></a>`;

async function viewBoard(id) {
  const b = await api('/api/boards/' + id);
  const own = S.user && S.user.id === b.owner.id;
  if (b.locked) {
    main.innerHTML = `<h1>${esc(b.title)}</h1><div class="capsule"><div><div class="stat" id="cd"></div><p class="sub">${b.pin_count} pins are sealed inside. Opens ${new Date(b.unlock_at).toLocaleString()}.</p></div></div>`;
    const tick = () => { const ms = new Date(b.unlock_at) - Date.now(); if (ms <= 0) return viewBoard(id); const d = Math.floor(ms / 864e5), h = Math.floor(ms / 36e5) % 24, m = Math.floor(ms / 6e4) % 60, s = Math.floor(ms / 1e3) % 60; if ($('#cd')) $('#cd').textContent = `${d}d ${h}h ${m}m ${s}s`; if ($('#cd')) setTimeout(tick, 1000); };
    return tick();
  }
  main.innerHTML = `<h1>${esc(b.title)}</h1><p class="sub">by <a href="#/u/${esc(b.owner.username)}">${esc(b.owner.name)}</a> · ${b.pins.length} pins${b.note ? `<br><i>Note: ${esc(b.note)}</i>` : ''}</p>
    ${own ? '<div class="row" style="margin-bottom:14px"><button class="btn" id="inv">Invite someone</button><button class="btn danger" id="delB">Delete board</button></div>' : ''}
    ${b.pins.length ? `<div class="grid">${b.pins.map(pinCard).join('')}</div>` : '<div class="empty">This board is empty. Save pins to it from any pin.</div>'}`;
  if (own) {
    $('#inv').onclick = async () => { const u = prompt('Username to invite'); if (!u) return; try { await api(`/api/boards/${id}/collaborators`, { method: 'POST', body: { username: u } }); toast('Invite sent'); } catch (e) { toast(e.message); } };
    $('#delB').onclick = async () => { if (confirm('Delete this board?')) { await api('/api/boards/' + id, { method: 'DELETE' }); location.hash = '#/boards'; } };
  }
}
async function viewBoards() {
  if (needLogin()) return;
  const bs = await api('/api/me/boards');
  main.innerHTML = `<h1>Your boards</h1><div class="row" style="margin-bottom:14px"><button class="btn primary" id="nb">New board</button></div>
    <div class="cards">${bs.map(boardTile).join('') || '<div class="empty">No boards yet. Create one to start saving pins.</div>'}</div>`;
  $('#nb').onclick = () => boardDialog(null);
}
async function viewProfile(name) {
  const r = await api('/api/users/' + name); const u = r.user; const me = S.user && S.user.id === u.id;
  main.innerHTML = `<div class="profile-head"><div class="avatar">${u.avatar ? `<img src="${esc(safeUrl(u.avatar))}" alt="">` : esc(u.name[0])}</div>
    <div><h1 style="margin:0">${esc(u.name)}</h1><div class="by">@${esc(u.username)} · ${u.followers} followers${u.role !== 'user' ? ` · ${esc(u.role)}` : ''}</div><p style="margin:.3em 0">${esc(u.bio)}</p></div>
    <div class="row">${me ? '' : `<button class="btn ${u.following ? '' : 'primary'}" id="fol">${u.following ? 'Following' : 'Follow'}</button><button class="btn" id="blk">Block</button>`}</div></div>
    ${r.private_hidden ? '<div class="empty">This profile is private. Follow to see their pins.</div>' : `
    <h2>Boards</h2><div class="cards">${r.boards.map(boardTile).join('') || '<div class="empty">No boards yet.</div>'}</div>
    <h2>Pins</h2>${r.pins.length ? `<div class="grid">${r.pins.map(pinCard).join('')}</div>` : '<div class="empty">No pins yet.</div>'}`}`;
  if ($('#fol')) $('#fol').onclick = async () => { if (needLogin()) return; await api(`/api/users/${name}/follow`, { method: u.following ? 'DELETE' : 'POST' }); viewProfile(name); };
  if ($('#blk')) $('#blk').onclick = async () => { if (needLogin()) return; if (confirm('Block this user?')) { await api(`/api/users/${name}/block`, { method: 'POST' }); toast('Blocked'); viewProfile(name); } };
}
async function viewNotifs() {
  if (needLogin()) return;
  const r = await api('/api/notifications');
  main.innerHTML = `<h1>Notifications</h1>${r.notifications.map((n) => `<div class="cm ${n.read ? '' : 'unread'}">${esc(n.text)} <span class="by">${new Date(n.created_at).toLocaleString()}</span></div>`).join('') || '<div class="empty">Nothing yet. Follows, comments and saves will show up here.</div>'}`;
  await api('/api/notifications/read', { method: 'POST' }); S.unread = 0; renderNav();
}
async function viewSettings() {
  if (needLogin()) return;
  const u = S.user;
  main.innerHTML = `<h1>Settings</h1><form class="f" id="sf" style="max-width:520px">
    <label>Name<input name="name" value="${esc(u.name)}" required></label>
    <label>Bio<textarea name="bio" rows="2" maxlength="300">${esc(u.bio)}</textarea></label>
    <label>Avatar link<input name="avatar" type="url" value="${esc(u.avatar)}"></label>
    <label class="row"><input type="checkbox" name="is_private" ${u.is_private ? 'checked' : ''}> Private profile (only followers see my pins)</label>
    <label class="row"><input type="checkbox" name="calm_scroll" ${u.calm_scroll ? 'checked' : ''}> Calm Scroll: show 20 pins at a time with a break reminder</label>
    <label>Daily time goal (minutes)<input name="daily_goal_min" type="number" min="5" max="480" value="${u.daily_goal_min}"></label>
    <fieldset style="border:1px solid var(--line);border-radius:12px"><legend>Notify me about</legend>
      ${['follow', 'comment', 'save', 'invite', 'unlock'].map((k) => `<label class="row"><input type="checkbox" name="n_${k}" ${u.settings[k] ? 'checked' : ''}> ${k === 'unlock' ? 'Time capsule opening' : k[0].toUpperCase() + k.slice(1) + 's'}</label>`).join('')}</fieldset>
    ${u.role === 'user' ? '<label class="row"><input type="checkbox" name="creator"> Become a creator (unlocks the analytics dashboard)</label>' : ''}
    <div class="row"><button class="btn primary">Save changes</button><button type="button" class="btn" id="logout">Log out</button></div></form>
    <h2>Your data</h2><div class="row"><button class="btn" id="exp">Download my data</button><button class="btn danger" id="delAcc">Delete my account</button></div>`;
  $('#sf').onsubmit = async (e) => {
    e.preventDefault(); const fd = new FormData(e.target); const g = (k) => fd.get(k);
    const body = { name: g('name'), bio: g('bio'), avatar: g('avatar'), is_private: !!g('is_private'), calm_scroll: !!g('calm_scroll'), daily_goal_min: Number(g('daily_goal_min')),
      settings: Object.fromEntries(['follow', 'comment', 'save', 'invite', 'unlock'].map((k) => [k, !!g('n_' + k)])) };
    if (g('creator')) body.role = 'creator';
    try { S.user = await api('/api/me', { method: 'PATCH', body }); renderNav(); toast('Changes saved'); } catch (er) { toast(er.message); }
  };
  $('#logout').onclick = () => logout();
  $('#exp').onclick = async () => { const d = await api('/api/me/export'); const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(d, null, 2)], { type: 'application/json' })); a.download = 'moodly-data.json'; a.click(); };
  $('#delAcc').onclick = async () => { if (!confirm('Delete your account and all your pins, boards and comments? This cannot be undone.')) return; await api('/api/me', { method: 'DELETE' }); logout(true); toast('Account deleted'); };
}
async function viewCreator() {
  if (needLogin()) return;
  let s; try { s = await api('/api/creator/stats'); } catch { main.innerHTML = '<div class="empty">The dashboard is for creators. Turn on creator mode in Settings.</div>'; return; }
  const max = Math.max(1, ...s.follower_growth_7d.map((d) => d.followers));
  main.innerHTML = `<h1>Creator dashboard</h1><div class="cards">
    ${[['Impressions', s.impressions], ['Saves', s.saves], ['Likes', s.likes], ['Followers', s.followers], ['Pins', s.pins]].map(([k, v]) => `<div class="card"><div class="stat">${v}</div>${k}</div>`).join('')}</div>
    <h2>New followers, last 7 days</h2><div class="card"><div class="bars" role="img" aria-label="Follower growth, last 7 days">${s.follower_growth_7d.map((d) => `<i style="height:${(d.followers / max) * 100}%" title="${d.date}: ${d.followers}"></i>`).join('')}</div></div>
    <h2>Top pins</h2><div class="grid">${s.top_pins.map(pinCard).join('')}</div>`;
}
async function viewMod() {
  if (needLogin()) return;
  let rs; try { rs = await api('/api/mod/reports'); } catch { main.innerHTML = '<div class="empty">This page is for moderators.</div>'; return; }
  main.innerHTML = `<h1>Open reports</h1>${rs.map((r) => `<div class="card" style="margin-bottom:10px"><b>${esc(r.target_type)} #${r.target_id}</b> ${r.kind === 'copyright' ? `<span class="chip">Copyright · due ${new Date(r.due_at).toLocaleString()}</span>` : ''}
    <p>${esc(r.reason)}</p>${r.pin ? `<div style="max-width:200px">${pinCard(r.pin)}</div>` : ''}
    <div class="row">${['approve', 'remove', 'warn', 'suspend', 'dismiss'].map((a) => `<button class="btn" data-r="${r.id}" data-a="${a}">${a[0].toUpperCase() + a.slice(1)}</button>`).join('')}</div></div>`).join('') || '<div class="empty">No open reports.</div>'}`;
  main.querySelectorAll('[data-r]').forEach((b) => (b.onclick = async () => { await api(`/api/mod/reports/${b.dataset.r}/resolve`, { method: 'POST', body: { action: b.dataset.a } }); toast('Done'); viewMod(); }));
}

async function route() {
  const h = location.hash || '#/'; const [path, qs] = h.slice(1).split('?');
  window.scrollTo(0, 0);
  try {
    if (path === '/' || path === '') await viewFeed();
    else if (path === '/search') await viewSearch(qs || '');
    else if (path.startsWith('/pin/')) { await viewFeed(); openPin(path.split('/')[2]); }
    else if (path.startsWith('/board/')) await viewBoard(path.split('/')[2]);
    else if (path === '/boards') await viewBoards();
    else if (path.startsWith('/u/')) await viewProfile(path.split('/')[2]);
    else if (path === '/notifications') await viewNotifs();
    else if (path === '/settings') await viewSettings();
    else if (path === '/creator') await viewCreator();
    else if (path === '/mod') await viewMod();
    else main.innerHTML = '<h1>Page not found</h1><p class="sub"><a href="#/">Go back to the feed</a></p>';
  } catch (e) { main.innerHTML = `<h1>Something went wrong</h1><p class="sub">${esc(e.message)}</p><button class="btn" onclick="route()">Try again</button>`; }
}
window.addEventListener('hashchange', route);

$('#searchForm').onsubmit = (e) => { e.preventDefault(); const q = $('#q').value.trim(); if (q) location.hash = '#/search?' + new URLSearchParams({ q }); };
$('#color').onchange = (e) => { location.hash = '#/search?' + new URLSearchParams({ q: '', color: e.target.value }); };
let sugT; $('#q').addEventListener('input', () => { clearTimeout(sugT); sugT = setTimeout(async () => { const q = $('#q').value.trim(); if (q.length < 2) return; try { const s = await api('/api/search/suggest?q=' + encodeURIComponent(q)); $('#suggest').innerHTML = s.map((x) => `<option value="${esc(x)}">`).join(''); } catch {} }, 250); });

(async function init() { applyTheme(); renderMoods(); await loadMe(); renderNav(); route(); })();
