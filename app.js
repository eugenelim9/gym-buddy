(() => {
'use strict';
const P = window.PROGRAM, KEY = 'gymbuddy.v1';
const $app = document.getElementById('app');
/* i18n: S.lang ('zh' | 'en') lives in the snapshot. Until she (or the owner) flips it, the role stored at login decides:
   athlete = 中文, tester/admin = English; role unknown (older install, offline first run) follows the phone's language. Strings: i18n.js, exercise content: PROGRAM.zh. */
const defLang = () => { let r = ''; try { r = localStorage.getItem('gymbuddy.role') || ''; } catch (e) {} return r === 'athlete' ? 'zh' : (r === 'tester' || r === 'admin') ? 'en' : /^zh/i.test(navigator.language || '') ? 'zh' : 'en'; };
const LANG = () => { let l; try { l = S && S.lang; } catch (e) {} return l === 'zh' || l === 'en' ? l : defLang(); };
const t = (k, ...a) => { const v = window.I18N[LANG()][k], w = v === undefined ? window.I18N.en[k] : v; return typeof w === 'function' ? w(...a) : w; };
const U = u => t('u.' + u);

/* ---------- storage (local-first: every tap is saved instantly, works offline) ---------- */
const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* Snapshots (localStorage, cloud, restored files) are untrusted: rebuild them from known-good pieces and drop anything malformed. */
const isNum = x => typeof x === 'number' && isFinite(x), isDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
const isEx = id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(P.ex, id);
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
const FEELS = ['easy', 'good', 'tough'];
/* Form check (opt-in, experimental, off by default). Same lists as formrules.js (tests/run.py check 25 keeps them equal). */
const FORM_EX = ['boxsquat', 'bridge'];
const FORM_FLAGS = { boxsquat: ['shallow', 'fast_down', 'no_lockout'], bridge: ['hips_low', 'overarch', 'short_hold'] };
const FORM_MB = 21; // measured: wasm 14.9 MB + model 5.8 MB + loader/bundle 0.5 MB (form/mp-1.3.0/)
const FORM_FILES = ['formcheck.js', 'formrules.js', 'form/mp-1.3.0/vision_bundle.mjs', 'form/mp-1.3.0/wasm/vision_wasm_internal.js', 'form/mp-1.3.0/wasm/vision_wasm_internal.wasm', 'form/mp-1.3.0/pose_landmarker_lite.task'];
/* S.form = {on, log: [{id, d, ex, n, clean, depth, downS, holdS, flags}]}: numbers only, never video. Missing = off. */
function cleanFormRow(x) {
  if (!isObj(x) || !isNum(x.id) || !isDate(x.d) || !FORM_EX.includes(x.ex)) return null;
  const n = x.n, c = x.clean;
  if (!Number.isInteger(n) || n < 1 || n > 50 || !Number.isInteger(c) || c < 0 || c > n) return null;
  const opt = (v, hi) => v == null ? null : isNum(v) && v >= 0 && v <= hi ? v : undefined;
  const depth = opt(x.depth, 100), downS = opt(x.downS, 60), holdS = opt(x.holdS, 60);
  if (depth === undefined || downS === undefined || holdS === undefined) return null;
  const flags = {};
  if (isObj(x.flags)) for (const k of Object.keys(x.flags)) if (FORM_FLAGS[x.ex].includes(k) && Number.isInteger(x.flags[k]) && x.flags[k] >= 1 && x.flags[k] <= n) flags[k] = x.flags[k];
  return { id: x.id, d: x.d, ex: x.ex, n, clean: c, depth, downS, holdS, flags };
}
// first copy of an id wins (callers put the phone's rows first), oldest dropped past 300
function cleanForm(f) {
  if (!isObj(f)) return null;
  const seen = new Set(), log = (Array.isArray(f.log) ? f.log : []).map(cleanFormRow).filter(r => r && !seen.has(r.id) && seen.add(r.id));
  return { on: f.on === true, log: log.sort((a, b) => a.id - b.id).slice(-300) };
}
function cleanSession(x) {
  if (!isObj(x) || !isNum(x.id) || !isDate(x.date) || !(x.day === 1 || x.day === 2 || x.day === 3)) return null;
  const o = { id: x.id, date: x.date, day: x.day, done: x.done === true, pos: isNum(x.pos) && x.pos >= 0 ? Math.floor(x.pos) : 0, log: {}, swaps: {} };
  if (x.fin === true) o.fin = true;
  if (x.pain === 'none' || x.pain === 'mild' || x.pain === 'bad') o.pain = x.pain;
  if (isObj(x.log)) for (const id of Object.keys(x.log)) {
    const L = x.log[id]; if (!isEx(id) || !isObj(L) || !Array.isArray(L.sets)) continue;
    const sets = L.sets.filter(t => isObj(t) && isNum(t.w) && isNum(t.r) && t.w >= 0 && t.r >= 0 && typeof t.ok === 'boolean').map(t => ({ w: t.w, r: t.r, ok: t.ok }));
    o.log[id] = { sets }; if (L.skipped === true) o.log[id].skipped = true;
  }
  if (isObj(x.swaps)) for (const id of Object.keys(x.swaps)) if (isEx(id) && isEx(x.swaps[id])) o.swaps[id] = x.swaps[id];
  if (Array.isArray(x.later)) o.later = x.later.filter(isEx);
  return o;
}
function cleanSnap(r) {
  if (!isObj(r) || !Array.isArray(r.sessions)) return null;
  const o = { start: isDate(r.start) ? r.start : null, sessions: r.sessions.map(cleanSession).filter(Boolean), swims: (Array.isArray(r.swims) ? r.swims : []).filter(isDate), seen: r.seen === true };
  if (isNum(r.t)) o.t = r.t;
  if (r.lang === 'zh' || r.lang === 'en') o.lang = r.lang;
  const pl = cleanPlan(r.plan); if (pl) o.plan = pl;
  // optional swim details live beside S.swims (which stays a plain list of date strings, so old data and old clients keep working)
  if (isObj(r.swimInfo)) {
    const sw = {};
    for (const d of Object.keys(r.swimInfo)) {
      const x = r.swimInfo[d]; if (!isDate(d) || !o.swims.includes(d) || !isObj(x)) continue;
      const y = {};
      if (isNum(x.min) && x.min > 0) y.min = Math.min(600, Math.round(x.min));
      if (isNum(x.m) && x.m > 0) y.m = Math.min(10000, Math.round(x.m));
      if (FEELS.includes(x.feel)) y.feel = x.feel;
      if (typeof x.note === 'string' && x.note.trim()) y.note = x.note.trim().slice(0, 120);
      if (Object.keys(y).length) sw[d] = y;
    }
    if (Object.keys(sw).length) o.swimInfo = sw;
  }
  if (isObj(r.notes)) { o.notes = {}; for (const id of Object.keys(r.notes)) if (isEx(id) && typeof r.notes[id] === 'string') o.notes[id] = r.notes[id].slice(0, 200); }
  const fm = cleanForm(r.form); if (fm) o.form = fm;
  if (Array.isArray(r.body)) o.body = r.body.filter(b => isObj(b) && isDate(b.d) && isNum(b.kg) && (b.waist === undefined || isNum(b.waist))).map(b => b.waist === undefined ? { d: b.d, kg: b.kg } : { d: b.d, kg: b.kg, waist: b.waist });
  return o;
}
const DEF_PLAN = [1, 3, 5];
// plan = the 3 weekdays (0=Sun..6=Sat) she likes to train; anything else falls back to Mon/Wed/Fri
const cleanPlan = x => Array.isArray(x) && x.length === 3 && x.every(n => Number.isInteger(n) && n >= 0 && n <= 6) && new Set(x).size === 3 ? x.slice().sort((a, b) => a - b) : null;
const withPlan = r => { if (r && !r.plan) r.plan = DEF_PLAN.slice(); return r; };
const plan = () => cleanPlan(S.plan) || DEF_PLAN;
let S = load();
function load() {
  const raw = localStorage.getItem(KEY);
  try { const s = cleanSnap(JSON.parse(raw)); if (s) return withPlan(s); } catch (e) {}
  // Never silently overwrite data we could not read: park it under a side key first so it can be recovered.
  if (raw) try {
    const pre = KEY + '.unreadable-', ks = [];
    for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k && k.startsWith(pre)) ks.push(k); }
    ks.sort((a, b) => (+a.slice(pre.length) || 0) - (+b.slice(pre.length) || 0));
    if (!ks.some(k => localStorage.getItem(k) === raw)) {
      localStorage.setItem(pre + Date.now(), raw); ks.push(pre + Date.now());
      while (ks.length > 3) localStorage.removeItem(ks.shift());
    }
  } catch (e) {}
  return { start: null, sessions: [], swims: [], seen: false, plan: DEF_PLAN.slice() };
}
function save() { S.t = Date.now(); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast(t('saveFail')); } if (AUTH) { dirty = true; clearTimeout(pushT); pushT = setTimeout(push, 1500); } }

/* ---------- cloud: Supabase over plain fetch. Local-first; the phone is always the source of truth until synced ---------- */
const SB = 'https://rooxfcjctybotrochvrp.supabase.co', SBK = 'sb_publishable_xUYPv1Q8MiNlIAzZq1mVdg_83HlkQI_', AK = 'gymbuddy.auth';
let AUTH = (() => { try { return JSON.parse(localStorage.getItem(AK)); } catch (e) { return null; } })();
const setAuth = a => { AUTH = a; a ? localStorage.setItem(AK, JSON.stringify(a)) : localStorage.removeItem(AK); };
let pushT, dirty = false, refreshing = null;
async function sb(path, o = {}) {
  const h = { apikey: SBK, 'Content-Type': 'application/json' };
  if (o.token) h.Authorization = 'Bearer ' + o.token; if (o.prefer) h.Prefer = o.prefer;
  const r = await fetch(SB + path, { method: o.method || 'GET', headers: h, body: o.body ? JSON.stringify(o.body) : undefined });
  const t = await r.text(); let j = null; try { j = t ? JSON.parse(t) : null; } catch (e) {}
  if (!r.ok) { const e = new Error((j && (j.message || j.msg || j.error_description)) || String(r.status)); e.status = r.status; throw e; }
  return j;
}
async function tok() {
  if (!AUTH) throw new Error('signed out');
  if (AUTH.exp - 60 > Date.now() / 1000) return AUTH.access;
  if (!refreshing) refreshing = sb('/auth/v1/token?grant_type=refresh_token', { method: 'POST', body: { refresh_token: AUTH.refresh } })
    .then(d => { setAuth({ access: d.access_token, refresh: d.refresh_token, exp: d.expires_at }); return AUTH.access; })
    .catch(e => { if (e.status === 400 || e.status === 401 || e.status === 403) { setAuth(null); ui.view = 'login'; render(); } throw e; })
    .finally(() => { refreshing = null; });
  return refreshing;
}
async function push() {
  if (!AUTH || !dirty) return;
  try {
    const t = await tok(), snap = JSON.stringify(S);
    await sb('/rest/v1/snapshots?on_conflict=owner', { method: 'POST', token: t, prefer: 'resolution=merge-duplicates,return=minimal', body: { data: JSON.parse(snap), updated_at: new Date().toISOString() } });
    if (JSON.stringify(S) === snap) dirty = false;
  } catch (e) { /* offline or flaky: stays dirty, retried later */ }
}
async function pull() {
  if (!AUTH) return;
  try {
    const t = await tok(), rows = await sb('/rest/v1/snapshots?select=data', { token: t });
    let r = rows && rows[0] && rows[0].data;
    if (r && !(Array.isArray(r.sessions) && Array.isArray(r.swims))) r = null; // never trust a malformed snapshot
    r = cleanSnap(r); // and rebuild the rest from known-good pieces
    if (r && (r.t || 0) > (S.t || 0)) {
      // keep local-only fields an older client's snapshot doesn't carry
      if (S.notes) { const m = Object.assign({}, S.notes); for (const id of Object.keys(r.notes || {})) if (r.notes[id]) m[id] = r.notes[id]; if (Object.keys(m).length) r.notes = m; }
      if (S.body && S.body.length && !(r.body && r.body.length)) r.body = S.body;
      if (!r.plan && S.plan) r.plan = S.plan; // an older client's snapshot has no plan: keep hers
      if (!r.lang && S.lang) r.lang = S.lang;
      // form check: an older client's snapshot has no form, so keep the phone's; otherwise merge the history by id, 'on' from the newer one
      if (S.form) r.form = r.form ? cleanForm({ on: r.form.on, log: S.form.log.concat(r.form.log) }) : S.form;
      if (r.form && !r.form.on) formOff();
      if (S.swimInfo) { const m = Object.assign({}, S.swimInfo, r.swimInfo || {}); for (const d of Object.keys(m)) if (!r.swims.includes(d)) delete m[d]; if (Object.keys(m).length) r.swimInfo = m; }
      withPlan(r);
      S = r; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} render(); }
    else if (!r || (S.t || 0) > (r.t || 0)) { dirty = true; push(); }
  } catch (e) {}
}
async function doLogin(code) {
  code = (code || '').trim();
  if (!code) { ui.err = t('typeCode'); render(); return; }
  ui.busy = true; ui.err = ''; render();
  try {
    const d = await sb('/auth/v1/signup', { method: 'POST', body: {} });
    setAuth({ access: d.access_token, refresh: d.refresh_token, exp: d.expires_at });
    const res = await sb('/rest/v1/rpc/claim', { method: 'POST', token: AUTH.access, body: { invite: code } });
    if (res === 'locked') throw new Error('locked');
    if (!['athlete', 'tester', 'admin'].includes(res)) throw new Error('invalid invite');
    try { localStorage.setItem('gymbuddy.role', res); } catch (e) {}
    ui.busy = false; ui.view = 'home'; render(); toast(t('welcome'), 'ready'); pull();
  } catch (e) {
    setAuth(null); ui.busy = false;
    ui.err = /locked/.test(e.message) ? t('locked') : /invalid invite/.test(e.message) ? t('badCode') : navigator.onLine ? t('wrong') : t('needSignal');
    render();
  }
}
/* Her photo lives in Supabase Storage (public bucket), not in this repo. A copy is cached on the phone so it also shows offline. */
const PHOTO = SB + '/storage/v1/object/public/site/her.jpg';
async function cachePhoto() {
  if (localStorage.getItem('gymbuddy.photo')) return;
  try {
    const b = await (await fetch(PHOTO)).blob();
    const url = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(b); });
    localStorage.setItem('gymbuddy.photo', url); ui.photo = url;
  } catch (e) {}
}
async function loadReqs() { try { ui.reqs = await sb('/rest/v1/requests?select=id,body,status,created_at&order=created_at.desc&limit=6', { token: await tok() }); render(); } catch (e) {} }
async function sendReq() {
  const body = (ui.draft || '').trim();
  if (body.length < (/[\u3400-\u9fff]/.test(body) ? 2 : 3)) { toast(t('tellMore')); return; }
  ui.sending = true; render();
  try { await sb('/rest/v1/requests', { method: 'POST', token: await tok(), prefer: 'return=minimal', body: { body } }); ui.draft = ''; ui.sending = false; toast(t('sent'), 'ready'); loadReqs(); }
  catch (e) { ui.sending = false; render(); toast(navigator.onLine ? t('sendFail') : t('noSignal')); }
}

