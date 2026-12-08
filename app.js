(() => {
'use strict';
const P = window.PROGRAM, KEY = 'gymbuddy.v1';
const $app = document.getElementById('app');
const DAYN = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'], DL = ['S','M','T','W','T','F','S'];

/* ---------- storage (local-first: every tap is saved instantly, works offline) ---------- */
const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
/* Snapshots (localStorage, cloud, restored files) are untrusted: rebuild them from known-good pieces and drop anything malformed. */
const isNum = x => typeof x === 'number' && isFinite(x), isDate = x => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x);
const isEx = id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(P.ex, id);
const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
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
  if (isObj(r.notes)) { o.notes = {}; for (const id of Object.keys(r.notes)) if (isEx(id) && typeof r.notes[id] === 'string') o.notes[id] = r.notes[id].slice(0, 200); }
  if (Array.isArray(r.body)) o.body = r.body.filter(b => isObj(b) && isDate(b.d) && isNum(b.kg) && (b.waist === undefined || isNum(b.waist))).map(b => b.waist === undefined ? { d: b.d, kg: b.kg } : { d: b.d, kg: b.kg, waist: b.waist });
  return o;
}
let S = load();
function load() {
  const raw = localStorage.getItem(KEY);
  try { const s = cleanSnap(JSON.parse(raw)); if (s) return s; } catch (e) {}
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
  return { start: null, sessions: [], swims: [], seen: false };
}
function save() { S.t = Date.now(); try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { toast('Could not save. Is storage full?'); } if (AUTH) { dirty = true; clearTimeout(pushT); pushT = setTimeout(push, 1500); } }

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
      S = r; try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) {} render(); }
    else if (!r || (S.t || 0) > (r.t || 0)) { dirty = true; push(); }
  } catch (e) {}
}
async function doLogin(code) {
  code = (code || '').trim();
  if (!code) { ui.err = 'Type your code first 💗'; render(); return; }
  ui.busy = true; ui.err = ''; render();
  try {
    const d = await sb('/auth/v1/signup', { method: 'POST', body: {} });
    setAuth({ access: d.access_token, refresh: d.refresh_token, exp: d.expires_at });
    const res = await sb('/rest/v1/rpc/claim', { method: 'POST', token: AUTH.access, body: { invite: code } });
    if (res === 'locked') throw new Error('locked');
    if (!['athlete', 'tester', 'admin'].includes(res)) throw new Error('invalid invite');
    ui.busy = false; ui.view = 'home'; render(); toast('Welcome 💗', 'ready'); pull();
  } catch (e) {
    setAuth(null); ui.busy = false;
    ui.err = /locked/.test(e.message) ? 'Too many tries. Wait a little and try again.' : /invalid invite/.test(e.message) ? "That code doesn't look right. Check it with Eugene." : navigator.onLine ? 'Something went wrong. Try again.' : 'You need signal for this one time.';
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
  if (body.length < 3) { toast('Tell me a little more 💗'); return; }
  ui.sending = true; render();
  try { await sb('/rest/v1/requests', { method: 'POST', token: await tok(), prefer: 'return=minimal', body: { body } }); ui.draft = ''; ui.sending = false; toast('Sent 💌 Eugene will see it', 'ready'); loadReqs(); }
  catch (e) { ui.sending = false; render(); toast(navigator.onLine ? 'Could not send. Try again' : 'No signal. Try again later'); }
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
const E = id => P.ex[id];
const setsFor = id => { const e = E(id), w = weekNo(); return w <= 2 ? e.sets12 : (w >= 7 && e.sets7) ? e.sets7 : e.sets3; };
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
const sideOf = e => e.each ? (e.kind === 'timed' && !/plank/i.test(e.name) ? ' each arm' : ' each side') : '';
const rngOf = e => e.lo === e.hi ? e.lo : e.lo + '–' + e.hi;
const planTxt = id => { const e = E(id), n = setsFor(id); return e.kind === 'timed' ? (e.mins ? e.mins + ' min' : `${n} × ${e.secs} s${sideOf(e)}`) : `${n} × ${rngOf(e)}${sideOf(e)}`; };
const KIND = { machine: '⚙️ Machine', body: '🧘 Body weight', dumbbell: '💪 Dumbbell', timed: '⏱ Hold' };
const kindOf = (e, id) => id === 'bike' ? '🚲 Bike' : KIND[e.kind] || '';
const video = e => e.video
  ? `<div class="video"><iframe src="https://www.youtube-nocookie.com/embed/${encodeURIComponent(e.video)}?rel=0&playsinline=1" allow="encrypted-media; picture-in-picture" allowfullscreen loading="lazy" title="${esc(e.name)} how-to"></iframe></div>`
  : `<div class="card small">No video yet. <a class="link" target="_blank" rel="noopener" href="https://www.youtube.com/results?search_query=${encodeURIComponent(e.name + ' how to beginner')}">Search YouTube</a></div>`;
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
  const key = ui.view + '|' + (sess ? sess.id + ':' + (sess.pos || 0) + ':' + (ui.view === 'ex' ? cur().it.id : '') : '') + '|' + ui.video;
  const still = key === ui.key; ui.key = key;
  const sk = ui.sheet ? ui.sheet + ':' + (ui.sheet === 'how' ? ui.how : ui.sheet === 'day' ? ui.day : '') : '';
  const sheetNew = sk !== ui.sk; ui.sk = sk;
  const sb = document.querySelector('.sheet>div'), sTop = sb && !sheetNew ? sb.scrollTop : 0;
  const y = scrollY;
  $app.classList.toggle('still', still);
  document.body.dataset.view = ui.view;
  $app.innerHTML = h + (ui.sheet ? vSheet(sheetNew) : '') + vRest();
  if (sTop) document.querySelector('.sheet>div').scrollTop = sTop;
  // Only re-fit when the screen itself changed. A +/- tap keeps the existing zoom and scroll, so nothing jumps.
  if (still) { if (scrollY !== y) scrollTo(0, y); } else fit();
  ui.pop = null; ui.chartNew = false;
  if (ui.view === 'finish') still ? (document.getElementById('cnt').textContent = (+document.getElementById('cnt').dataset.to).toLocaleString()) : countUp();
}

/* Fit each workout screen to the phone's height (shrinks gently, never below 78%) */
function fit() {
  // Workout screens shrink to fit; home and progress are lists, so they scroll at full size instead of shrinking
  const scroller = ui.view === 'progress' || ui.view === 'home' || ui.video;
  $app.style.zoom = 1; $app.style.paddingBottom = '';
  if (scroller) return;
  const bar = document.querySelector('.bar'), bh = bar ? bar.offsetHeight : 0;
  $app.style.paddingBottom = bh + 8 + 'px';
  const need = $app.scrollHeight, have = innerHeight;
  if (need <= have) return;
  const z = Math.max(0.78, (have - 10) / need);
  $app.style.zoom = z; $app.style.paddingBottom = (bh + 8) / z + 'px';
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
  <h1>Welcome 💗</h1><div class="mute" style="text-align:center">Your very own gym buddy</div>
  <div class="card" style="margin-top:20px"><label class="small mute" for="code" style="font-weight:700">Your secret code</label>
  <input id="code" class="codein" data-a="code" autocomplete="off" autocapitalize="off" spellcheck="false" value="${esc(ui.code)}" placeholder="paste it here">
  ${ui.err ? `<div class="err">${ui.err}</div>` : ''}
  <div style="height:12px"></div><button class="btn" data-a="enter" ${ui.busy ? 'disabled' : ''}>${ui.busy ? 'Opening…' : 'Let me in'}</button>
  <div class="small mute" style="margin-top:12px;text-align:center">Only once. After this your phone remembers you.</div></div></div>`;
}
function weekStrip() {
  const m = monday(new Date()), t = todayStr();
  const gym = new Set(done().map(s => s.date)), sw = new Set(S.swims);
  let h = '<div class="strip">';
  for (let i = 0; i < 7; i++) {
    const d = new Date(m); d.setDate(m.getDate() + i); const k = ymd(d), wd = d.getDay();
    const isGym = gym.has(k), isSw = sw.has(k), planned = Object.values(P.days).some(x => x.weekday === wd);
    // a gym day opens what she did that day; any other past day toggles a forgotten swim
    const tap = isGym ? `data-a="day" data-k="${esc(k)}" aria-label="See ${DAYN[wd]}'s workout"` : k <= t ? `data-a="swimday" data-k="${esc(k)}" aria-label="${isSw ? 'Undo swim' : 'Log a swim'} on ${DAYN[wd]}"` : '';
    h += `<div class="dayc">${DL[wd]}<div ${tap} class="dot ${isGym ? 'gym' : isSw ? 'swim' : planned ? 'plan' : ''} ${k === t ? 'today' : ''}" ${tap ? 'role="button"' : ''}>${isGym ? '✓' : isSw ? '🏊' : ''}</div></div>`;
  }
  return h + '</div>';
}
function vHome() {
  const sess = active(), wd = new Date().getDay();
  const dayNum = Object.keys(P.days).find(k => P.days[k].weekday === wd);
  const isSwim = P.swimDays.includes(wd), swam = S.swims.includes(todayStr());
  const did = done().some(s => s.date === todayStr());
  const hr = new Date().getHours(), greet = hr < 12 ? 'Good morning' : hr < 18 ? 'Good afternoon' : 'Good evening';
  const wkDone = done().filter(x => parse(x.date) >= monday(new Date())).length, C = 2 * Math.PI * 30;
  let h = `<div class="fade"><div class="hero">${avatar()}<div style="flex:1"><div class="mute">${greet}</div><h1 style="margin-top:2px">${DAYN[wd]}, week ${weekNo()}</h1><div class="mute small">${weekNo() <= 2 ? '2 sets of everything. Keep it easy.' : 'Steady wins.'}</div></div><div class="wring"><svg viewBox="0 0 70 70"><circle cx="35" cy="35" r="30" class="bg"/><circle cx="35" cy="35" r="30" class="fg" style="stroke-dasharray:${C.toFixed(1)};stroke-dashoffset:${(C * (1 - Math.min(1, wkDone / 3))).toFixed(1)}"/></svg><b>${wkDone}<small>/3</small></b></div></div>`;
  if (holdProgress()) h += `<div class="safety">Your last two workouts left you sore. Repeat last time's weights today. No increases.</div>`;
  if (sess) {
    const d = P.days[sess.day];
    h += `<div class="card"><span class="tag">In progress</span><h2 style="margin-top:10px">Day ${Number(sess.day)} · ${esc(d.name)}</h2><div class="mute small">Pick up where you left off.</div><div style="height:14px"></div><button class="btn" data-a="cont">Keep going 💗</button><div class="foot" style="margin-top:12px"><button class="link small" data-a="discard">Discard this workout</button></div></div>`;
  } else if (dayNum && !did) {
    const d = P.days[dayNum];
    h += `<div class="card"><span class="tag">Today · Day ${dayNum}</span><h2 style="margin-top:10px">${d.name}</h2><div class="mute small">About 50 minutes. Rest 60 to 90 seconds between sets.</div><div style="height:14px"></div><button class="btn" data-a="start" data-k="${esc(dayNum)}">Let's go 💗</button>${planList(dayNum)}</div>`;
  } else if (did) {
    h += `<div class="card"><span class="tag" style="background:var(--sage-l);color:var(--sage)">Done</span><h2 style="margin-top:10px">Workout done. So proud of you 💗</h2><div class="mute small">Rest up. See you next time.</div></div>`;
  } else {
    h += `<div class="card"><span class="tag">Rest day</span><h2 style="margin-top:10px">${isSwim ? 'Swim day' : 'Rest day'}</h2><div class="mute small">${isSwim ? 'Easy freestyle or backstroke.' : 'Nothing planned. Recover.'}</div></div>`;
  }
  h += `<button class="btn ${swam ? 'sage' : isSwim ? '' : 'ghost'}" data-a="swim">${swam ? '🏊 Swam today ✓ (tap to undo)' : '🏊 I swam today'}</button>`;
  h += `<div class="card"><b>This week 🗓️</b>${weekStrip()}<div class="mute small" style="margin-top:10px">Tap a ✓ to see that workout. Missed logging a swim? Tap the day.</div></div>`;
  if (!sess) h += `<div class="foot"><button class="link" data-a="sheet" data-k="pick">Pick a different workout</button></div>`;
  h += `</div>` + footer() + nav('home');
  return h;
}
/* preview of today's main moves, so she can learn them before she gets to the gym */
function planList(day) {
  return `<div class="plan"><div class="planh"><b>Today's plan</b><span class="small mute">Tap one to learn it</span></div>`
    + P.days[day].main.map(id => { const e = E(id); return `<button class="prow" data-a="how" data-k="${esc(id)}"><span class="pn">${e.name}<small>${kindOf(e, id)}</small></span><span class="ps">${planTxt(id)}</span><span class="pc" aria-hidden="true">›</span></button>`; }).join('')
    + `<div class="small mute" style="margin-top:8px">Plus a bike and wrist warm-up first, and wrist moves at the end.</div></div>`;
}
function footer() {
  return `<div class="foot small mute"><button class="link" data-a="sheet" data-k="doctor">When to see a doctor</button> · <button class="link" data-a="sheet" data-k="notes">Safety notes</button> · <button class="link" data-a="sheet" data-k="backup">Backup</button> · <button class="link" data-a="sheet" data-k="credits">Photo credits</button><div style="margin-top:10px"><button class="link" data-a="sheet" data-k="request">💌 Suggest a change</button></div></div>`;
}
function nav(on) {
  return `<div class="bar"><div class="nav" style="width:100%"><button class="btn ghost sm ${on === 'home' ? 'on' : ''}" data-a="go" data-k="home">Today</button><button class="btn ghost sm ${on === 'progress' ? 'on' : ''}" data-a="go" data-k="progress">Progress</button></div></div>`;
}

function vExercise(sess) {
  const list = items(sess), pos = Math.min(sess.pos || 0, list.length - 1), it = list[pos], e = E(it.id);
  const L = ensureSets(sess, it.id), skipped = L.skipped;
  const last = lastLog(it.id, sess), n = L.sets.length;
  const cues = (e.cue || '').split(' ').filter(Boolean).map(c => P.cues[c]).join(' ');
  const rng = rngOf(e), side = sideOf(e);
  const swapped = it.orig !== it.id, main = it.block === 'Main';
  let target = '', lastTxt = '';
  if (e.kind === 'timed') { target = e.mins ? e.mins + ' min' : `${n} × ${e.secs} s${side}`; }
  else if (hasWeight(e)) { target = `${n} × ${rng} at ${fmt(L.sets[0].w)} kg`; lastTxt = last ? `${fmt(last[0].w)} kg × ${last.map(x => Number(x.r)).join(', ')}` : 'First time'; }
  else { target = `${n} × ${rng}${side}`; lastTxt = last ? last.map(x => Number(x.r)).join(', ') + ' reps' : 'First time'; }
  let h = `<div class="fade"><div class="top"><button class="x" data-a="go" data-k="home" aria-label="Back to home">✕</button><div class="segs">${list.map((x, i) => `<div class="seg ${i === pos ? 'cur' : stat(sess, x.id) !== 'todo' ? 'done' : ''}"></div>`).join('')}</div><button class="ovb" data-a="sheet" data-k="overview" aria-label="See all exercises">☰ ${pos + 1}/${list.length}</button>${avatar('sm')}</div>`;
  h += `<div class="safety">Stop if your fingers tingle or pain goes over 3 out of 10.</div>`;
  const swapBtn = main ? `<button class="btn ghost sm vbtn" data-a="${swapped ? 'unswap' : 'sheet'}" data-k="swap" ${swapped ? `aria-label="Undo swap, back to ${esc(E(it.orig).name.toLowerCase())}"` : 'aria-label="Machine busy or missing? Swap this exercise"'}>${swapped ? '↩ Undo' : '⇄ Swap'}</button>` : '';
  h += `<div class="exhead"><span class="tag">${swapped ? '⇄ Swapped' : it.block}</span><span class="exbtns">${swapBtn}<button class="btn ghost sm vbtn" data-a="sheet" data-k="find" aria-label="Find the machine: see a photo">📷 Find it</button>${it.id !== 'bike' ? `<button class="btn ghost sm vbtn" data-a="video">▶ ${ui.video ? 'Hide' : 'Watch<span class="hw"> how</span>'}</button>` : ''}</span></div><h1 class="exname">${e.name}</h1><div>${e.how}</div>`;
  if (cues) h += `<div class="cue">${cues}</div>`;
  if (e.note) h += `<div class="cue">${e.note}</div>`;
  const note = (S.notes || {})[it.id];
  const pills = (e.kind === 'machine' ? `<button class="pill" data-a="sheet" data-k="setup">🔧 ${note ? esc(note) : 'My setup'}</button>` : '') + (e.tempo ? `<button class="pill tp" data-a="sheet" data-k="tempo">⏱ <b>Tempo</b> ${e.tempo}</button>` : '');
  if (pills) h += `<div class="pills">${pills}</div>`;
  if (it.id !== 'bike' && ui.video) h += video(e);
  if (skipped) {
    h += `<div class="card"><b>Skipped.</b> <span class="mute">That's fine. It's logged as skipped, not failed.</span><div style="height:12px"></div><button class="btn ghost sm" data-a="unskip">Undo skip</button></div>`;
  } else {
    h += `<div class="target"><div><b>Aim for</b>${target}</div>${lastTxt ? `<div><b>Last time</b>${lastTxt}</div>` : ''}</div>`;
    if (!last && hasWeight(e)) h += `<div class="mute small">First time: pick a weight that feels easy. You should have 4+ reps left. Change it and the app remembers.</div>`;
    h += `<div class="sets">${L.sets.map((s, i) => setRow(e, s, i)).join('')}</div>`;
  }
  h += `</div>`;
  const last_ = pos === list.length - 1;
  h += `<div class="bar">${pos > 0 ? `<button class="btn ghost prev" data-a="prev" aria-label="Previous exercise">‹</button>` : ''}${skipped ? '' : `<button class="btn ghost" data-a="skip">Skip</button>`}<button class="btn ${last_ ? 'sage' : ''}" data-a="next">${last_ ? 'Finish' : 'Next'}</button></div>`;
  return h;
}
function setRow(e, s, i) {
  const chk = `<button class="check ${ui.pop === i ? 'justpop' : ''}" data-a="check" data-i="${i}" aria-label="Log set ${i + 1}">${s.ok ? '♥' : '♡'}</button>`;
  if (e.kind === 'timed') {
    const txt = e.mins ? `${e.mins} min, easy` : `${e.secs} s${e.each ? (/plank/i.test(e.name) ? ' each side' : ' each arm') : ''}`;
    return `<div class="setrow timed ${s.ok ? 'ok' : ''}"><div class="sn">${i + 1}</div><div class="timedtxt">${txt}</div>${chk}</div>`;
  }
  const stp = (f, v, unit) => `<div class="step"><button data-a="step" data-i="${i}" data-f="${f}" data-d="-1" aria-label="Less ${unit}">−</button><label class="num"><input inputmode="decimal" data-a="type" data-i="${i}" data-f="${f}" value="${fmt(v)}" aria-label="Set ${i + 1} ${unit}"><span class="unit">${unit}</span></label><button data-a="step" data-i="${i}" data-f="${f}" data-d="1" aria-label="More ${unit}">+</button></div>`;
  if (hasWeight(e)) return `<div class="setrow ${s.ok ? 'ok' : ''}"><div class="sn">${i + 1}</div>${stp('w', s.w, 'kg')}${stp('r', s.r, 'reps')}${chk}</div>`;
  return `<div class="setrow one ${s.ok ? 'ok' : ''}"><div class="sn">${i + 1}</div>${stp('r', s.r, 'reps' + (e.each ? ' each side' : ''))}${chk}</div>`;
}

/* the exercises of a session in order (with swaps), plus anything else she logged sets for (e.g. a swap she later undid) */
function sessIds(sess) {
  const list = items(sess), ids = new Set(list.map(x => x.id));
  return list.concat(Object.keys(sess.log || {}).filter(id => !ids.has(id) && E(id) && okSets(sess, id).length).map(id => ({ id, orig: id, block: 'Extra' })));
}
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
  <h1>You did it! 💗</h1><div class="mute">${st.sets} set${st.sets === 1 ? '' : 's'} logged${st.skipped.length ? ' · ' + st.skipped.length + ' skipped' : ''}. So proud of you.</div>
  <div class="card"><div class="mute small">Total lifted today 💪</div><div class="big"><span id="cnt" data-to="${st.vol}">0</span><span style="font-size:24px"> kg</span></div></div>
  ${st.bests.length ? `<div class="card" style="text-align:left"><b>New personal best 🏅</b><ul class="clean">${st.bests.map(b => `<li>${esc(b)}</li>`).join('')}</ul></div>` : ''}
  ${st.skipped.length ? `<div class="mute small">Skipped: ${esc(st.skipped.join(', '))}</div>` : ''}
  ${st.open.length ? `<div class="mute small" style="margin-top:6px">Not done yet: ${esc(st.open.join(', '))}. <button class="link" data-a="sheet" data-k="overview">Go back to one</button></div>` : ''}
  <div class="card" style="text-align:left"><b>Any arm or back pain?</b><div class="opts"><button class="opt ${sess.pain === 'none' ? 'on' : ''}" data-a="pain" data-k="none">None</button><button class="opt ${sess.pain === 'mild' ? 'on' : ''}" data-a="pain" data-k="mild">Mild</button><button class="opt bad ${sess.pain === 'bad' ? 'on' : ''}" data-a="pain" data-k="bad">Bad</button></div><div class="mute small">Optional. It helps the app decide whether to raise weights next time.</div></div></div>
  <div class="bar"><button class="btn ghost" data-a="back">Back to last exercise</button><button class="btn sage" data-a="save">Save workout 💗</button></div>`;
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
function chartSvg(pts, unit) {
  
  const W = 340, H = 190, pl = 34, pr = 14, pt = 22, pb = 28;
  if (!pts.length) return '<div class="mute" style="padding:30px 0;text-align:center">Nothing logged yet.</div>';
  let lo = Math.min(...pts.map(p => p.v)), hi = Math.max(...pts.map(p => p.v));
  if (lo === hi) { lo = Math.max(0, lo - 1); hi = hi + 1; }
  const fd = shortDate;
  const x = i => pl + (pts.length === 1 ? (W - pl - pr) / 2 : i * (W - pl - pr) / (pts.length - 1));
  const y = v => pt + (1 - (v - lo) / (hi - lo)) * (H - pt - pb);
  const line = pts.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.v).toFixed(1)}`).join(' ');
  const area = `${line} L${x(pts.length - 1).toFixed(1)} ${H - pb} L${x(0).toFixed(1)} ${H - pb} Z`;
  const grid = [lo, (lo + hi) / 2, hi].map(v => `<line x1="${pl}" x2="${W - pr}" y1="${y(v)}" y2="${y(v)}" stroke="#EDE5DC"/><text x="${pl - 6}" y="${y(v) + 4}" font-size="11" fill="#8A7F77" text-anchor="end">${fmt(v)}</text>`).join('');
  const bestV = Math.max(...pts.map(p => p.v));
  const dots = pts.map((p, i) => `<g data-a="pt" data-k="${i}" style="cursor:pointer"><circle cx="${x(i)}" cy="${y(p.v)}" r="18" fill="transparent"/><circle class="pt" style="animation-delay:${i * 90}ms" cx="${x(i)}" cy="${y(p.v)}" r="${i === pts.length - 1 ? 6 : 4}" fill="${i === pts.length - 1 ? '#FF6B8B' : '#fff'}" stroke="#FF6B8B" stroke-width="3"/></g>`).join('')
    + (ui.pt != null && pts[ui.pt] ? (() => { const p = pts[ui.pt], px = Math.min(W - 60, Math.max(60, x(ui.pt))); return `<g><rect x="${px - 52}" y="${Math.max(2, y(p.v) - 44)}" width="104" height="30" rx="10" fill="#FF6B8B"/><text x="${px}" y="${Math.max(2, y(p.v) - 44) + 19}" font-size="12.5" font-weight="700" fill="#fff" text-anchor="middle">${fmt(p.v)} ${unit} · ${esc(fd(p.d))}</text></g>`; })() : '')
    + (pts.length > 1 ? (() => { const i = pts.findIndex(p => p.v === bestV); return `<text x="${x(i)}" y="${y(bestV) - 12}" font-size="10.5" font-weight="800" fill="#4DBF9B" text-anchor="middle">BEST</text>`; })() : '');
  const lab = `<text x="${x(0)}" y="${H - 8}" font-size="11" fill="#8A7F77" text-anchor="${pts.length > 1 ? 'start' : 'middle'}">${esc(fd(pts[0].d))}</text>` + (pts.length > 1 ? `<text x="${x(pts.length - 1)}" y="${H - 8}" font-size="11" fill="#8A7F77" text-anchor="end">${esc(fd(pts[pts.length - 1].d))}</text>` : '');
  return `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Progress chart"><defs><linearGradient id="g" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#FF6B8B" stop-opacity=".25"/><stop offset="1" stop-color="#FF6B8B" stop-opacity="0"/></linearGradient></defs>${grid}${pts.length > 1 ? `<path d="${area}" fill="url(#g)"/><path d="${line}" fill="none" stroke="#FF6B8B" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"/>` : ''}${dots}${lab}</svg>`;
}
const shortDate = d => { const t = parse(d); return t.getDate() + ' ' + t.toLocaleString('en', { month: 'short' }); };
/* every exercise she has logged, with first / now / best. Weights first, then body weight, then holds; biggest gain first */
function lifts() {
  return Object.keys(P.ex).filter(id => id !== 'bike').map(id => {
    const e = E(id), pts = series(id); if (!pts.length) return null;
    const kind = hasWeight(e) ? 0 : e.kind === 'timed' ? 2 : 1, unit = ['kg', 'reps', 'holds'][kind];
    const first = pts[0].v, now = pts[pts.length - 1].v;
    return { id, e, pts, kind, unit, first, now, best: Math.max(...pts.map(p => p.v)), gain: now - first };
  }).filter(Boolean).sort((a, b) => a.kind - b.kind || b.gain - a.gain || a.e.name.localeCompare(b.e.name));
}
const amt = (v, unit) => fmt(v) + ' ' + unit;
function spark(pts) {
  const W = 64, H = 26, vs = pts.map(p => p.v), lo = Math.min(...vs), hi = Math.max(...vs);
  const xy = (p, i) => [pts.length === 1 ? W / 2 : 3 + i * (W - 6) / (pts.length - 1), hi === lo ? H / 2 : 3 + (1 - (p.v - lo) / (hi - lo)) * (H - 6)];
  const last = xy(pts[pts.length - 1], pts.length - 1);
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" aria-hidden="true">${pts.length > 1 ? `<polyline points="${pts.map((p, i) => xy(p, i).map(n => n.toFixed(1)).join(',')).join(' ')}"/>` : ''}<circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="3.5"/></svg>`;
}
function vProgress() {
  const D = done(), m0 = monday(new Date()), L = lifts();
  const wk = D.filter(x => parse(x.date) >= m0).length, sw = S.swims.filter(d => parse(d) >= m0).length;
  const hearts = '<span class="hearts">' + '♥'.repeat(Math.min(wk, 3)) + '<span>' + '♡'.repeat(Math.max(0, 3 - wk)) + '</span></span>';
  const week = `<div class="card"><b>This week 🗓️</b><div class="wk"><div>${hearts}<span class="small mute">${wk} of 3 workouts</span></div><div><span class="wkn">🏊 ${sw}</span><span class="small mute">swim${sw === 1 ? '' : 's'}</span></div></div>${weekStrip()}<div class="mute small" style="margin-top:10px">Tap a ✓ to see that workout. Missed logging a swim? Tap the day.</div></div>`;
  let h = `<div class="fade"><div class="hero">${avatar()}<div style="flex:1"><div class="mute">Am I getting stronger?</div><h1 style="margin-top:2px">Progress</h1></div></div>`;
  if (!D.length) return h + `<div class="card" style="text-align:center"><div style="font-size:44px">🌱</div><h2>Your progress lives here</h2><div class="mute">Finish your first workout and you'll see yourself getting stronger 💗</div></div>${week}${bodyCard()}</div>${footer()}${nav('progress')}`;
  const top = L.find(l => l.gain > 0);
  const headline = D.length === 1 ? 'First workout logged 🎉 Do it again next week and your progress shows up here.'
    : `You've done ${D.length} workouts.` + (top ? ` ${top.e.name} is up ${amt(top.gain, top.unit)} since you started 💪` : ' Every one counts. Keep going 💗');
  h += `<div class="hl">${headline}</div>` + week;
  // your lifts
  const groups = ['With weights', 'Body weight', 'Holds'];
  h += `<div class="card"><b>Your lifts 💪</b><div class="mute small">Tap one to see how it's going.</div>`;
  L.forEach((l, i) => {
    if (!i || L[i - 1].kind !== l.kind) h += `<div class="grp">${groups[l.kind]}</div>`;
    const open = ui.chart === l.id;
    const badge = l.pts.length === 1 ? '<span class="gain new">new</span>' : l.gain > 0 ? `<span class="gain up">+${amt(l.gain, l.unit)}</span>` : l.gain < 0 ? `<span class="gain">${amt(l.gain, l.unit)}</span>` : '<span class="gain">same</span>';
    h += `<button class="lift ${open ? 'open' : ''}" data-a="chart" data-k="${esc(l.id)}" aria-expanded="${open}"><span class="ln"><b>${l.e.name}</b><span class="small mute">Now ${amt(l.now, l.unit)}</span></span>${spark(l.pts)}${badge}</button>`;
    if (open) h += `<div class="liftd ${ui.chartNew ? 'anew' : ''}"><div class="mute small">${l.kind === 0 ? 'Heaviest weight each workout' : l.kind === 2 ? 'Holds done each workout' : 'Best reps in a set'}. Tap a dot for details.</div>${chartSvg(l.pts, l.unit)}<div class="flb">First: <b>${amt(l.first, l.unit)}</b> · Now: <b>${amt(l.now, l.unit)}</b> · Best: <b>${amt(l.best, l.unit)}</b></div></div>`;
  });
  h += `</div>`;
  // how your body felt
  const R = D.slice(-6), ans = R.filter(s => s.pain), nb = ans.filter(s => s.pain === 'bad').length, nm = ans.filter(s => s.pain === 'mild').length;
  const msg = !ans.length ? 'After each workout, answer "Any arm or back pain?" and it shows up here.'
    : holdProgress() ? "Bad twice in a row, so the app keeps your weights the same next time. Be gentle with yourself 💗"
    : !nb && !nm ? `No pain reported in your last ${ans.length} workout${ans.length === 1 ? '' : 's'} 💗`
    : `Mostly OK: ${[nm ? nm + ' mild' : '', nb ? nb + ' bad' : ''].filter(Boolean).join(' and ')} in your last ${ans.length}. If it keeps coming back, check <button class="link" data-a="sheet" data-k="doctor">when to see a doctor</button>.`;
  // recent workouts: tap one to see exactly what she did
  h += `<div class="card"><b>Recent workouts 📖</b><div class="mute small">Tap one to see what you did.</div>${D.slice(-6).reverse().map(s => `<button class="lift" data-a="day" data-k="${esc(s.date)}"><span class="ln"><b>${esc(shortDate(s.date))} · Day ${Number(s.day)}</b><span class="small mute">${P.days[s.day] ? esc(P.days[s.day].name) : ''} · ${Number(sessionStats(s).sets)} sets</span></span><i class="pdot p-${esc(s.pain || 'na')}" aria-hidden="true"></i><span class="pc" aria-hidden="true">›</span></button>`).join('')}</div>`;
  h += `<div class="card"><b>How your body felt 🌷</b><div class="pain">${R.map(s => `<div><i class="p-${esc(s.pain || 'na')}"></i><span>${esc(shortDate(s.date))}</span></div>`).join('')}</div><div class="legend small mute"><span><i class="p-none"></i>None</span><span><i class="p-mild"></i>Mild</span><span><i class="p-bad"></i>Bad</span><span><i class="p-na"></i>Not answered</span></div><div style="margin-top:8px">${msg}</div></div>`;
  return h + bodyCard() + `</div>${footer()}${nav('progress')}`;
}
/* optional body diary: dated kg (and waist cm) entries in S.body. No goals, no judgement, no red/green. */
function bodyCard() {
  const B = (S.body || []).filter(x => x && x.d && x.kg), last = B[B.length - 1];
  let h = `<div class="card"><b>Body check-in 🌸</b> <span class="small mute">optional</span><div class="mute small">Just a diary for you. Bodies change a little day to day, and that's okay.</div>
  <div class="bin"><label class="num"><input inputmode="decimal" data-a="bkg" value="${esc(ui.bkg)}" placeholder="–" aria-label="Weight in kg"><span class="unit">kg</span></label><label class="num"><input inputmode="decimal" data-a="bwaist" value="${esc(ui.bwaist)}" placeholder="–" aria-label="Waist in cm, optional"><span class="unit">waist cm (optional)</span></label><button class="btn sm" data-a="bodysave">Save</button></div>`;
  if (last) h += (B.length > 1 ? bodySvg(B) : '') + `<div class="small mute" style="margin-top:6px">Last: <b>${fmt(last.kg)} kg</b>${last.waist ? ` · waist ${fmt(last.waist)} cm` : ''} · ${esc(shortDate(last.d))} · <button class="link" data-a="bodyundo">remove</button></div>`;
  return h + `</div>`;
}
function bodySvg(B) {
  const pts = B.slice(-12), W = 300, H = 64, vs = pts.map(p => p.kg);
  let lo = Math.min(...vs), hi = Math.max(...vs); if (hi - lo < 2) { const m = (hi + lo) / 2; lo = m - 1; hi = m + 1; }
  const xy = (p, i) => [8 + i * (W - 16) / (pts.length - 1), 8 + (1 - (p.kg - lo) / (hi - lo)) * (H - 26)];
  const last = xy(pts[pts.length - 1], pts.length - 1);
  return `<svg class="bchart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Weight entries over time"><polyline points="${pts.map((p, i) => xy(p, i).map(n => n.toFixed(1)).join(',')).join(' ')}"/><circle cx="${last[0].toFixed(1)}" cy="${last[1].toFixed(1)}" r="4"/><text x="8" y="${H - 3}">${esc(shortDate(pts[0].d))}</text><text x="${W - 8}" y="${H - 3}" text-anchor="end">${esc(shortDate(pts[pts.length - 1].d))}</text></svg>`;
}

