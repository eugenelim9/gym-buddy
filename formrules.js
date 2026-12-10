/* Form check rules (pure: no DOM, no camera, no network). Loaded only by formcheck.js, which only loads when
   Form check is switched on AND she taps "Check form". Tested with synthetic fixtures in tests/fixtures/form/.
   Input: clip = {frames: [{t: seconds, lm: [[x, y, visibility] x 33]}]} in PIXELS (aspect ratio already applied),
   landmark order = MediaPipe Pose (11/12 shoulder, 23/24 hip, 25/26 knee, 27/28 ankle).
   Output: {ok: true, reps: [...], summary} or {ok: false, why: 'short' | 'unseen' | 'noreps'}. It never invents a number:
   if the body is not clearly visible, or no full rep is found, there is no score.
   THRESHOLDS ARE ENGINEERING GUESSES (see docs/form-check-design.md, open question 2): have a physio/coach check them. */
(() => {
'use strict';
const EX = ['boxsquat', 'bridge'];
const FLAGS = { boxsquat: ['shallow', 'fast_down', 'no_lockout'], bridge: ['hips_low', 'overarch', 'short_hold'] };
const T = {
  minVis: 0.5,        // landmark visibility needed to use a frame
  minSeen: 0.6,       // share of frames where the body must be visible
  minFrames: 10, minSecs: 2,
  sq: { swing: 25, minDrop: 30, shallow: 105, fastDown: 1.0, lockout: 160, target: 90 },
  br: { swing: 12, hipsLow: -20, overarch: 15, hold: 1.5, band: 8 }
};
const SIDES = [[11, 23, 25, 27], [12, 24, 26, 28]]; // shoulder, hip, knee, ankle (left, right)

const ang = (a, b, c) => { // angle at b, degrees
  const ux = a[0] - b[0], uy = a[1] - b[1], vx = c[0] - b[0], vy = c[1] - b[1];
  const d = Math.hypot(ux, uy) * Math.hypot(vx, vy); if (!d) return NaN;
  return Math.acos(Math.max(-1, Math.min(1, (ux * vx + uy * vy) / d))) * 180 / Math.PI;
};
// hip extension for the bridge: 0 = shoulder-hip-knee straight, negative = hips below the line (towards the floor), positive = past straight
const hipExt = (sh, hip, kn) => {
  const th = ang(sh, hip, kn); if (!isFinite(th)) return NaN;
  const dx = kn[0] - sh[0], yLine = Math.abs(dx) < 1e-6 ? hip[1] : sh[1] + (kn[1] - sh[1]) * (hip[0] - sh[0]) / dx;
  return hip[1] > yLine ? -(180 - th) : (180 - th);
};
const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const r1 = x => x == null ? null : Math.round(x * 10) / 10;

/* pick the side facing the camera, keep frames where it is clearly visible, and smooth the angle a little */
function track(clip, fn) {
  const F = (clip && Array.isArray(clip.frames) ? clip.frames : []).filter(f => f && isFinite(f.t));
  if (F.length < T.minFrames || F[F.length - 1].t - F[0].t < T.minSecs) return { why: 'short' };
  const vis = (f, s) => Array.isArray(f.lm) && f.lm.length >= 29 ? Math.min(...SIDES[s].map(i => (f.lm[i] && isFinite(f.lm[i][2])) ? f.lm[i][2] : 0)) : 0;
  const score = s => F.reduce((n, f) => n + vis(f, s), 0), side = score(1) > score(0) ? 1 : 0;
  const ok = F.filter(f => vis(f, side) >= T.minVis);
  if (ok.length < T.minFrames || ok.length < F.length * T.minSeen) return { why: 'unseen' };
  const raw = ok.map(f => { const [s, h, k, a] = SIDES[side].map(i => f.lm[i]); return { t: f.t, v: fn(s, h, k, a) }; }).filter(p => isFinite(p.v));
  if (raw.length < T.minFrames) return { why: 'unseen' };
  const pts = raw.map((p, i) => { const w = raw.slice(Math.max(0, i - 1), i + 2); return { t: p.t, v: w.reduce((n, q) => n + q.v, 0) / w.length }; });
  return { pts, side };
}
/* zig-zag: alternating peaks and valleys, each at least `swing` degrees from the one before */
function turns(pts, swing) {
  const out = []; let hi = 0, lo = 0, dir = 0;
  for (let i = 1; i < pts.length; i++) {
    const v = pts[i].v;
    if (dir === 0) {
      if (v > pts[hi].v) hi = i; if (v < pts[lo].v) lo = i;
      if (pts[hi].v - v >= swing && hi < i) { out.push({ k: 'P', i: hi }); dir = -1; lo = i; }
      else if (v - pts[lo].v >= swing && lo < i) { out.push({ k: 'V', i: lo }); dir = 1; hi = i; }
    } else if (dir < 0) {
      if (v < pts[lo].v) lo = i; else if (v - pts[lo].v >= swing) { out.push({ k: 'V', i: lo }); dir = 1; hi = i; }
    } else if (v > pts[hi].v) hi = i; else if (pts[hi].v - v >= swing) { out.push({ k: 'P', i: hi }); dir = -1; lo = i; }
  }
  if (dir > 0) out.push({ k: 'P', i: hi }); else if (dir < 0) out.push({ k: 'V', i: lo });
  return out;
}

function squat(clip) {
  const tr = track(clip, (s, h, k, a) => ang(h, k, a)); if (!tr.pts) return { ok: false, why: tr.why };
  const P = tr.pts, Z = turns(P, T.sq.swing), q = T.sq, reps = [];
  for (let j = 1; j + 1 < Z.length; j++) {
    if (Z[j].k !== 'V' || Z[j - 1].k !== 'P' || Z[j + 1].k !== 'P') continue;
    const top = P[Z[j - 1].i].v, bot = P[Z[j].i].v, up = P[Z[j + 1].i].v;
    if (top - bot < q.minDrop) continue;
    // time going down: from leaving the top (within 8 deg) until first reaching the bottom (within 5 deg)
    let a = Z[j - 1].i, b = Z[j].i;
    for (let i = Z[j - 1].i; i <= Z[j].i; i++) if (P[i].v >= top - 8) a = i;
    for (let i = a; i <= Z[j].i; i++) if (P[i].v <= bot + 5) { b = i; break; }
    const downS = Math.max(0, P[b].t - P[a].t);
    const flags = [];
    if (bot > q.shallow) flags.push('shallow');
    if (downS < q.fastDown) flags.push('fast_down');
    if (up < q.lockout) flags.push('no_lockout');
    const depth = Math.max(0, Math.min(100, Math.round((top - bot) / Math.max(1, top - q.target) * 100)));
    reps.push({ flags, bottom: Math.round(bot), top: Math.round(up), depth, downS: r1(downS), holdS: null });
  }
  return finish('boxsquat', reps, { depth: median(reps.map(r => r.depth)), downS: r1(median(reps.map(r => r.downS))), holdS: null });
}

function bridge(clip) {
  const tr = track(clip, (s, h, k) => hipExt(s, h, k)); if (!tr.pts) return { ok: false, why: tr.why };
  const P = tr.pts, Z = turns(P, T.br.swing), q = T.br, reps = [];
  for (let j = 1; j + 1 < Z.length; j++) {
    if (Z[j].k !== 'P' || Z[j - 1].k !== 'V' || Z[j + 1].k !== 'V') continue;
    const pk = P[Z[j].i].v;
    let a = Z[j].i, b = Z[j].i; // how long the hips stay near the top
    while (a > Z[j - 1].i && P[a - 1].v >= pk - q.band) a--;
    while (b < Z[j + 1].i && P[b + 1].v >= pk - q.band) b++;
    const holdS = Math.max(0, P[b].t - P[a].t), flags = [];
    if (pk < q.hipsLow) flags.push('hips_low');
    if (pk > q.overarch) flags.push('overarch');
    if (holdS < q.hold) flags.push('short_hold');
    reps.push({ flags, ext: Math.round(pk), depth: null, downS: null, holdS: r1(holdS) });
  }
  return finish('bridge', reps, { depth: null, downS: null, holdS: r1(median(reps.map(r => r.holdS))) });
}

function finish(ex, reps, extra) {
  if (!reps.length) return { ok: false, why: 'noreps' };
  reps = reps.slice(0, 50);
  const flags = {};
  reps.forEach(r => r.flags.forEach(f => { flags[f] = (flags[f] || 0) + 1; }));
  const cues = Object.keys(flags).sort((a, b) => flags[b] - flags[a] || FLAGS[ex].indexOf(a) - FLAGS[ex].indexOf(b)).slice(0, 3);
  return { ok: true, ex, reps, cues, summary: Object.assign({ n: reps.length, clean: reps.filter(r => !r.flags.length).length, flags }, extra) };
}

function analyze(ex, clip) {
  if (ex === 'boxsquat') return squat(clip);
  if (ex === 'bridge') return bridge(clip);
  return { ok: false, why: 'unsupported' };
}
window.FORMRULES = { EX, FLAGS, T, analyze, _ang: ang, _hipExt: hipExt };
})();