/* ---------- helpers ---------- */
const ymd = d => { const x = new Date(d); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
const parse = s => new Date(s + 'T00:00:00');
const monday = d => { const x = new Date(d); x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - ((x.getDay() + 6) % 7)); return x; };
const fmt = n => String(+(+n).toFixed(1));
const todayStr = () => ymd(new Date());
const weekNo = () => S.start ? Math.round((monday(new Date()) - monday(parse(S.start))) / 6048e5) + 1 : 1;
const done = () => S.sessions.filter(s => s.done).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : a.id - b.id);
const active = () => S.sessions.find(s => !s.done);
const swimLine = d => { const i = (S.swimInfo || {})[d]; if (!i) return ''; return [i.min ? i.min + ' ' + t('u.min') : '', i.m ? i.m + ' ' + t('u.m') : '', i.feel ? t('fw.' + i.feel) : '', i.note ? '“' + i.note + '”' : ''].filter(Boolean).map(esc).join(' · '); };
function openSwim(d, had) {
  const i = (S.swimInfo || {})[d] || {};
  ui.swimDay = d; ui.swimEdit = !!had; ui.sw = { min: i.min || '', m: i.m || '', feel: i.feel || '', note: i.note || '' }; ui.sheet = 'swim';
}
// the next workout in the rotation (Day 1 -> 2 -> 3 -> 1): first of 1..3 not done this week, else the day after her latest session
function nextDay() {
  const m0 = monday(new Date()), D = done(), mine = new Set(D.filter(x => parse(x.date) >= m0).map(x => x.day));
  const f = [1, 2, 3].find(d => !mine.has(d)); if (f) return f;
  return D.length ? (D[D.length - 1].day % 3) + 1 : 1;
}
/* exercise content: English from program.js, or the 简体中文 overlay in PROGRAM.zh (name, how, find, note, tempo, alts) */
const E = id => { const e = P.ex[id], z = LANG() === 'zh' && P.zh && P.zh.ex && P.zh.ex[id]; return e && z ? Object.assign({}, e, z, { ename: e.name }) : e; };
const cueTxt = c => (LANG() === 'zh' && P.zh && P.zh.cues && P.zh.cues[c]) || P.cues[c];
const dayName = d => (LANG() === 'zh' && P.zh && P.zh.days && P.zh.days[d]) || (P.days[d] ? P.days[d].name : '');
const setsFor = id => { const e = E(id), w = weekNo(); return w <= 2 ? e.sets12 : (w >= 7 && e.sets7) ? e.sets7 : e.sets3; };
const formOn = () => !!(S.form && S.form.on);
const holdProgress = () => { const d = done().slice(-2); return d.length === 2 && d.every(s => s.pain === 'bad'); };
const realId = (s, id) => (s.swaps && s.swaps[id]) || id;
// s.later = main exercises she chose to do later this session (moved to the end of the main block)
const items = s => {
  const d = P.days[s.day] || { main: [] }, later = s.later || [];
  const main = d.main.filter(id => !later.includes(id)).concat(later.filter(id => d.main.includes(id)));
  return [...P.warmup.map(id => [id, 'Warm-up']), ...main.map(id => [id, 'Main']), ...P.finisher.map(id => [id, 'Finisher'])]
    .map(([id, block]) => ({ id: realId(s, id), orig: id, block }));
};
const hasWeight = e => e.kind === 'machine' || e.kind === 'dumbbell';
const okSets = (s, id) => { const L = s.log && s.log[id]; return L && !L.skipped ? L.sets.filter(x => x.ok) : []; };
const stat = (s, id) => { const L = s.log && s.log[id]; return L && L.skipped ? 'skipped' : okSets(s, id).length ? 'done' : 'todo'; };
const sideOf = e => e.each ? (e.kind === 'timed' && !/plank/i.test(e.ename || e.name) ? t('arm') : t('side')) : '';
const rngOf = e => e.lo === e.hi ? e.lo : e.lo + '–' + e.hi;
const planTxt = id => { const e = E(id), n = setsFor(id); return e.kind === 'timed' ? (e.mins ? e.mins + ' ' + t('u.min') : `${n} × ${e.secs} ${t('u.s')}${sideOf(e)}`) : `${n} × ${rngOf(e)}${sideOf(e)}`; };
const KIND = { machine: 'kMachine', body: 'kBody', dumbbell: 'kDumbbell', timed: 'kTimed' };
const kindOf = (e, id) => id === 'bike' ? t('kBike') : KIND[e.kind] ? t(KIND[e.kind]) : '';
const video = e => e.video
  ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(e.video)}?rel=0&playsinline=1${LANG() === 'zh' ? '&hl=zh-CN' : ''}" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy" title="${esc(t('videoTitle', e.name))}"></iframe></div>`
  : `<div class="card small">${t('noVideo')} <a class="link" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(t('ytQuery', e.name))}">${t('ytSearch')}</a></div>`;
/* safe swaps for one slot: from program.js `alts` (old `fallback` still works); never one already in today's list, so logs never collide */
function altsFor(s, it) {
  const e = E(it.orig), a = e.alts || (e.fallback ? { [e.fallback]: '' } : {});
  const used = new Set(items(s).flatMap(x => [x.id, x.orig]));
  return Object.keys(a).filter(id => E(id) && !used.has(id)).map(id => ({ id, why: a[id] }));
}
let toastT; function toast(m, cls) { const t = document.getElementById('toast'); t.className = cls || ''; t.textContent = m; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2200); }
const buzz = p => { try { navigator.vibrate && navigator.vibrate(p); } catch (e) {} };

/* last finished result for an exercise */
function lastLog(id, beforeSession) {
  const list = done().filter(s => s !== beforeSession);
  for (let i = list.length - 1; i >= 0; i--) {
    const l = list[i].log && list[i].log[id];
    if (l && !l.skipped) { const ok = l.sets.filter(x => x.ok); if (ok.length) return ok; }
  }
  return null;
}
/* pre-fill: last time's numbers; step up when every set hit the top of the rep range */
function ensureSets(sess, id) {
  const e = E(id), n = setsFor(id);
  sess.log[id] = sess.log[id] || { sets: [] };
  const L = sess.log[id];
  if (L.sets.length >= n) return L;
  const last = lastLog(id, sess);
  for (let i = L.sets.length; i < n; i++) {
    let w = 0, r;
    if (e.kind === 'timed') r = e.secs || 0;
    else if (!last) { w = hasWeight(e) ? e.start : 0; r = e.lo; }
    else {
      const b = last[Math.min(i, last.length - 1)];
      const allHit = last.length >= Math.min(n, 2) && last.every(x => x.r >= e.hi);
      if (allHit && !holdProgress() && hasWeight(e)) { w = b.w + e.step; r = e.lo; }
      else { w = b.w; r = b.r; }
    }
    L.sets.push({ w, r, ok: false });
  }
  return L;
}

/* ---------- UI state ---------- */
let CRED = null;
const ui = { photo: localStorage.getItem('gymbuddy.photo') || PHOTO, code: '', err: '', busy: false, draft: '', sending: false, reqs: null, key: '', sk: '', pop: null, pt: null, view: 'home', sheet: null, video: false, chart: null, chartNew: false, restEnd: 0, restTotal: 60, how: null, day: null, altPrev: null, bkg: '', bwaist: '' };
let restTimer = null;

function render() {
  const sess = active();
  let h = '';
  if (!AUTH) ui.view = 'login';
  if (ui.view === 'login') h = vLogin();
  else if (ui.view === 'ex' && sess) h = vExercise(sess);
  else if (ui.view === 'finish' && sess) h = vFinish(sess);
  else if (ui.view === 'progress') h = vProgress();
  else h = vHome();
  // Animate only when the screen actually changes (new exercise, swap, video), never on +/- taps or ticks.
  // Sheets animate on their own, so opening/closing one never flashes or re-fits the screen underneath.
  const key = ui.view + '|' + (sess ? sess.id + ':' + (sess.pos || 0) + ':' + (ui.view === 'ex' ? cur().it.id : '') : '') + '|' + ui.video + '|' + LANG();
  const still = key === ui.key; ui.key = key;
  const sk = ui.sheet ? ui.sheet + ':' + (ui.sheet === 'how' ? ui.how : ui.sheet === 'day' ? ui.day : '') : '';
  const sheetNew = sk !== ui.sk; ui.sk = sk;
  const sb = document.querySelector('.sheet>div'), sTop = sb && !sheetNew ? sb.scrollTop : 0;
  const y = scrollY, pl0 = document.querySelector('.plist,.bests'), plTop = pl0 ? pl0.scrollTop : 0;
  $app.classList.toggle('still', still);
  document.documentElement.lang = LANG() === 'zh' ? 'zh-CN' : 'en'; document.title = t('title');
  document.body.dataset.view = ui.view;
  $app.innerHTML = h + (ui.sheet ? vSheet(sheetNew) : '') + vRest();
  { const zc = parseFloat($app.style.zoom) || 1, sh0 = document.querySelector('.sheet'); if (sh0 && zc < 1) sh0.style.zoom = 1 / zc; } // a +/- re-render keeps the page zoom; keep sheets full size too
  if (sTop) document.querySelector('.sheet>div').scrollTop = sTop;
  const pl1 = document.querySelector('.plist,.bests'); if (pl1 && still) { if (ui.plMax) pl1.style.maxHeight = ui.plMax + 'px'; pl1.scrollTop = plTop; }
  // Only re-fit when the screen itself changed. A +/- tap keeps the existing zoom and scroll, so nothing jumps.
  if (still) { if (scrollY !== y) scrollTo(0, y); } else fit();
  ui.pop = null; ui.chartNew = false;
  if (ui.view === 'finish') still ? (document.getElementById('cnt').textContent = (+document.getElementById('cnt').dataset.to).toLocaleString()) : countUp();
}