/* "Find it" photos: machines/<id>.jpg + machines/credits.json. The photo is only requested when its sheet opens. */
const safeUrl = u => /^https?:\/\//.test(u || '') ? esc(u) : '';
const lnk = (u, t) => safeUrl(u) ? `<a href="${safeUrl(u)}" target="_blank" rel="noopener noreferrer">${esc(t)}</a>` : esc(t);
function creditLine(c) { return `Photo: ${lnk(c.source_url, c.author)}, ${lnk(c.license_url, c.license)}`; }
function loadCred() { if (CRED || ui.credLoading) return; ui.credLoading = true; fetch('machines/credits.json').then(r => r.json()).then(j => { CRED = j; ui.credLoading = false; if (ui.sheet === 'find' || ui.sheet === 'credits') render(); }).catch(() => { ui.credLoading = false; }); }
function vFind(id) {
  const e = E(id); loadCred(); const c = CRED && CRED[id];
  if (!e || !c) return `<h2>Find it 📷</h2><div class="mute small">${CRED ? 'No photo for this one yet.' : 'Loading the photo…'}</div>`;
  return `<h2>Find ${esc(e.name.toLowerCase())} 📷</h2><img class="mimg" src="machines/${esc(c.file)}" width="${+c.w}" height="${+c.h}" alt="${esc(c.shows)}" decoding="async"><div class="small" style="margin-top:8px">${esc(c.shows)}</div>${e.find ? `<div class="cue">${esc(e.find)}</div>` : ''}<div class="small mute" style="margin-top:8px">${creditLine(c)}</div>`;
}
function vCredits() {
  loadCred();
  return `<h2>Photo credits 📷</h2><div class="mute small">Photos from Wikimedia Commons, used under their licences.</div>` + (CRED ? Object.keys(P.ex).filter(id => CRED[id]).map(id => `<div class="small" style="margin-top:8px"><b>${esc(E(id).name)}</b><br>${creditLine(CRED[id])}</div>`).join('') : '<div class="mute small">Loading…</div>');
}
/* ---------- sheets ---------- */
function vSheet(isNew) {
  let b = '';
  const k = ui.sheet;
  if (k === 'doctor') b = `<h2>When to see a doctor 🩺</h2><ul class="clean"><li>Numbness during the day, not just at night</li><li>Your hand feels weak or clumsy</li><li>You drop things</li><li>The muscle between your thumb and index finger looks smaller</li></ul><div class="mute small">This is a general beginner plan, not medical advice.</div>`;
  else if (k === 'notes' || k === 'intro') b = `<h2>${k === 'intro' ? 'Before you start 💗' : 'Safety notes 💗'}</h2><ul class="clean"><li>Hold every handle loosely. Never squeeze.</li><li>Stop if your ring or little finger tingles, or pain goes above 3 out of 10.</li><li>On two-handed machines, your right arm sets the weight.</li><li>Sleep with your right elbow mostly straight. A loose towel wrap works.</li><li>First sessions should feel easy. Stop with 4 or more reps left.</li></ul>`;
  else if (k === 'request') { if (!ui.reqs) loadReqs(); const ST = { new: 'Sent 💌', working: 'Working on it ✨', done: 'Added 🎉', flagged: 'Eugene is looking 👀' };
    b = `<h2>Suggest a change 💌</h2><div class="mute small">Want something different on this site? Tell me. If it makes sense, it gets added.</div><textarea class="reqin" data-a="draft" rows="4" maxlength="1000" placeholder="e.g. Make the buttons bigger">${esc(ui.draft || '')}</textarea><div style="height:10px"></div><button class="btn sm" data-a="sendreq" ${ui.sending ? 'disabled' : ''}>${ui.sending ? 'Sending…' : 'Send'}</button>${ui.reqs && ui.reqs.length ? '<div style="margin-top:16px"><b class="small">Your requests</b>' + ui.reqs.map(r => `<div class="reqrow"><span>${esc(String(r.body).slice(0, 90))}</span><em>${esc(ST[r.status] || r.status)}</em></div>`).join('') + '</div>' : ''}`; }
  else if (k === 'pick') b = `<h2>Pick a workout 💪</h2>` + Object.keys(P.days).map(d => `<button class="btn ghost" style="margin:8px 0;justify-content:flex-start;padding:0 20px" data-a="start" data-k="${esc(d)}">Day ${esc(d)} · ${esc(P.days[d].name)}</button>`).join('');
  else if (k === 'backup') b = `<h2>Backup 💾</h2><div class="mute small">Everything is saved on this phone. Download a copy now and then, or restore one.</div><div style="height:12px"></div><button class="btn ghost sm" data-a="export">Download backup</button><div style="height:8px"></div><label class="btn ghost sm" style="cursor:pointer">Restore backup<input type="file" accept="application/json" data-a="import" hidden></label>`;
  else if (k === 'how' && E(ui.how)) { const e = E(ui.how), cues = (e.cue || '').split(' ').filter(Boolean).map(c => P.cues[c]).join(' '), note = (S.notes || {})[ui.how];
    b = `<span class="tag">${kindOf(e, ui.how)}</span><h2 style="margin-top:10px">${e.name}</h2><div class="mute small">${planTxt(ui.how)}${e.tempo ? ` · Tempo ${e.tempo}` : ''}</div><div style="margin-top:8px">${e.how}</div>${cues ? `<div class="cue">${cues}</div>` : ''}${e.note ? `<div class="cue">${e.note}</div>` : ''}${note ? `<div class="small" style="margin-top:8px">🔧 My setup: <b>${esc(note)}</b></div>` : ''}${video(e)}`; }
  else if (k === 'day') b = vDay(ui.day);
  else if (k === 'credits') b = vCredits();
  else if (k === 'find' && active() && ui.view === 'ex') b = vFind(cur().it.id);
  else if (active() && ['swap', 'setup', 'tempo', 'overview'].includes(k)) {
    const { s, list, it } = cur(), pos = list.indexOf(it), e = E(it.id);
    if (k === 'tempo') b = `<h2>Tempo ⏱</h2><div class="hl" style="margin:10px 0">${e.tempo}</div><div>Tempo is how fast you move. Count the seconds in your head. Going slowly makes a light weight work harder and is kind to your joints.</div>`;
    else if (k === 'setup') b = `<h2>My setup 🔧</h2><div class="mute small">Seat height, pad position, handle… Write it once and it shows up every time you do ${esc(e.name.toLowerCase())}.</div><input id="setupin" class="codein" maxlength="80" autocomplete="off" value="${esc((S.notes || {})[it.id] || '')}" placeholder="e.g. seat 4, pad 6"><div style="height:10px"></div><button class="btn sm" data-a="savesetup">Save</button>`;
    else if (k === 'swap') {
      const al = altsFor(s, it), lastMain = list.map(x => x.block).lastIndexOf('Main');
      b = `<h2>Machine busy or missing? 💗</h2><div class="mute small">Swap ${esc(e.name.toLowerCase())} for something similar, just for today. Your plan stays the same next time.</div>`;
      b += al.length ? al.map(a => { const x = E(a.id), open = ui.altPrev === a.id; return `<div class="alt"><div class="altt"><b>${x.name}</b><span class="small mute">${kindOf(x, a.id)}</span></div>${a.why ? `<div class="small">${a.why}</div>` : ''}<div class="small mute">${planTxt(a.id)}</div>${open ? `<div class="small" style="margin-top:6px">${x.how}</div>${video(x)}` : ''}<div class="altb"><button class="btn ghost sm" data-a="altprev" data-k="${esc(a.id)}">${open ? 'Hide' : '▶ Watch how'}</button><button class="btn sm" data-a="useswap" data-k="${esc(a.id)}">Use this</button></div></div>`; }).join('')
        : `<div class="card small">There's no safe swap for this one in your plan. That's okay 💗</div>`;
      if (pos < lastMain) b += `<div class="alt"><div class="altt"><b>Or do it later</b></div><div class="small">Do the next one first. This one moves to the end of the main part, so you can come back when it's free.</div><div class="altb"><button class="btn ghost sm" data-a="later">⏭ Do it later</button></div></div>`;
    } else {
      const nd = list.filter(x => stat(s, x.id) !== 'todo').length, ic = { done: '✓', skipped: '↷', todo: '' };
      b = `<h2>All exercises 📋</h2><div class="mute small">${Number(nd)} of ${list.length} done. Machine taken? Tap another one to do it first, then come back.</div>`
        + list.map((x, i) => { const st = stat(s, x.id), c = i === pos && ui.view === 'ex'; return `${!i || list[i - 1].block !== x.block ? `<div class="grp">${x.block}</div>` : ''}<button class="ovrow ${st} ${c ? 'cur' : ''}" data-a="jump" data-k="${i}"><i>${c ? '▶' : ic[st]}</i><span class="ln"><b>${esc(E(x.id).name)}</b>${x.id !== x.orig ? `<span class="small mute">instead of ${esc(E(x.orig).name.toLowerCase())}</span>` : ''}</span><span class="small mute">${st === 'skipped' ? 'skipped' : st === 'done' ? Number(okSets(s, x.id).length) + '/' + Number(s.log[x.id].sets.length) + ' sets' : c ? 'now' : ''}</span></button>`; }).join('');
    }
  }
  return `<div class="sheet ${isNew ? 'anew' : ''}" data-a="closesheet"><div data-stop>${b}<div style="height:16px"></div><button class="btn ${k === 'setup' ? 'ghost' : ''}" data-a="closesheet">${k === 'intro' ? 'Got it' : 'Close'}</button></div></div>`;
}
/* what she did on one day: every exercise with kg × reps, skipped, pain answer and swim */
function setsTxt(e, ok) {
  if (e.kind === 'timed') return e.mins ? e.mins + ' min ✓' : `${ok.length} × ${e.secs} s`;
  if (!hasWeight(e)) return ok.map(x => Number(x.r)).join(', ') + ' reps';
  const g = []; ok.forEach(x => { const l = g[g.length - 1]; l && l.w === x.w ? l.r.push(x.r) : g.push({ w: x.w, r: [x.r] }); });
  return g.map(x => `${fmt(x.w)} kg × ${x.r.map(Number).join(', ')}`).join(' · ');
}
function vDay(d) {
  const ss = done().filter(x => x.date === d), swam = S.swims.includes(d), PN = { none: 'None', mild: 'Mild', bad: 'Bad' };
  let b = `<h2>${esc(DAYN[parse(d).getDay()])} ${esc(shortDate(d))} 📖</h2>`;
  if (!ss.length) b += `<div class="mute">No workout logged this day.</div>`;
  ss.forEach(s => {
    b += `<div class="mute small" style="margin-top:4px">Day ${Number(s.day)} · ${P.days[s.day] ? esc(P.days[s.day].name) : ''}</div><div class="daysum">` + sessIds(s).map(it => {
      const e = E(it.id), L = s.log && s.log[it.id], ok = okSets(s, it.id);
      const res = L && L.skipped ? '<em>skipped</em>' : ok.length ? setsTxt(e, ok) : '<em>not logged</em>';
      return `<div class="drow ${ok.length ? '' : 'off'}"><span>${esc(e.name)}${it.id !== it.orig ? ` <small>(swap)</small>` : ''}</span><span>${res}</span></div>`;
    }).join('') + `</div><div class="small" style="margin-top:8px">Arm or back pain: <b>${esc(PN[s.pain] || 'not answered')}</b></div>`;
  });
  return b + `<div style="height:10px"></div><button class="btn ghost sm" data-a="swimday" data-k="${esc(d)}">${swam ? '🏊 Swam this day ✓ (tap to undo)' : '🏊 I swam this day too'}</button>`;
}
function vRest() {
  if (ui.view !== 'ex' || ui.restEnd < Date.now()) return '';
  return `<div class="rest"><span>Rest</span><span class="t" id="rt">${Math.ceil((ui.restEnd - Date.now()) / 1000)}</span><button data-a="rest+">+15</button><button data-a="rest0" aria-label="Skip rest">✕</button></div>`;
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
    if (late < 10 * 60e3) { buzz([200, 100, 200]); toast('Ready for the next set 💪', 'ready'); }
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
  go(k) { ui.view = k; ui.sheet = null; ui.video = false; },
  start(k) {
    if (!S.start) S.start = todayStr();
    S.sessions.push({ id: Date.now(), date: todayStr(), day: +k, done: false, pos: 0, log: {}, swaps: {} });
    save(); ui.view = 'ex'; ui.sheet = S.seen ? null : 'intro'; S.seen = true; save(); takeLock();
  },
  cont() { const s = active(); ui.view = s && s.fin ? 'finish' : 'ex'; takeLock(); },
  discard() { if (confirm('Discard this workout? Nothing from it will be saved.')) { S.sessions = S.sessions.filter(s => s.done); setRest(0); save(); } },
  swimday(k) { const i = S.swims.indexOf(k); i < 0 ? S.swims.push(k) : S.swims.splice(i, 1); save(); buzz(15); },
  swim() { const t = todayStr(), i = S.swims.indexOf(t); i < 0 ? S.swims.push(t) : S.swims.splice(i, 1); save(); buzz(15); },
  sheet(k) { ui.sheet = k; },
  closesheet() { ui.sheet = null; },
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
  skip() { const { s, it } = cur(); s.log[it.id].skipped = true; save(); toast('Skipped. No problem.'); A.next(); },
  unskip() { const { s, it } = cur(); s.log[it.id].skipped = false; save(); },
  how(k) { ui.how = k; ui.sheet = 'how'; },
  day(k) { ui.day = k; ui.sheet = 'day'; },
  altprev(k) { ui.altPrev = ui.altPrev === k ? null : k; },
  // swaps are for this session only; each exercise keeps its own log, so undo/redo never mixes numbers
  useswap(k) { const { s, it } = cur(); if (!E(k)) return; s.swaps = s.swaps || {}; s.swaps[it.orig] = k; ui.sheet = null; ui.altPrev = null; ui.video = false; save(); toast('Swapped for today 💗'); scrollTo(0, 0); },
  unswap() { const { s, it } = cur(); if (s.swaps) delete s.swaps[it.orig]; ui.video = false; save(); toast('Back to ' + E(it.orig).name.toLowerCase()); },
  later() { const { s, it } = cur(); s.later = (s.later || []).filter(x => x !== it.orig).concat(it.orig); ui.sheet = null; ui.video = false; setRest(0); save(); toast('Moved to later. Back to it soon 💗'); scrollTo(0, 0); },
  jump(k) { const s = active(); if (!s) return; s.pos = Math.max(0, Math.min(+k, items(s).length - 1)); s.fin = false; ui.view = 'ex'; ui.sheet = null; ui.video = false; save(); scrollTo(0, 0); },
  savesetup() {
    const { it } = cur(), v = (document.getElementById('setupin').value || '').trim().slice(0, 80);
    S.notes = S.notes || {}; v ? S.notes[it.id] = v : delete S.notes[it.id]; ui.sheet = null; save(); toast(v ? 'Saved. It will be here next time 💗' : 'Setup note cleared');
  },
  bodysave() {
    const num = x => parseFloat(String(x || '').replace(',', '.')), kg = num(ui.bkg), w = num(ui.bwaist);
    if (!(kg >= 25 && kg <= 300)) { toast('Type your weight in kg first 💗'); return; }
    const d = todayStr(), entry = { d, kg: Math.round(kg * 10) / 10 };
    if (w >= 30 && w <= 250) entry.waist = Math.round(w * 10) / 10;
    S.body = (S.body || []).filter(x => x && x.d !== d).concat(entry).sort((a, b) => a.d < b.d ? -1 : 1);
    ui.bkg = ui.bwaist = ''; save(); toast('Noted 💗');
  },
  bodyundo() { const B = S.body || []; if (B.length && confirm('Remove the ' + shortDate(B[B.length - 1].d) + ' check-in?')) { B.pop(); save(); } },
  next() {
    const { s, list } = cur(); ui.video = false; setRest(0);
    if ((s.pos || 0) >= list.length - 1) { ui.view = 'finish'; s.fin = true; } else s.pos = (s.pos || 0) + 1;
    save(); scrollTo(0, 0);
  },
  back() { const s = active(); if (s) s.fin = false; ui.view = 'ex'; save(); },
  pain(k) { active().pain = k; save(); },
  // Finishing only flips done=true on the session; nothing else in S is touched. A copy of S from just before is kept on the phone.
  save() {
    const s = active(); ui.view = 'home'; if (!s) return;
    try { localStorage.setItem(KEY + '.prev', JSON.stringify(S)); } catch (e) {}
    s.done = true; delete s.fin; setRest(0); save(); toast('Saved 💗 Well done!', 'ready'); buzz([30, 40, 30]); confetti(); releaseLock();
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
    r.onload = () => { try { const d = cleanSnap(JSON.parse(r.result)); if (!d) throw 0; S = d; save(); ui.sheet = null; render(); toast('Restored'); } catch (e) { toast('That file did not work'); } };
    r.readAsText(f);
  }
};
$app.addEventListener('click', ev => {
  let t = ev.target.closest('[data-a]'); if (!t) return;
  const a = t.dataset.a;
  if (a === 'closesheet' && t.classList.contains('sheet') && ev.target.closest('[data-stop]')) return;
  if (a === 'type' || a === 'import' || a === 'code' || a === 'draft' || a === 'bkg' || a === 'bwaist') return;
  if (A[a]) { A[a](t.dataset.k, t); render(); }
});
$app.addEventListener('change', ev => { const t = ev.target.closest('[data-a]'); if (!t) return; if (t.dataset.a === 'type') { A.type(null, t); render(); } else if (t.dataset.a === 'import') A.import(null, t); });
$app.addEventListener('input', ev => {
  const t = ev.target, a = t.dataset && t.dataset.a;
  if (a === 'code') ui.code = t.value; else if (a === 'draft') ui.draft = t.value;
  else if (a === 'bkg') ui.bkg = t.value; else if (a === 'bwaist') ui.bwaist = t.value;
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