/* Fit each workout screen to the phone's height (shrinks gently, never below 78%) */
function fit() {
  // Every screen except Progress fits the phone with no page scroll: workout screens shrink gently (never below 78%),
  // and on Home the plan list keeps its own scroll box, so only that list scrolls, never the page.
  const scroller = ui.view === 'progress' || ui.video;
  $app.style.zoom = 1; $app.style.paddingBottom = ''; ui.plMax = 0;
  const pl = document.querySelector('.plist,.bests'); if (pl) pl.style.maxHeight = '';
  if (scroller) return;
  const bar = document.querySelector('.bar'), bh = bar ? bar.offsetHeight : 0, root = document.documentElement;
  $app.style.paddingBottom = bh + 8 + 'px';
  const squeeze = (minH, z) => { for (let i = 0; i < 6 && pl; i++) { const over = root.scrollHeight - innerHeight; if (over <= 0) break; ui.plMax = Math.max(minH, pl.offsetHeight - over / z - 1); pl.style.maxHeight = ui.plMax + 'px'; } };
  // measure with the plan list at a comfortable minimum (about 3 rows), shrink the page only as far as needed, then give the list whatever room is left
  const LMIN = 150;
  if (pl) pl.style.maxHeight = Math.min(LMIN, pl.scrollHeight) + 'px';
  const need = $app.scrollHeight, have = innerHeight;
  let z = 1;
  if (need > have) { z = Math.max(0.78, (have - 10) / need); $app.style.zoom = z; $app.style.paddingBottom = (bh + 8) / z + 'px';
    // zoom rounds up to whole pixels: nudge down until the page really fits (never below the 78% floor)
    for (let i = 0; i < 4 && z > 0.78 && root.scrollHeight > innerHeight; i++) { z = Math.max(0.78, z - 0.005); $app.style.zoom = z; $app.style.paddingBottom = (bh + 8) / z + 'px'; } }
  if (pl) { pl.style.maxHeight = ''; ui.plMax = 0; squeeze(56, z); }
  const sh = document.querySelector('.sheet'); if (sh) sh.style.zoom = z < 1 ? 1 / z : ''; // sheets are overlays: undo the page zoom so touch targets stay full size
}
let fitW = innerWidth;
// The on-screen keyboard shrinks the viewport. Re-fitting then would zoom the whole screen while she types, so only refit on real size changes.
addEventListener('resize', () => { if (innerWidth === fitW && document.activeElement && document.activeElement.matches('input,textarea')) return; fitW = innerWidth; fit(); });
/* ---------- views ---------- */
const avatar = cls => ui.photo ? `<img class="av ${cls || ''}" src="${esc(ui.photo)}" alt="">` : `<div class="av ph ${cls || ''}">💗</div>`;
const floaties = document.createElement('div'); floaties.className = 'floaties';
floaties.innerHTML = ['💗', '💖', '✨', '💗', '💕', '✨', '💗'].map((x, i) => `<i style="left:${8 + i * 13}%;animation-delay:${i * 0.7}s;font-size:${16 + (i % 3) * 8}px">${x}</i>`).join('');
document.body.prepend(floaties);
function vLogin() {
  return `<div class="login fade">
  <div class="photo">${ui.photo ? `<img src="${esc(ui.photo)}" alt="">` : '<div class="ph">💗</div>'}</div>
  <h1>${t('hello')}</h1><div class="mute" style="text-align:center">${t('loginSub')}</div>
  <div class="card" style="margin-top:20px"><label class="small mute" for="code" style="font-weight:700">${t('codeLbl')}</label>
  <input id="code" class="codein" data-a="code" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(ui.code)}" placeholder="${t('codePh')}">
  ${ui.err ? `<div class="err">${ui.err}</div>` : ''}
  <div style="height:12px"></div><button class="btn" data-a="enter" ${ui.busy ? 'disabled' : ''}>${ui.busy ? t('opening') : t('letIn')}</button>
  <div class="small mute" style="margin-top:12px;text-align:center">${t('onlyOnce')}</div></div></div>`;
}
function weekStrip() {
  const m = monday(new Date()), tdy = todayStr();
  const gym = new Set(done().map(s => s.date)), sw = new Set(S.swims);
  let h = '<div class="strip">';
  for (let i = 0; i < 7; i++) {
    const d = new Date(m); d.setDate(m.getDate() + i); const k = ymd(d), wd = d.getDay();
    const isGym = gym.has(k), isSw = sw.has(k), planned = plan().includes(wd);
    // a gym day opens what she did that day; any other past day toggles a forgotten swim
    const tap = isGym ? `data-a="day" data-k="${esc(k)}" aria-label="${esc(t('seeDay', t('dayn')[wd]))}"` : k <= tdy ? `data-a="swimday" data-k="${esc(k)}" aria-label="${esc(isSw ? t('swimDetails', t('dayn')[wd]) : t('logSwim', t('dayn')[wd]))}"` : '';
    h += `<div class="dayc">${t('dl')[wd]}<div ${tap} class="dot ${isGym ? 'gym' : isSw ? 'swim' : planned ? 'plan' : ''} ${k === tdy ? 'today' : ''}" ${tap ? 'role="button"' : ''}>${isGym ? '✓' : isSw ? '🏊' : ''}</div></div>`;
  }
  return h + '</div>';
}
function vHome() {
  const sess = active(), wd = new Date().getDay();
  const planned = plan().includes(wd), nd = nextDay();
  const isSwim = P.swimDays.includes(wd) && !planned, swam = S.swims.includes(todayStr());
  const did = done().some(s => s.date === todayStr());
  const hr = new Date().getHours(), greet = hr < 12 ? t('gm') : hr < 18 ? t('ga') : t('ge');
  const wkDone = done().filter(x => parse(x.date) >= monday(new Date())).length, C = 2 * Math.PI * 30;
  let h = `<div class="fade"><div class="hero">${avatar()}<div style="flex:1"><div class="mute">${greet}</div><h1 style="margin-top:2px">${t('heroTitle', t('dayn')[wd], weekNo())}</h1><div class="mute small">${weekNo() <= 2 ? t('heroEasy') : t('heroSteady')}</div></div><div class="wring"><svg viewBox="0 0 70 70"><circle cx="35" cy="35" r="30" class="bg"/><circle cx="35" cy="35" r="30" class="fg" style="stroke-dasharray:${C.toFixed(1)};stroke-dashoffset:${(C * (1 - Math.min(1, wkDone / 3))).toFixed(1)}"/></svg><b>${wkDone}<small>/3</small></b></div></div>`;
  if (holdProgress()) h += `<div class="safety">${t('hold')}</div>`;
  if (sess) {
    const d = P.days[sess.day];
    h += `<div class="card"><span class="tag">${t('inProg')}</span><h2 style="margin-top:10px">${t('dayNo', Number(sess.day))} · ${esc(dayName(sess.day))}</h2><div class="mute small">${t('pickUp')}</div><div style="height:14px"></div><button class="btn" data-a="cont">${t('keepGoing')}</button><div class="foot" style="margin-top:12px"><button class="link small" data-a="discard">${t('discard')}</button></div></div>`;
  } else if (planned && !did) {
    const dayNum = nd, d = P.days[dayNum];
    h += `<div class="card"><span class="tag">${t('todayDay', dayNum)}</span><h2 style="margin-top:10px">${dayName(dayNum)}</h2><div class="mute small">${t('about50')}</div><div style="height:14px"></div><button class="btn" data-a="start" data-k="${esc(dayNum)}">${t('letsGo')}</button>${planList(dayNum)}</div>`;
  } else if (did) {
    h += `<div class="card"><span class="tag" style="background:var(--sage-l);color:var(--sage)">${t('doneTag')}</span><h2 style="margin-top:10px">${t('doneH')}</h2><div class="mute small">${t('restUp')}</div></div>`;
  } else {
    h += `<div class="card"><span class="tag">${t('restDay')}</span><h2 style="margin-top:10px">${isSwim ? t('swimDay') : t('restDay')}</h2><div class="mute small">${isSwim ? t('easySwim') : t('nothing')}</div><div style="height:12px"></div><button class="btn ghost sm" data-a="start" data-k="${esc(nd)}">${t('feelLike', Number(nd))}</button></div>`;
  }
  h += `<button class="btn ${swam ? 'sage' : isSwim ? '' : 'ghost'}" data-a="swim">${swam ? t('swamToday') : t('swimToday')}</button>`;
  h += `<div class="card"><div class="cardh"><b>${t('thisWeek')}</b><button class="link small" data-a="sheet" data-k="plan">${t('choose3')}</button></div>${weekStrip()}<div class="mute small stripnote" style="margin-top:10px">${t('stripNote')}</div></div>`;
  if (!sess) h += `<div class="foot"><button class="link" data-a="sheet" data-k="pick">${t('pickOther')}</button></div>`;
  h += `</div>` + footer() + nav('home');
  return h;
}
/* preview of today's main moves, so she can learn them before she gets to the gym */
function planList(day) {
  return `<div class="planbox"><div class="planh"><b>${t('todaysPlan')}</b><span class="small mute">${t('tapLearn')}</span></div><div class="plist">`
    + P.days[day].main.map(id => { const e = E(id); return `<button class="prow" data-a="how" data-k="${esc(id)}"><span class="pn">${esc(e.name)}<small>${kindOf(e, id)}</small></span><span class="ps">${planTxt(id)}</span><span class="pc" aria-hidden="true">›</span></button>`; }).join('')
    + `</div><div class="small mute plannote" style="margin-top:8px">${t('plusWarm')}</div></div>`;
}
/* line icons (inline SVG, currentColor) */
const svg = (d, s = 20) => `<svg width="${s}" height="${s}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${d}</svg>`;
const ICON = {
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 0 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 0 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 0 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 0 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>', 18),
  cam: svg('<path d="M15 10l4.6-2.3a1 1 0 0 1 1.4.9v6.8a1 1 0 0 1-1.4.9L15 14"/><rect x="3" y="6" width="12" height="12" rx="2"/>', 22),
  down: svg('<path d="M12 4v11"/><path d="M7 10l5 5 5-5"/><path d="M5 20h14"/>', 22)
};
function footer() {
  return `<div class="foot small mute"><button class="link" data-a="sheet" data-k="doctor">${t('doctorLink')}</button> · <button class="link" data-a="sheet" data-k="notes">${t('safetyLink')}</button> · <button class="link" data-a="sheet" data-k="backup">${t('backupLink')}</button><div style="margin-top:10px"><button class="link" data-a="sheet" data-k="request">${t('suggest')}</button> · <button class="link" data-a="lang" aria-label="${esc(t('langAria'))}">${t('langBtn')}</button> · <button class="link gear" data-a="sheet" data-k="settings" aria-label="${esc(t('setAria'))}">${ICON.gear}</button></div></div>`;
}
function nav(on) {
  return `<div class="bar"><div class="nav" style="width:100%"><button class="btn ghost sm ${on === 'home' ? 'on' : ''}" data-a="go" data-k="home">${t('navToday')}</button><button class="btn ghost sm ${on === 'progress' ? 'on' : ''}" data-a="go" data-k="progress">${t('navProg')}</button></div></div>`;
}

function vExercise(sess) {
  const list = items(sess), pos = Math.min(sess.pos || 0, list.length - 1), it = list[pos], e = E(it.id);
  const L = ensureSets(sess, it.id), skipped = L.skipped;
  const last = lastLog(it.id, sess), n = L.sets.length;
  const cues = (e.cue || '').split(' ').filter(Boolean).map(c => cueTxt(c)).join(' ');
  const rng = rngOf(e), side = sideOf(e);
  const swapped = it.orig !== it.id, main = it.block === 'Main';
  // two fixed lines per box (value, detail), never wrapping, so a kg/rep change can't re-flow the rows below
  let aimA, aimB, lastA = '', lastB = '';
  const repsTxt = last ? last.map(x => Number(x.r)).join(', ') : '';
  if (e.kind === 'timed') { aimA = e.mins ? e.mins + ' ' + t('u.min') : `${n} × ${e.secs} ${t('u.s')}`; aimB = e.mins ? t('easy') : (side.trim() || t('steady')); }
  else if (hasWeight(e)) { aimA = `${fmt(L.sets[0].w)} kg`; aimB = `${n} × ${rng}`; lastA = last ? `${fmt(last[0].w)} kg` : t('firstTime'); lastB = last ? repsTxt + ' ' + t('repsW') : t('goEasy'); }
  else { aimA = `${n} × ${rng}`; aimB = side.trim() || t('repsW'); lastA = last ? repsTxt : t('firstTime'); lastB = last ? t('repsW') : t('goEasy'); }
  let h = `<div class="fade"><div class="top"><button class="x" data-a="go" data-k="home" aria-label="${esc(t('backHome'))}">✕</button><div class="segs">${list.map((x, i) => `<div class="seg ${i === pos ? 'cur' : stat(sess, x.id) !== 'todo' ? 'done' : ''}"></div>`).join('')}</div><button class="ovb" data-a="sheet" data-k="overview" aria-label="${esc(t('seeAll'))}">☰ ${pos + 1}/${list.length}</button>${avatar('sm')}</div>`;
  h += `<div class="safety">${t('banner')}</div>`;
  const swapBtn = main ? `<button class="btn ghost sm vbtn" data-a="${swapped ? 'unswap' : 'sheet'}" data-k="swap" ${swapped ? `aria-label="${esc(t('undoSwap', E(it.orig).name.toLowerCase()))}"` : `aria-label="${esc(t('swapAria'))}"`}>${swapped ? t('undo') : t('swap')}</button>` : '';
  h += `<div class="exhead"><span class="tag">${swapped ? t('swappedTag') : t('blk.' + it.block)}</span><span class="exbtns">${swapBtn}<button class="btn ghost sm vbtn" data-a="sheet" data-k="find" aria-label="${esc(t('exampleAria'))}">${t('example')}</button>${it.id !== 'bike' ? `<button class="btn ghost sm vbtn" data-a="video">▶ ${ui.video ? t('hide') : t('watchHow')}</button>` : ''}</span></div><h1 class="exname">${esc(e.name)}</h1><div>${e.how}</div>`;
  if (cues) h += `<div class="cue">${cues}</div>`;
  if (e.note) h += `<div class="cue">${e.note}</div>`;
  const note = (S.notes || {})[it.id];
  const pills = (e.kind === 'machine' ? `<button class="pill" data-a="sheet" data-k="setup">🔧 ${note ? esc(note) : t('mySetup')}</button>` : '') + (e.tempo ? `<button class="pill tp" data-a="sheet" data-k="tempo">⏱ <b>${t('tempo')}</b> ${e.tempo}</button>` : '')
    + (formOn() && FORM_EX.includes(it.id) ? `<button class="pill fcp" data-a="formcheck" data-form>📹 ${t('fcPill')}</button>` : '');
  if (pills) h += `<div class="pills">${pills}</div>`;
  if (it.id !== 'bike' && ui.video) h += video(e);
  if (skipped) {
    h += `<div class="card"><b>${t('skippedB')}</b> <span class="mute">${t('skippedNote')}</span><div style="height:12px"></div><button class="btn ghost sm" data-a="unskip">${t('undoSkip')}</button></div>`;
  } else {
    h += `<div class="target"><div><b>${t('aim')}</b><span class="tv">${esc(aimA)}</span><span class="ts">${esc(aimB)}</span></div>${lastA ? `<div><b>${t('lastTime')}</b><span class="tv">${esc(lastA)}</span><span class="ts">${esc(lastB)}</span></div>` : ''}</div>`;
    if (!last && hasWeight(e)) h += `<div class="mute small">${t('firstTip')}</div>`;
    h += `<div class="sets">${L.sets.map((s, i) => setRow(e, s, i)).join('')}</div>`;
  }
  h += `</div>`;
  const last_ = pos === list.length - 1;
  h += `<div class="bar">${pos > 0 ? `<button class="btn ghost prev" data-a="prev" aria-label="${esc(t('prevAria'))}">‹</button>` : ''}${skipped ? '' : `<button class="btn ghost" data-a="skip">${t('skip')}</button>`}<button class="btn ${last_ ? 'sage' : ''}" data-a="next">${last_ ? t('finish') : t('next')}</button></div>`;
  return h;
}
function setRow(e, s, i) {
  const chk = `<button class="check ${ui.pop === i ? 'justpop' : ''}" data-a="check" data-i="${i}" aria-label="${esc(t('logSet', i + 1))}">${s.ok ? '♥' : '♡'}</button>`;
  if (e.kind === 'timed') {
    const txt = e.mins ? t('minEasy', e.mins) : `${e.secs} ${t('u.s')}${e.each ? (/plank/i.test(e.ename || e.name) ? t('side') : t('arm')) : ''}`;
    return `<div class="setrow timed ${s.ok ? 'ok' : ''}"><div class="sn">${i + 1}</div><div class="timedtxt">${txt}</div>${chk}</div>`;
  }
  const stp = (f, v, unit) => `<div class="step"><button data-a="step" data-i="${i}" data-f="${f}" data-d="-1" aria-label="${esc(t('lessAria', unit))}">−</button><label class="num"><input inputmode="decimal" data-a="type" data-i="${i}" data-f="${f}" value="${fmt(v)}" aria-label="${esc(t('setAria', i + 1, unit))}"><span class="unit">${unit}</span></label><button data-a="step" data-i="${i}" data-f="${f}" data-d="1" aria-label="${esc(t('moreAria', unit))}">+</button></div>`;
  if (hasWeight(e)) return `<div class="setrow ${s.ok ? 'ok' : ''}"><div class="sn">${i + 1}</div>${stp('w', s.w, U('kg'))}${stp('r', s.r, U('reps'))}${chk}</div>`;
  return `<div class="setrow one ${s.ok ? 'ok' : ''}"><div class="sn">${i + 1}</div>${stp('r', s.r, U('reps') + (e.each ? t('rep.side') : ''))}${chk}</div>`;
}

/* the exercises of a session in order (with swaps), plus anything else she logged sets for (e.g. a swap she later undid) */
function sessIds(sess) {
  const list = items(sess), ids = new Set(list.map(x => x.id));
  return list.concat(Object.keys(sess.log || {}).filter(id => !ids.has(id) && E(id) && okSets(sess, id).length).map(id => ({ id, orig: id, block: 'Extra' })));
}
/* an exercise is incomplete when it is not skipped and not every set is ticked (none or some) */
function incOf(s, it) {
  const L = s.log && s.log[it.id]; if (L && L.skipped) return null;
  const total = Math.max(setsFor(it.id), L ? L.sets.length : 0), ticked = L ? L.sets.filter(x => x.ok).length : 0;
  return ticked < total ? { ticked, total } : null;
}
function incomplete(s) { return items(s).map((it, i) => { const r = incOf(s, it); return r && { i, id: it.id, ticked: r.ticked, total: r.total }; }).filter(Boolean); }
function sessionStats(sess) {
  let sets = 0, vol = 0; const skipped = [], bests = [], open = [];
  const prev = done().filter(x => x !== sess);
  for (const it of sessIds(sess)) {
    const id = it.id, L = sess.log[id], e = E(id);
    if (L && L.skipped) { skipped.push(e.name); continue; }
    const ok = okSets(sess, id); sets += ok.length;
    if (!ok.length && it.block === 'Main') open.push(e.name);
    ok.forEach(x => vol += x.w * x.r);
    if (hasWeight(e) && ok.length) {
      const mx = Math.max(...ok.map(x => x.w));
      const pm = Math.max(0, ...prev.map(p => p.log && p.log[id] ? Math.max(0, ...p.log[id].sets.filter(x => x.ok).map(x => x.w)) : 0));
      if (prev.some(p => p.log && p.log[id]) && mx > pm) bests.push(`${e.name} ${fmt(mx)} kg`);
    }
  }
  return { sets, vol: Math.round(vol), skipped, bests, open };
}
function vFinish(sess) {
  const st = sessionStats(sess);
  return `<div class="fade fin" style="text-align:center"><div class="photo">${ui.photo ? `<img src="${esc(ui.photo)}" alt="">` : '<div class="ph">💗</div>'}<span class="badge">🎉</span></div>
  <h1>${t('didIt')}</h1><div class="mute">${t('setsLogged', st.sets, st.skipped.length)}</div>
  <div class="card"><div class="mute small">${t('totalLifted')}</div><div class="big"><span id="cnt" data-to="${st.vol}">0</span><span style="font-size:24px"> kg</span></div></div>
  ${st.bests.length ? `<div class="card" style="text-align:left"><b>${t('newBest')}</b><ul class="clean bests">${st.bests.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
  ${st.skipped.length ? `<div class="mute small">${t('skippedList')}${esc(st.skipped.join(t('sep')))}</div>` : ''}
  ${st.open.length ? `<div class="mute small" style="margin-top:6px">${t('notDone')}${esc(st.open.join(t('sep')))}${t('dot')} <button class="link" data-a="sheet" data-k="overview">${t('goBackOne')}</button></div>` : ''}
  <div class="card" style="text-align:left"><b>${t('painQ')}</b><div class="opts"><button class="opt ${sess.pain === 'none' ? 'on' : ''}" data-a="pain" data-k="none">${t('pNone')}</button><button class="opt ${sess.pain === 'mild' ? 'on' : ''}" data-a="pain" data-k="mild">${t('pMild')}</button><button class="opt bad ${sess.pain === 'bad' ? 'on' : ''}" data-a="pain" data-k="bad">${t('pBad')}</button></div><div class="mute small">${t('painOpt')}</div></div></div>
  <div class="bar"><button class="btn ghost" data-a="back">${t('backLast')}</button><button class="btn sage" data-a="save">${t('saveWorkout')}</button></div>`;
}
function countUp() {
  const el = document.getElementById('cnt'); if (!el) return;
  const to = +el.dataset.to, t0 = performance.now();
  (function f(t) { const p = Math.min(1, (t - t0) / 900); el.textContent = Math.round(to * (1 - Math.pow(1 - p, 3))).toLocaleString(); if (p < 1) requestAnimationFrame(f); })(t0);
}

/* ---------- progress ---------- */
function series(id) {
  const e = E(id);
  return done().map(s => {
    const L = s.log && s.log[id]; if (!L || L.skipped) return null;
    const ok = L.sets.filter(x => x.ok); if (!ok.length) return null;
    const v = hasWeight(e) ? Math.max(...ok.map(x => x.w)) : e.kind === 'timed' ? ok.length : Math.max(...ok.map(x => x.r));
    return { d: s.date, v };
  }).filter(Boolean);
}
function chartSvg(pts, unit, o) {
  o = Object.assign({ act: 'pt', sel: ui.pt, best: true }, o);
  
  const W = 340, H = 190, pl = 34, pr = 14, pt = 22, pb = 28;
  if (!pts.length) return `<div class="mute" style="padding:30px 0;text-align:center">${t('nothingYet')}</div>`;
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  if (lo === hi) { lo = Math.max(0, lo - 1); hi = hi + 1; }
  const fd = shortDate;
  const x = i => pl + (pts.length === 1 ? (W - pl - pr) / 2 : i * (W - pl - pr) / (pts.length - 1));
  const y = v => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts.length - 1).toFixed(1)} ${H - pb} L${x(0).toFixed(1)} ${H - pb} Z`;
  const grid = [lo, (lo + hi) / 2, hi].map(v => `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="#EDE5DC"/><text x="${pl - 6}" y="${y(v) + 4}" font-size="11" fill="#8A7F77" text-anchor="end">${fmt(v)}</text>`).join('');
  const bestV = Math.max(...pts.map(p => p.v));
  const dots = pts.map((p, i) => `<g data-a="${o.act}" data-k="${i}" style="cursor:pointer"><circle cx="${x(i)}" cy="${y(p.v)}" r="18" fill="transparent"/><circle class="pt" style="animation-delay:${i * 90}ms" cx="${x(i)}" cy="${y(p.v)}" r="${i === pts.length - 1 ? 6 : 4}" fill="${i === pts.length - 1 ? '#FF6B8B' : '#fff'}" stroke="#FF6B8B" stroke-width="3"/></g>`).join('')
    + (o.sel != null && pts[o.sel] ? (() => { const p = pts[o.sel], px = Math.min(W - 60, Math.max(60, x(o.sel))); return `<g><rect x="${px - 52}" y="${Math.max(2, y(p.v) - 44)}" width="104" height="30" rx="10" fill="#FF6B8B"/><text x="${px}" y="${Math.max(2, y(p.v) - 44) + 19}" font-size="12.5" font-weight="700" fill="#fff" text-anchor="middle">${fmt(p.v)} ${U(unit)} · ${esc(fd(p.d))}</text></g>`; })() : '')
    + (o.best && pts.length > 1 ? (() => { const i = pts.findIndex(p => p.v === bestV); return `<text x="${x(i)}" y="${y(bestV) - 12}" font-size="10.5" font-weight="800" fill="#4DBF9B" text-anchor="middle">${t('bestLbl')}</text>`; })() : '');
  const lab = `<text x="${x(0)}" y="${H - 8}" font-size="11" fill="#8A7F77" text-anchor="${pts.length > 1 ? 'start' : 'middle'}">${esc(fd(pts[0].d))}</text>` + (pts.length > 1 ? `<text x="${x(pts.length - 1)}" y="${H - 8}" font-size="11" fill="#8A7F77" text-anchor="end">${esc(fd(pts[pts.length - 1].d))}</text>` : '');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(t('chartAria'))}"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF6B8B" stop-opacity=".25"/><stop offset="1" stop-color="#FF6B8B" stop-opacity="0"/></linearGradient></defs>${grid}${pts.length > 1 ? `<path d="${area}" fill="url(#g)"/><path d="${line}" fill="none" stroke="#FF6B8B" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}${dots}${lab}</svg>`;
}
const shortDate = d => { const x = parse(d); return t('date', x.getDate(), x.getMonth()); };
/* every exercise she has logged, with first / now / best. Weights first, then body weight, then holds; biggest gain first */
function lifts() {
  return Object.keys(P.ex).filter(id => id !== 'bike').map(id => {
    const e = E(id), pts = series(id); if (!pts.length) return null;
    const kind = hasWeight(e) ? 0 : e.kind === 'timed' ? 2 : 1, unit = ['kg', 'reps', 'holds'][kind];
    const first = pts[0].v, now = pts[pts.length - 1].v;
    return { id, e, pts, kind, unit, first, now, best: Math.max(...pts.map(p => p.v)), gain: now - first };
  }).filter(Boolean).sort((a, b) => a.kind - b.kind || b.gain - a.gain || a.e.name.localeCompare(b.e.name, LANG() === 'zh' ? 'zh-CN' : 'en'));
}
const amt = (v, unit) => fmt(v) + ' ' + U(unit);
function spark(pts) {
  const W = 64, H = 26, vs = pts.map(p => p.v), lo = Math.min(...vs), hi = Math.max(...vs);
  const xy = (p, i) => [pts.length === 1 ? W / 2 : 3 + i * (W - 6) / (pts.length - 1), hi === lo ? H / 2 : 3 + (1 - (p.v - lo) / (hi - lo)) * (H - 6)];
  const last = xy(pts[pts.length - 1], pts.length - 1);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">${pts.length > 1 ? `<polyline points="${pts.map((p, i) => xy(p, i).map(n => n.toFixed(1)).join(',')).join(' ')}"/>` : ''}<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5"/></svg>`;
}
function swimLines(m0) {
  return S.swims.filter(d => parse(d) >= m0 && swimLine(d)).sort().map(d => `<div class="small swl">🏊 ${esc(t('dayn')[parse(d).getDay()])} · ${swimLine(d)}</div>`).join('');
}
function vProgress() {
  const D = done(), m0 = monday(new Date()), L = lifts();
  const wk = D.filter(x => parse(x.date) >= m0).length, sw = S.swims.filter(d => parse(d) >= m0).length;
  const hearts = '<span class="hearts">' + '♥'.repeat(Math.min(wk, 3)) + '<span>' + '♡'.repeat(Math.max(0, 3 - wk)) + '</span></span>';
  const week = `<div class="card"><b>${t('thisWeek')}</b><div class="wk"><div>${hearts}<span class="small mute">${t('nOf3', wk)}</span></div><div><span class="wkn">🏊 ${sw}</span><span class="small mute">${t('swimsLbl', sw)}</span></div></div>${weekStrip()}${swimLines(m0)}<div class="mute small" style="margin-top:10px">${t('stripNote')}</div></div>`;
  let h = `<div class="fade"><div class="hero">${avatar()}<div style="flex:1"><div class="mute">${t('getStronger')}</div><h1 style="margin-top:2px">${t('progTitle')}</h1></div></div>`;
  if (!D.length) return h + `<div class="card" style="text-align:center"><div style="font-size:44px">🌱</div><h2>${t('emptyH')}</h2><div class="mute">${t('emptyP')}</div></div>${week}${formCard()}${bodyCard()}</div>${footer()}${nav('progress')}`;
  const top = L.find(l => l.gain > 0);
  const headline = D.length === 1 ? t('first1')
    : t('doneN', D.length) + (top ? t('upSince', top.e.name, amt(top.gain, top.unit)) : t('everyOne'));
  h += `<div class="hl">${headline}</div>` + week;
  // your lifts
  const groups = [t('grp0'), t('grp1'), t('grp2')];
  h += `<div class="card"><b>${t('yourLifts')}</b><div class="mute small">${t('tapSee')}</div>`;
  L.forEach((l, i) => {
    if (!i || L[i - 1].kind !== l.kind) h += `<div class="grp">${groups[l.kind]}</div>`;
    const open = ui.chart === l.id;
    const badge = l.pts.length === 1 ? `<span class="gain new">${t('gnew')}</span>` : l.gain > 0 ? `<span class="gain up">+${amt(l.gain, l.unit)}</span>` : l.gain < 0 ? `<span class="gain">${amt(l.gain, l.unit)}</span>` : `<span class="gain">${t('gsame')}</span>`;
    h += `<button class="lift ${open ? 'open' : ''}" data-a="chart" data-k="${esc(l.id)}" aria-expanded="${open}"><span class="ln"><b>${esc(l.e.name)}</b><span class="small mute">${t('nowW')}${amt(l.now, l.unit)}</span></span>${spark(l.pts)}${badge}</button>`;
    if (open) h += `<div class="liftd ${ui.chartNew ? 'anew' : ''}"><div class="mute small">${t('expl', l.kind)}</div>${chartSvg(l.pts, l.unit)}<div class="flb">${t('firstL')}<b>${amt(l.first, l.unit)}</b> · ${t('nowL')}<b>${amt(l.now, l.unit)}</b> · ${t('bestL')}<b>${amt(l.best, l.unit)}</b></div></div>`;
  });
  h += `</div>`;
  // how your body felt
  const R = D.slice(-6), ans = R.filter(s => s.pain), nb = ans.filter(s => s.pain === 'bad').length, nm = ans.filter(s => s.pain === 'mild').length;
  const msg = !ans.length ? t('msgNone')
    : holdProgress() ? t('msgHold')
    : !nb && !nm ? t('msgClear', ans.length)
    : t('msgMostly', nm, nb, ans.length, `<button class="link" data-a="sheet" data-k="doctor">${t('doctorLC')}</button>`);
  // recent workouts: tap one to see exactly what she did
  h += `<div class="card"><b>${t('recent')}</b><div class="mute small">${t('tapDid')}</div>${D.slice(-6).reverse().map(s => `<button class="lift" data-a="day" data-k="${esc(s.date)}"><span class="ln"><b>${esc(shortDate(s.date))} · ${t('dayNo', Number(s.day))}</b><span class="small mute">${esc(dayName(s.day))} · ${t('nSets', Number(sessionStats(s).sets))}</span></span><i class="pdot p-${esc(s.pain || 'na')}" aria-hidden="true"></i><span class="pc" aria-hidden="true">›</span></button>`).join('')}</div>`;
  h += `<div class="card"><b>${t('felt')}</b><div class="pain">${R.map(s => `<div><i class="p-${esc(s.pain || 'na')}"></i><span>${esc(shortDate(s.date))}</span></div>`).join('')}</div><div class="legend small mute"><span><i class="p-none"></i>${t('pNone')}</span><span><i class="p-mild"></i>${t('pMild')}</span><span><i class="p-bad"></i>${t('pBad')}</span><span><i class="p-na"></i>${t('pNA')}</span></div><div style="margin-top:8px">${msg}</div></div>`;
  return h + formCard() + bodyCard() + `</div>${footer()}${nav('progress')}`;
}
/* Form check trend (only while the switch is on): share of reps with nothing flagged per check, from stored numbers only.
   Trend = the latest checks vs her first 3 (needs 4+). Depth / squeeze are plain numbers next to the target, never red or green. */
function formCard() {
  if (!formOn()) return '';
  const L = S.form.log || [], pct = x => Math.round(x.clean / x.n * 100), avg = a => a.reduce((n, x) => n + pct(x), 0) / a.length;
  const rows = FORM_EX.map(id => ({ id, r: L.filter(x => x.ex === id) })).filter(x => x.r.length && E(x.id));
  let h = `<div class="card fccard" data-form><div class="cardh"><b>${t('fcCardT')}</b><span class="xbadge">${t('fcBadge')}</span></div><div class="mute small">${t('fcCardP')}</div>`;
  if (!rows.length) h += `<div class="small" style="margin-top:8px">${t('fcNoChecks')}</div>`;
  rows.forEach(({ id, r }) => {
    const last = r[r.length - 1], pts = r.slice(-8).map(x => ({ d: x.d, v: pct(x) }));
    let trend = t('fcNeed', 4 - r.length);
    if (r.length >= 4) { const base = avg(r.slice(0, 3)), now = avg(r.slice(-Math.min(3, r.length - 3))); trend = now - base >= 10 ? t('fcBetter') : base - now >= 10 ? t('fcWorse') : t('fcSame'); }
    const extra = last.depth != null ? t('fcDepth', last.depth) : last.holdS != null ? t('fcHold', last.holdS) : '';
    h += `<div class="lift fcrow"><span class="ln"><b>${esc(E(id).name)}</b><span class="small mute">${t('fcLast', last.clean, last.n, esc(shortDate(last.d)))}${extra ? t('sep') + extra : ''}</span><span class="small">${trend}</span></span>${spark(pts)}</div>`;
  });
  return h + `<div class="small mute fcdisc">${t('fcBeta')} ${t('fcDisc')}</div></div>`;
}
/* optional body diary: dated kg (and waist cm) entries in S.body. No goals, no judgement, no red/green, no "best". One line at a time. */
function bodyCard() {
  const B = (S.body || []).filter(x => x && x.d && x.kg), last = B[B.length - 1];
  const hasW = B.some(x => x.waist), m = ui.bm === 'waist' && hasW ? 'waist' : 'kg';
  const pts = B.filter(x => m === 'kg' || x.waist).map(x => ({ d: x.d, v: m === 'kg' ? x.kg : x.waist })).slice(-24);
  let h = `<div class="card"><b>${t('bodyT')}</b> <span class="small mute">${t('optional')}</span><div class="mute small">${t('bodyP')}</div>
  <div class="bin"><label class="num"><input inputmode="decimal" data-a="bkg" value="${esc(ui.bkg)}" placeholder="–" aria-label="${esc(t('wInKg'))}"><span class="unit">kg</span></label><label class="num"><input inputmode="decimal" data-a="bwaist" value="${esc(ui.bwaist)}" placeholder="–" aria-label="${esc(t('wInCm'))}"><span class="unit">${t('waistUnit')}</span></label><button class="btn sm" data-a="bodysave">${t('save')}</button></div>`;
  if (last) {
    h += '<div class="bodychart">' + (hasW ? `<div class="chips bchips"><button class="chip ${m === 'kg' ? 'on' : ''}" data-a="bm" data-k="kg">${t('weightKg')}</button><button class="chip ${m === 'waist' ? 'on' : ''}" data-a="bm" data-k="waist">${t('waistCm')}</button></div>` : '')
      + chartSvg(pts, m === 'kg' ? 'kg' : 'cm', { act: 'bpt', sel: ui.bpt, best: false })
      + (pts.length < 2 ? `<div class="small mute" style="text-align:center">${t('addAnother')}</div>` : '') + '</div>';
    h += `<div class="small mute" style="margin-top:6px">${t('lastBody', fmt(last.kg), last.waist ? fmt(last.waist) : '', esc(shortDate(last.d)))}<button class="link" data-a="bodyundo">${t('remove')}</button></div>`;
  }
  return h + `</div>`;
}

/* "Example" photos: machines/<id>.jpg (data in machines/credits.json: file, w, h, shows). Attribution lives in README.md and machines/CREDITS.md. The photo is only requested when its sheet opens. */
function loadCred() { if (CRED || ui.credLoading) return; ui.credLoading = true; fetch('machines/credits.json').then(r => r.json()).then(j => { CRED = j; ui.credLoading = false; if (ui.sheet === 'find') render(); }).catch(() => { ui.credLoading = false; }); }
function vFind(id) {
  const e = E(id); loadCred(); const c = CRED && CRED[id];
  if (!e || !c) return `<h2>${t('exampleH')}</h2><div class="mute small">${CRED ? t('noPhoto') : t('loadingPhoto')}</div>`;
  const shows = (LANG() === 'zh' && c.shows_zh) || c.shows;
  return `<h2>${esc(t('exampleOf', e.name.toLowerCase()))}</h2><img class="mimg" src="machines/${esc(c.file)}" width="${+c.w}" height="${+c.h}" alt="${esc(shows)}" decoding="async"><div class="small" style="margin-top:8px">${esc(shows)}</div>${e.find ? `<div class="cue">${esc(e.find)}</div>` : ''}`;
}
/* ---------- sheets ---------- */
function vSheet(isNew) {
  let b = '';
  const k = ui.sheet;
  if (k === 'doctor') b = `<h2>${t('doctorH')}</h2><ul class="clean"><li>${t('doc1')}</li><li>${t('doc2')}</li><li>${t('doc3')}</li><li>${t('doc4')}</li></ul><div class="mute small">${t('notMed')}</div>`;
  else if (k === 'notes' || k === 'intro') b = `<h2>${k === 'intro' ? t('introH') : t('notesH')}</h2><ul class="clean"><li>${t('sn1')}</li><li>${t('sn2')}</li><li>${t('sn3')}</li><li>${t('sn4')}</li><li>${t('sn5')}</li></ul>`;
  else if (k === 'request') { if (!ui.reqs) loadReqs(); const ST = { new: t('st.new'), working: t('st.working'), done: t('st.done'), flagged: t('st.flagged') };
    b = `<h2>${t('reqH')}</h2><div class="mute small">${t('reqP')}</div><textarea class="reqin" data-a="draft" rows="4" maxlength="1000" placeholder="${esc(t('reqPh'))}">${esc(ui.draft || '')}</textarea><div style="height:10px"></div><button class="btn sm" data-a="sendreq" ${ui.sending ? 'disabled' : ''}>${ui.sending ? t('sending') : t('send')}</button>${ui.reqs && ui.reqs.length ? '<div style="margin-top:16px"><b class="small">' + t('yourReqs') + '</b>' + ui.reqs.map(r => `<div class="reqrow"><span>${esc(String(r.body).slice(0, 90))}</span><em>${esc(ST[r.status] || r.status)}</em></div>`).join('') + '</div>' : ''}`; }
  else if (k === 'pick') b = `<h2>${t('pickH')}</h2>` + Object.keys(P.days).map(d => `<button class="btn ghost" style="margin:8px 0;justify-content:flex-start;padding:0 20px" data-a="start" data-k="${esc(d)}">${esc(t('dayNo', d))} · ${esc(dayName(d))}</button>`).join('');
  else if (k === 'backup') b = `<h2>${t('backupH')}</h2><div class="mute small">${t('backupP')}</div><div style="height:12px"></div><button class="btn ghost sm" data-a="export">${t('dlBackup')}</button><div style="height:8px"></div><label class="btn ghost sm" style="cursor:pointer">${t('restoreBackup')}<input type="file" accept="application/json" data-a="import" hidden></label>`;
  else if (k === 'how' && E(ui.how)) { const e = E(ui.how), cues = (e.cue || '').split(' ').filter(Boolean).map(c => cueTxt(c)).join(' '), note = (S.notes || {})[ui.how];
    b = `<span class="tag">${kindOf(e, ui.how)}</span><h2 style="margin-top:10px">${esc(e.name)}</h2><div class="mute small">${planTxt(ui.how)}${e.tempo ? t('tempoLbl', e.tempo) : ''}</div><div style="margin-top:8px">${e.how}</div>${cues ? `<div class="cue">${cues}</div>` : ''}${e.note ? `<div class="cue">${e.note}</div>` : ''}${note ? `<div class="small" style="margin-top:8px">${t('mySetupC')}<b>${esc(note)}</b></div>` : ''}${video(e)}`; }
  else if (k === 'day') b = vDay(ui.day);
  else if (k === 'settings') b = vSettings();
  else if (k === 'swim') { const w = ui.sw || {}, st = (f, unit, v) => `<div class="step"><button data-a="swstep" data-f="${f}" data-d="-1" aria-label="${esc(t('lessAria', unit))}">−</button><label class="num"><input inputmode="numeric" data-a="swtype" data-f="${f}" value="${esc(v)}" placeholder="–" aria-label="${esc(t('optAria', unit))}"><span class="unit">${unit}</span></label><button data-a="swstep" data-f="${f}" data-d="1" aria-label="${esc(t('moreAria', unit))}">+</button></div>`;
    b = `<h2>${ui.swimEdit ? t('swimH1') : t('swimH2')}</h2><div class="mute small">${ui.swimEdit ? t('swimP1') : t('swimP2')}</div><div class="swg"><div><div class="small mute">${t('minutes')}</div>${st('min', t('u.min'), w.min)}</div><div><div class="small mute">${t('distance')}</div>${st('m', t('u.m'), w.m)}</div></div><div class="opts swf">${FEELS.map(f => `<button class="opt ${w.feel === f ? 'on' : ''}" data-a="swfeel" data-k="${f}" aria-pressed="${w.feel === f}">${t('fe.' + f)}</button>`).join('')}</div><input class="codein swn" data-a="swnote" maxlength="120" autocomplete="off" value="${esc(w.note)}" placeholder="${esc(t('notePh'))}" aria-label="${esc(t('noteAria'))}"><div style="height:12px"></div><button class="btn" data-a="swsave">${t('save')}</button><div style="height:8px"></div><button class="btn ghost sm" data-a="closesheet">${ui.swimEdit ? t('close') : t('justLog')}</button>${ui.swimEdit ? `<div style="text-align:center;margin-top:10px"><button class="link small" data-a="swremove">${t('rmSwim')}</button></div>` : ''}`; }
  else if (k === 'plan') { const sel = ui.planSel || plan();
    b = `<h2>${t('planH')}</h2><div class="mute small">${t('planP')}</div><div class="chd">${[1, 2, 3, 4, 5, 6, 0].map(w => `<button class="chd-b ${sel.includes(w) ? 'on' : ''}" data-a="pday" data-k="${w}" aria-pressed="${sel.includes(w)}" aria-label="${t('dayn')[w]}">${t('dl')[w]}</button>`).join('')}</div><div class="small mute" style="text-align:center">${t('chosen', sel.length)}</div><div style="height:12px"></div><button class="btn" data-a="saveplan" ${sel.length === 3 ? '' : 'disabled'}>${t('saveDays')}</button>`; }
  else if (k === 'finishcheck' && active()) { const inc = incomplete(active());
    b = `<h2>${t('almostH')}</h2><div class="mute small">${t('stillLeft')}</div><div class="fclist">${inc.map(r => `<button class="ovrow inc" data-a="jump" data-k="${r.i}"><span class="ln"><b>${esc(E(r.id).name)}</b><span class="small mute">${r.ticked ? t('ofSets', r.ticked, r.total) : t('notStarted')}</span></span><span class="pc" aria-hidden="true">›</span></button>`).join('')}</div><div style="height:12px"></div><button class="btn" data-a="gofirst">${t('goFinish')}</button><div style="height:8px"></div><button class="btn ghost sm" data-a="finishanyway">${t('finishAnyway')}</button>`; }
  else if (k === 'find' && active() && ui.view === 'ex') b = vFind(cur().it.id);
  else if (active() && ['swap', 'setup', 'tempo', 'overview'].includes(k)) {
    const { s, list, it } = cur(), pos = list.indexOf(it), e = E(it.id);
    if (k === 'tempo') b = `<h2>${t('tempoH')}</h2><div class="hl" style="margin:10px 0">${e.tempo}</div><div>${t('tempoP')}</div>`;
    else if (k === 'setup') b = `<h2>${t('setupH')}</h2><div class="mute small">${esc(t('setupP', e.name.toLowerCase()))}</div><input id="setupin" class="codein" maxlength="80" autocomplete="off" value="${esc((S.notes || {})[it.id] || '')}" placeholder="${esc(t('setupPh'))}"><div style="height:10px"></div><button class="btn sm" data-a="savesetup">${t('save')}</button>`;
    else if (k === 'swap') {
      const al = altsFor(s, it), lastMain = list.map(x => x.block).lastIndexOf('Main');
      b = `<h2>${t('swapH')}</h2><div class="mute small">${esc(t('swapP', e.name.toLowerCase()))}</div>`;
      b += al.length ? al.map(a => { const x = E(a.id), open = ui.altPrev === a.id; return `<div class="alt"><div class="altt"><b>${esc(x.name)}</b><span class="small mute">${kindOf(x, a.id)}</span></div>${a.why ? `<div class="small">${a.why}</div>` : ''}<div class="small mute">${planTxt(a.id)}</div>${open ? `<div class="small" style="margin-top:6px">${x.how}</div>${video(x)}` : ''}<div class="altb"><button class="btn ghost sm" data-a="altprev" data-k="${esc(a.id)}">${open ? t('hide') : t('watchHow2')}</button><button class="btn sm" data-a="useswap" data-k="${esc(a.id)}">${t('useThis')}</button></div></div>`; }).join('')
        : `<div class="card small">${t('noSwap')}</div>`;
      if (pos < lastMain) b += `<div class="alt"><div class="altt"><b>${t('orLater')}</b></div><div class="small">${t('orLaterP')}</div><div class="altb"><button class="btn ghost sm" data-a="later">${t('doLater')}</button></div></div>`;
    } else {
      const nd = list.filter(x => stat(s, x.id) !== 'todo').length, ic = { done: '✓', skipped: '↷', todo: '' };
      b = `<h2>${t('allH')}</h2><div class="mute small">${t('allP', Number(nd), list.length)}</div>`
        + list.map((x, i) => { const st = stat(s, x.id), c = i === pos && ui.view === 'ex', inc = incOf(s, x); return `${!i || list[i - 1].block !== x.block ? `<div class="grp">${t('blk.' + x.block)}</div>` : ''}<button class="ovrow ${st} ${c ? 'cur' : ''} ${inc ? 'inc' : ''}" data-a="jump" data-k="${i}"><i>${c ? '▶' : inc && inc.ticked ? '◐' : ic[st]}</i><span class="ln"><b>${esc(E(x.id).name)}</b>${x.id !== x.orig ? `<span class="small mute">${esc(t('insteadOf', E(x.orig).name.toLowerCase()))}</span>` : ''}</span><span class="small mute">${inc ? (inc.ticked ? t('ofSets', Number(inc.ticked), Number(inc.total)) : c ? t('now') : t('notStarted')) : st === 'skipped' ? t('skippedS') : st === 'done' ? t('slashSets', Number(okSets(s, x.id).length), Number(s.log[x.id].sets.length)) : c ? t('now') : ''}</span></button>`; }).join('');
    }
  }
  return `<div class="sheet ${isNew ? 'anew' : ''} ${k === 'settings' ? 'set' : ''}" data-a="closesheet"><div data-stop>${b}<div style="height:16px"></div>${k === 'finishcheck' || k === 'swim' ? '' : `<button class="btn ${k === 'setup' ? 'ghost' : ''}" data-a="closesheet">${k === 'intro' ? t('gotIt') : t('close')}</button>`}</div></div>`;
}
/* Settings: one switch for now. The ON-only part (download) is form UI, so it carries data-form and is absent when off. */
function vSettings() {
  const on = formOn(), st = ui.fcDl;
  let b = `<h2>${t('setH')}</h2><div class="srow"><span class="sico">${ICON.cam}</span><span class="stx"><span class="stt"><b id="fcLbl">${t('fcName')}</b><span class="xbadge">${t('fcBadge')}</span></span><span class="small mute" id="fcDesc">${t('fcExpl')}</span></span>`
    + `<button class="sw" role="switch" aria-checked="${on}" aria-labelledby="fcLbl" aria-describedby="fcDesc fcBeta" data-a="formtoggle"><span class="knob"></span></button></div>`
    + `<div class="small xnote" id="fcBeta">${t('fcBeta')}</div>`;
  if (on) {
    if (!st) formCached();
    b += `<div class="srow" data-form><span class="sico">${ICON.down}</span><span class="stx"><b>${t('fcOffline')}</b><span class="small mute">${st === 'ready' ? t('fcReady') : st === 'fail' ? t('fcDlFail') : t('fcOnNote', FORM_MB)}</span></span>`
      + (st === 'ready' ? '' : `<button class="btn ghost sm sdl" data-a="formdl" ${st === 'busy' ? 'disabled' : ''}>${st === 'busy' ? t('fcDling') : t('fcDl')}</button>`) + `</div>`
      + `<div class="small mute xnote" data-form>${t('fcDisc')}</div>`;
  }
  return b;
}
function formCached() {
  ui.fcDl = 'checking';
  if (!('caches' in window)) return;
  caches.has('gb-form-v1').then(h => h ? caches.open('gb-form-v1').then(c => Promise.all(FORM_FILES.map(f => c.match(f)))).then(m => m.every(Boolean)) : false)
    .then(ok => { if (ok && ui.fcDl === 'checking') { ui.fcDl = 'ready'; if (ui.sheet === 'settings') render(); } }).catch(() => {});
}
/* off = nothing left behind: overlay and injected scripts removed, downloaded model deleted. History (numbers) is kept. */
function formOff() {
  try { window.GBFormCheck && window.GBFormCheck.close(); } catch (e) {}
  document.querySelectorAll('script[data-form],.fcx').forEach(x => x.remove());
  ui.fcDl = null;
  try { 'caches' in window && caches.delete('gb-form-v1'); } catch (e) {}
}
/* what she did on one day: every exercise with kg × reps, skipped, pain answer and swim */
function setsTxt(e, ok) {
  if (e.kind === 'timed') return e.mins ? e.mins + ' ' + t('u.min') + ' ✓' : `${ok.length} × ${e.secs} ${t('u.s')}`;
  if (!hasWeight(e)) return ok.map(x => Number(x.r)).join(', ') + ' ' + t('repsW');
  const g = []; ok.forEach(x => { const l = g[g.length - 1]; l && l.w === x.w ? l.r.push(x.r) : g.push({ w: x.w, r: [x.r] }); });
  return g.map(x => `${fmt(x.w)} kg × ${x.r.map(Number).join(', ')}`).join(' · ');
}
function vDay(d) {
  const ss = done().filter(x => x.date === d), swam = S.swims.includes(d), PN = { none: t('pNone'), mild: t('pMild'), bad: t('pBad') };
  let b = `<h2>${esc(t('dayn')[parse(d).getDay()])} ${esc(shortDate(d))} 📖</h2>`;
  if (!ss.length) b += `<div class="mute">${t('noWorkoutDay')}</div>`;
  ss.forEach(s => {
    b += `<div class="mute small" style="margin-top:4px">${t('dayNo', Number(s.day))} · ${esc(dayName(s.day))}</div><div class="daysum">` + sessIds(s).map(it => {
      const e = E(it.id), L = s.log && s.log[it.id], ok = okSets(s, it.id);
      const res = L && L.skipped ? `<em>${t('skippedS')}</em>` : ok.length ? setsTxt(e, ok) : `<em>${t('notLogged')}</em>`;
      return `<div class="drow ${ok.length ? '' : 'off'}"><span>${esc(e.name)}${it.id !== it.orig ? ` <small>${t('swapParen')}</small>` : ''}</span><span>${res}</span></div>`;
    }).join('') + `</div><div class="small" style="margin-top:8px">${t('armBack')}<b>${esc(PN[s.pain] || t('naTxt'))}</b></div>`;
  });
  return b + (swam && swimLine(d) ? `<div class="small swl" style="margin-top:8px">🏊 ${swimLine(d)}</div>` : '') + `<div style="height:10px"></div><button class="btn ghost sm" data-a="swimday" data-k="${esc(d)}">${swam ? t('swamDay') : t('swamDay2')}</button>`;
}
function vRest() {
  if (ui.view !== 'ex' || ui.restEnd < Date.now()) return '';
  return `<div class="rest"><span>${t('restLbl')}</span><span class="t" id="rt">${Math.ceil((ui.restEnd - Date.now()) / 1000)}</span><button data-a="rest+">+15</button><button data-a="rest0" aria-label="${esc(t('skipRest'))}">✕</button></div>`;
}
/* The rest timer is an absolute end time, saved on the phone. Locking the screen, switching apps or even the
   browser killing the tab can't stretch it: on return it shows the real time left, or tells her she's ready. */
const RK = 'gymbuddy.rest';
const REST_MAX = 300e3; // a stored end more than 5 min ahead means the clock moved: clamp it
const clampRest = end => end - Date.now() > REST_MAX ? Date.now() + REST_MAX : end;
function setRest(end) { if (end) end = clampRest(end); ui.restEnd = end; try { end ? localStorage.setItem(RK, String(end)) : localStorage.removeItem(RK); } catch (e) {} if (!end) clearInterval(restTimer); }
function startRest(sec) { setRest(Date.now() + sec * 1000); clearInterval(restTimer); restTimer = setInterval(restTick, 250); }
function restTick() {
  if (!ui.restEnd) { clearInterval(restTimer); return; }
  if (ui.restEnd - Date.now() > REST_MAX) setRest(ui.restEnd);
  const left = Math.ceil((ui.restEnd - Date.now()) / 1000), el = document.getElementById('rt');
  if (left <= 0) {
    const late = Date.now() - ui.restEnd; setRest(0);
    if (late < 10 * 60e3) { buzz([200, 100, 200]); toast(t('readyToast'), 'ready'); }
    render();
  } else if (el) el.textContent = left;
}

/* ---------- delight ---------- */
function confetti() {
  const c = document.createElement('canvas'); c.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:30';
  c.width = innerWidth * 2; c.height = innerHeight * 2; document.body.appendChild(c);
  const g = c.getContext('2d'), cols = ['#FF6B8B', '#FFB68A', '#FF9EB5', '#F4B942', '#E84D72'];
  const ps = Array.from({ length: 110 }, () => ({ x: c.width / 2, y: c.height * .75, vx: (Math.random() - .5) * 26, vy: -Math.random() * 30 - 10, r: Math.random() * 10 + 6, a: Math.random() * 6, va: (Math.random() - .5) * .4, c: cols[Math.random() * 5 | 0] }));
  let n = 0; (function f() {
    g.clearRect(0, 0, c.width, c.height); ps.forEach(p => { p.vy += .9; p.x += p.vx; p.y += p.vy; p.a += p.va; g.save(); g.translate(p.x, p.y); g.rotate(p.a); g.fillStyle = p.c; g.globalAlpha = Math.max(0, 1 - n / 110); g.font = (p.r * 2.2) + 'px sans-serif'; g.textAlign = 'center'; g.fillText('♥', 0, 0); g.restore(); });
    if (++n < 110) requestAnimationFrame(f); else c.remove();
  })();
}
let lock = null;
async function takeLock() { try { if ('wakeLock' in navigator && !lock) { lock = await navigator.wakeLock.request('screen'); lock.addEventListener('release', () => lock = null); } } catch (e) {} }
function releaseLock() { try { lock && lock.release(); } catch (e) {} lock = null; }
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible' && active() && ui.view === 'ex') takeLock(); });
let tx = null, ty = 0;
$app.addEventListener('touchstart', e => { tx = e.touches[0].clientX; ty = e.touches[0].clientY; }, { passive: true });
$app.addEventListener('touchend', e => {
  if (tx == null || ui.view !== 'ex' || ui.sheet || e.target.closest('input,iframe')) { tx = null; return; }
  const dx = e.changedTouches[0].clientX - tx, dy = e.changedTouches[0].clientY - ty; tx = null;
  if (Math.abs(dx) < 70 || Math.abs(dy) > 60) return;
  const s = active(); if (!s) return;
  if (dx < 0) { A.next(); render(); } else if ((s.pos || 0) > 0) { A.prev(); render(); scrollTo(0, 0); }
}, { passive: true });

/* ---------- actions ---------- */
function cur() { const s = active(); const list = items(s); return { s, list, it: list[Math.min(s.pos || 0, list.length - 1)] }; }
const A = {
  lang() { S.lang = LANG() === 'zh' ? 'en' : 'zh'; save(); },
  go(k) { ui.view = k; ui.sheet = null; ui.video = false; },
  start(k) {
    if (!S.start) S.start = todayStr();
    S.sessions.push({ id: Date.now(), date: todayStr(), day: +k, done: false, pos: 0, log: {}, swaps: {} });
    save(); ui.view = 'ex'; ui.sheet = S.seen ? null : 'intro'; S.seen = true; save(); takeLock();
  },
  cont() { const s = active(); ui.view = s && s.fin ? 'finish' : 'ex'; takeLock(); },
  discard() { if (confirm(t('discardQ'))) { S.sessions = S.sessions.filter(s => s.done); setRest(0); save(); } },
  // the swim is logged the moment she taps; the sheet only adds optional details, so closing it never loses the swim
  swimday(k) { const had = S.swims.includes(k); if (!had) { S.swims.push(k); save(); } openSwim(k, had); buzz(15); },
  swim() { A.swimday(todayStr()); },
  swstep(_, el) {
    const f = el.dataset.f, d = +el.dataset.d, cap = f === 'min' ? 600 : 10000, st = f === 'min' ? 5 : 25;
    const v = (+ui.sw[f] || 0) + d * st; ui.sw[f] = v <= 0 ? '' : Math.min(cap, v); buzz(8);
  },
  swfeel(k) { ui.sw.feel = ui.sw.feel === k ? '' : (FEELS.includes(k) ? k : ''); },
  swsave() {
    const d = ui.swimDay, w = ui.sw || {}, y = {};
    if (!S.swims.includes(d)) S.swims.push(d);
    if (+w.min > 0) y.min = Math.min(600, Math.round(+w.min));
    if (+w.m > 0) y.m = Math.min(10000, Math.round(+w.m));
    if (FEELS.includes(w.feel)) y.feel = w.feel;
    const n = String(w.note || '').trim().slice(0, 120); if (n) y.note = n;
    S.swimInfo = S.swimInfo || {}; Object.keys(y).length ? S.swimInfo[d] = y : delete S.swimInfo[d];
    if (!Object.keys(S.swimInfo).length) delete S.swimInfo;
    ui.sheet = null; save(); toast(t('swimSaved'), 'ready');
  },
  swremove() {
    const d = ui.swimDay; S.swims = S.swims.filter(x => x !== d); if (S.swimInfo) { delete S.swimInfo[d]; if (!Object.keys(S.swimInfo).length) delete S.swimInfo; }
    ui.sheet = null; save(); toast(t('swimRemoved'));
  },
  sheet(k) { ui.sheet = k; if (k === 'plan') ui.planSel = plan().slice(); if (k === 'settings') ui.fcDl = null; },
  formtoggle() {
    S.form = S.form || { on: false, log: [] }; S.form.on = !S.form.on;
    if (!S.form.on) formOff(); save(); buzz(10); toast(S.form.on ? t('fcOnT') : t('fcOffT'));
  },
  formdl() {
    if (!formOn() || ui.fcDl === 'busy' || !('caches' in window)) return;
    ui.fcDl = 'busy';
    caches.open('gb-form-v1').then(c => c.addAll(FORM_FILES)).then(() => { ui.fcDl = formOn() ? 'ready' : null; if (!formOn()) caches.delete('gb-form-v1'); })
      .catch(() => { ui.fcDl = 'fail'; }).then(() => { if (ui.sheet === 'settings') render(); });
  },
  // loads formcheck.js only now (never while the switch is off); it hands back numbers per rep, nothing else
  formcheck() {
    if (!formOn() || !active()) return;
    const { it } = cur(), id = it.id; if (!FORM_EX.includes(id)) return;
    const br = { ex: id, t, exName: () => E(id).name,
      save: row => { if (!formOn()) return false; const r = cleanFormRow(Object.assign({}, row, { d: todayStr() })); if (!r) return false; S.form.log = cleanForm({ on: true, log: S.form.log.concat(r) }).log; save(); return true; } };
    if (window.GBFormCheck) { window.GBFormCheck.open(br); return; }
    const s = document.createElement('script'); s.src = 'formcheck.js'; s.dataset.form = '';
    s.onload = () => { if (formOn() && window.GBFormCheck) window.GBFormCheck.open(br); }; s.onerror = () => { s.remove(); toast(t('fcLoadFail')); };
    document.head.appendChild(s);
  },
  closesheet() { ui.sheet = null; ui.planSel = null; },
  pday(k) {
    const w = +k, sel = ui.planSel || (ui.planSel = plan().slice()), i = sel.indexOf(w);
    if (i >= 0) sel.splice(i, 1); else if (sel.length < 3) sel.push(w); else toast(t('planFull'));
  },
  saveplan() { const pl = cleanPlan(ui.planSel); if (!pl) return; S.plan = pl; ui.sheet = null; ui.planSel = null; save(); toast(t('planSaved'), 'ready'); },
  bm(k) { ui.bm = k === 'waist' ? 'waist' : 'kg'; ui.bpt = null; },
  bpt(k) { ui.bpt = ui.bpt === +k ? null : +k; buzz(6); },
  gofirst() { const s = active(), r = s && incomplete(s)[0]; if (r) A.jump(r.i); else ui.sheet = null; },
  finishanyway() { const s = active(); if (!s) return; ui.sheet = null; ui.view = 'finish'; s.fin = true; save(); scrollTo(0, 0); },
  enter() { doLogin(ui.code); },
  sendreq() { sendReq(); },
  video() { ui.video = !ui.video; },
  check(_, el) {
    const { s, it } = cur(), e = E(it.id), L = s.log[it.id], i = +el.dataset.i, x = L.sets[i];
    x.ok = !x.ok; if (x.ok) ui.pop = +el.dataset.i; save(); buzz(x.ok ? 18 : 0);
    if (x.ok && it.id !== 'bike' && L.sets.some(y => !y.ok)) startRest(e.kind === 'timed' ? 45 : 75);
    if (!x.ok) setRest(0);
  },
  step(_, el) {
    const { s, it } = cur(), e = E(it.id), L = s.log[it.id], i = +el.dataset.i, f = el.dataset.f, d = +el.dataset.d;
    const st = f === 'w' ? e.step : 1; L.sets[i][f] = Math.max(0, Math.round((L.sets[i][f] + d * st) * 100) / 100);
    if (f === 'w') for (let j = i + 1; j < L.sets.length; j++) if (!L.sets[j].ok) L.sets[j].w = L.sets[i].w;
    save(); buzz(8);
  },
  type(_, el) {
    const { s, it } = cur(), L = s.log[it.id], i = +el.dataset.i, f = el.dataset.f;
    const v = parseFloat(String(el.value).replace(',', '.')); if (isNaN(v) || v < 0) return;
    L.sets[i][f] = v; if (f === 'w') for (let j = i + 1; j < L.sets.length; j++) if (!L.sets[j].ok) L.sets[j].w = v; save();
  },
  prev() { const s = active(); if (s && (s.pos || 0) > 0) { s.pos--; ui.video = false; ui.sheet = null; setRest(0); save(); } },
  skip() { const { s, it } = cur(); s.log[it.id].skipped = true; save(); toast(t('skippedToast')); A.next(); },
  unskip() { const { s, it } = cur(); s.log[it.id].skipped = false; save(); },
  how(k) { ui.how = k; ui.sheet = 'how'; },
  day(k) { ui.day = k; ui.sheet = 'day'; },
  altprev(k) { ui.altPrev = ui.altPrev === k ? null : k; },
  // swaps are for this session only; each exercise keeps its own log, so undo/redo never mixes numbers
  useswap(k) { const { s, it } = cur(); if (!E(k)) return; s.swaps = s.swaps || {}; s.swaps[it.orig] = k; ui.sheet = null; ui.altPrev = null; ui.video = false; save(); toast(t('swappedToast')); scrollTo(0, 0); },
  unswap() { const { s, it } = cur(); if (s.swaps) delete s.swaps[it.orig]; ui.video = false; save(); toast(t('backTo', E(it.orig).name.toLowerCase())); },
  later() { const { s, it } = cur(); s.later = (s.later || []).filter(x => x !== it.orig).concat(it.orig); ui.sheet = null; ui.video = false; setRest(0); save(); toast(t('laterToast')); scrollTo(0, 0); },
  jump(k) { const s = active(); if (!s) return; s.pos = Math.max(0, Math.min(+k, items(s).length - 1)); s.fin = false; ui.view = 'ex'; ui.sheet = null; ui.video = false; save(); scrollTo(0, 0); },
  savesetup() {
    const { it } = cur(), v = (document.getElementById('setupin').value || '').trim().slice(0, 80);
    S.notes = S.notes || {}; v ? S.notes[it.id] = v : delete S.notes[it.id]; ui.sheet = null; save(); toast(v ? t('setupSaved') : t('setupCleared'));
  },
  bodysave() {
    const num = x => parseFloat(String(x || '').replace(',', '.')), kg = num(ui.bkg), w = num(ui.bwaist);
    if (!(kg >= 25 && kg <= 300)) { toast(t('weightFirst')); return; }
    const d = todayStr(), entry = { d, kg: Math.round(kg * 10) / 10 };
    if (w >= 30 && w <= 250) entry.waist = Math.round(w * 10) / 10;
    S.body = (S.body || []).filter(x => x && x.d !== d).concat(entry).sort((a, b) => a.d < b.d ? -1 : 1);
    ui.bkg = ui.bwaist = ''; save(); toast(t('noted'));
  },
  bodyundo() { const B = S.body || []; if (B.length && confirm(t('removeCheck', shortDate(B[B.length - 1].d)))) { B.pop(); save(); } },
  next() {
    const { s, list } = cur(); ui.video = false; setRest(0);
    if ((s.pos || 0) >= list.length - 1) { if (incomplete(s).length) { ui.sheet = 'finishcheck'; return; } ui.view = 'finish'; s.fin = true; } else s.pos = (s.pos || 0) + 1;
    save(); scrollTo(0, 0);
  },
  back() { const s = active(); if (s) s.fin = false; ui.view = 'ex'; save(); },
  pain(k) { active().pain = k; save(); },
  // Finishing only flips done=true on the session; nothing else in S is touched. A copy of S from just before is kept on the phone.
  save() {
    const s = active(); ui.view = 'home'; if (!s) return;
    try { localStorage.setItem(KEY + '.prev', JSON.stringify(S)); } catch (e) {}
    s.done = true; delete s.fin; setRest(0); save(); toast(t('savedWell'), 'ready'); buzz([30, 40, 30]); confetti(); releaseLock();
  },
  chart(k) { ui.chart = ui.chart === k ? null : k; ui.pt = null; ui.chartNew = !!ui.chart; },
  pt(k) { ui.pt = ui.pt === +k ? null : +k; buzz(6); },
  'rest+'() { if (ui.restEnd) setRest(ui.restEnd + 15000); },
  rest0() { setRest(0); },
  export() {
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([JSON.stringify(S)], { type: 'application/json' }));
    a.download = 'gym-buddy-backup-' + todayStr() + '.json'; a.click();
  },
  import(_, el) {
    const f = el.files[0]; if (!f) return; const r = new FileReader();
    r.onload = () => { try { const d = cleanSnap(JSON.parse(r.result)); if (!d) throw 0; if (!d.form && S.form) d.form = S.form; if (d.form && !d.form.on) formOff(); S = withPlan(d); save(); ui.sheet = null; render(); toast(t('restored')); } catch (e) { toast(t('badFile')); } };
    r.readAsText(f);
  }
};
$app.addEventListener('click', ev => {
  let t = ev.target.closest('[data-a]'); if (!t) return;
  const a = t.dataset.a;
  if (a === 'closesheet' && t.classList.contains('sheet') && ev.target.closest('[data-stop]')) return;
  if (a === 'type' || a === 'import' || a === 'code' || a === 'draft' || a === 'bkg' || a === 'bwaist' || a === 'swtype' || a === 'swnote') return;
  if (A[a]) { const sw = t.getAttribute('role') === 'switch'; A[a](t.dataset.k, t); render(); if (sw) { const n = document.querySelector('.sheet [role=switch]'); if (n) n.focus({ preventScroll: true }); } }
});
$app.addEventListener('change', ev => { const t = ev.target.closest('[data-a]'); if (!t) return; if (t.dataset.a === 'type') { A.type(null, t); render(); } else if (t.dataset.a === 'import') A.import(null, t); });
$app.addEventListener('input', ev => {
  const t = ev.target, a = t.dataset && t.dataset.a;
  if (a === 'code') ui.code = t.value; else if (a === 'draft') ui.draft = t.value;
  else if (a === 'bkg') ui.bkg = t.value; else if (a === 'bwaist') ui.bwaist = t.value;
  else if (a === 'swtype') { const v = parseFloat(String(t.value).replace(',', '.')); ui.sw[t.dataset.f] = isNaN(v) || v <= 0 ? '' : v; }
  else if (a === 'swnote') ui.sw.note = t.value.slice(0, 120);
  else if (a === 'type' && active()) A.type(null, t); // saved on every keystroke, so closing the app mid-typing loses nothing
});
$app.addEventListener('keydown', ev => {
  if (ev.key !== 'Enter') return;
  const t = ev.target, a = t.dataset && t.dataset.a;
  if (a === 'code') { ev.preventDefault(); doLogin(ui.code); }
  else if (t.id === 'setupin') { ev.preventDefault(); A.savesetup(); render(); }
  else if (a === 'bkg' || a === 'bwaist') { ev.preventDefault(); t.blur(); A.bodysave(); render(); }
});
$app.addEventListener('focusin', ev => { if (ev.target.matches('input[data-a="type"]')) ev.target.select(); });

const hm = location.hash.match(/[#&]i=([\w-]+)/);
if (hm) { history.replaceState(null, '', location.pathname + location.search); if (!AUTH) { ui.code = hm[1]; doLogin(hm[1]); } }
if (AUTH) pull();
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { restTick(); pull(); } else push(); });
addEventListener('online', () => { push(); pull(); });
setInterval(() => { if (dirty) push(); }, 30000);
// Reopening the app mid-workout (reload, tab killed, phone restarted) goes straight back to the same exercise and rest timer.
{ const s = active(); if (AUTH && s && s.date === todayStr()) ui.view = s.fin ? 'finish' : 'ex';
  const re = +localStorage.getItem(RK) || 0; if (re && s) { setRest(re); restTimer = setInterval(restTick, 250); } else if (re) setRest(0); }
render(); restTick(); cachePhoto(); loadCred();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
