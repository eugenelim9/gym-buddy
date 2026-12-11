/* Form check: capture + on-device pose + result. Injected by app.js ONLY when Form check is on and she taps "Check form".
   Privacy: the clip is read from a local file input (record or choose), drawn into a <video> via an object URL,
   analysed frame by frame on this phone with MediaPipe Pose Landmarker (self-hosted under form/), then let go
   (URL revoked, video src cleared). Nothing but the per-rep numbers ever leaves this module, via bridge.save().
   No getUserMedia, no fetch/XHR of the clip, no upload. If the model cannot load or the body is not clearly
   visible, there is no score: the result says so and nothing is saved. */
(() => {
'use strict';
const MP = 'form/mp-1.3.0/', MAX_S = 15, STEP = 0.1;
let B = null, root = null, landmarker = null, loading = null, url = null, busy = false;
const esc = x => String(x == null ? '' : x).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const t = (...a) => B.t(...a);

function loadScript(src) {
  return new Promise((res, rej) => {
    if (document.querySelector(`script[src="${src}"]`)) return res();
    const s = document.createElement('script'); s.src = src; s.dataset.form = ''; s.onload = res; s.onerror = () => rej(new Error('load ' + src)); document.head.appendChild(s);
  });
}
async function getLandmarker() {
  if (landmarker) return landmarker;
  if (!loading) loading = (async () => {
    await loadScript('formrules.js');
    const V = await import('./' + MP + 'vision_bundle.mjs');
    const fs = await V.FilesetResolver.forVisionTasks(new URL(MP + 'wasm', location.href).href.replace(/\/$/, ''));
    const opts = d => ({ baseOptions: { modelAssetPath: new URL(MP + 'pose_landmarker_lite.task', location.href).href, delegate: d }, runningMode: 'VIDEO', numPoses: 1 });
    try { landmarker = await V.PoseLandmarker.createFromOptions(fs, opts('GPU')); }
    catch (e) { landmarker = await V.PoseLandmarker.createFromOptions(fs, opts('CPU')); }
    return landmarker;
  })().catch(e => { loading = null; throw e; });
  return loading;
}

function shell(body) {
  if (!root) { root = document.createElement('div'); root.className = 'fcx'; root.dataset.form = ''; root.setAttribute('role', 'dialog'); root.setAttribute('aria-modal', 'true'); document.body.appendChild(root); root.addEventListener('click', onClick); root.addEventListener('change', onChange); }
  root.innerHTML = `<div class="fcx-in">${body}<div class="fcx-disc small"><span class="xbadge">${t('fcBadge')}</span> ${t('fcBeta')} <span class="mute">${t('fcDisc')}</span></div><button class="btn ghost sm" data-fa="close">${t('close')}</button></div>`;
}
function intro(msg) {
  const name = B.exName();
  shell(`<h2>${esc(t('fcH', name))}</h2>${msg ? `<div class="fcx-msg">${msg}</div>` : ''}<div class="small">${t('fcHow')}</div>
  <div class="fcx-btns"><label class="btn sm">${t('fcRec')}<input type="file" accept="video/*" capture="environment" data-fa="file" hidden></label>
  <label class="btn ghost sm">${t('fcPick')}<input type="file" accept="video/*" data-fa="file" hidden></label></div><div class="small mute">${t('fcPrivacy')}</div>`);
}
function onClick(ev) { const el = ev.target.closest('[data-fa]'); if (!el) return; if (el.dataset.fa === 'close') close(); else if (el.dataset.fa === 'again') intro(); }
function onChange(ev) { const el = ev.target; if (el.dataset && el.dataset.fa === 'file' && el.files && el.files[0]) { const f = el.files[0]; el.value = ''; run(f); } }

function letGo(v) { try { if (v) { v.pause(); v.removeAttribute('src'); v.load(); } } catch (e) {} if (url) { URL.revokeObjectURL(url); url = null; } }

const BONES = [[11, 13], [13, 15], [12, 14], [14, 16], [11, 12], [11, 23], [12, 24], [23, 24], [23, 25], [25, 27], [24, 26], [26, 28], [27, 29], [28, 30]];
function draw(cv, v, lm) {
  const g = cv.getContext('2d'); g.drawImage(v, 0, 0, cv.width, cv.height);
  if (!lm) return; g.strokeStyle = '#FF6B8B'; g.lineWidth = Math.max(2, cv.width / 120); g.fillStyle = '#fff';
  for (const [a, b] of BONES) { const p = lm[a], q = lm[b]; if (p && q && (p.visibility || 0) > 0.5 && (q.visibility || 0) > 0.5) { g.beginPath(); g.moveTo(p.x * cv.width, p.y * cv.height); g.lineTo(q.x * cv.width, q.y * cv.height); g.stroke(); } }
}
const seek = (v, s) => new Promise((res, rej) => { const to = setTimeout(() => rej(new Error('seek')), 4000); v.addEventListener('seeked', () => { clearTimeout(to); res(); }, { once: true }); v.currentTime = s; });

async function run(file) {
  if (busy) return; busy = true;
  const ex = B.ex;
  shell(`<h2>${esc(t('fcH', B.exName()))}</h2><div class="fcx-stage"><canvas class="fcx-cv" width="320" height="240"></canvas></div><div class="fcx-msg" id="fcx-st">${t('fcLoading')}</div>`);
  const cv = root.querySelector('.fcx-cv'), st = root.querySelector('#fcx-st');
  const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto';
  let res = null;
  try {
    url = URL.createObjectURL(file); v.src = url;
    try { await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error('video')); setTimeout(() => no(new Error('video timeout')), 15000); }); }
    catch (e) { busy = false; letGo(v); intro(t('fcWhy.video')); return; }
    const W = v.videoWidth || 320, H = v.videoHeight || 240, sc = Math.min(1, 480 / Math.max(W, H));
    cv.width = Math.round(W * sc); cv.height = Math.round(H * sc);
    let lmk;
    try { lmk = await getLandmarker(); } catch (e) { busy = false; letGo(v); intro(t('fcLoadFail')); return; }
    const dur = Math.min(MAX_S, isFinite(v.duration) ? v.duration : MAX_S), frames = [];
    for (let s = 0, k = 0; s <= dur; s += STEP, k++) {
      await seek(v, Math.min(s, Math.max(0, v.duration - 0.01)));
      const r = lmk.detectForVideo(v, Math.round(s * 1000) + 1), lm = r && r.landmarks && r.landmarks[0];
      draw(cv, v, lm);
      // pixels, so the angles are true angles whatever the clip's shape
      frames.push({ t: Math.round(s * 1000) / 1000, lm: lm ? lm.map(p => [p.x * W, p.y * H, p.visibility == null ? 0 : p.visibility]) : [] });
      if (k % 5 === 0) st.textContent = t('fcWorking', Math.min(100, Math.round(s / dur * 100)));
    }
    res = window.FORMRULES.analyze(ex, { frames });
  } catch (e) { res = { ok: false, why: 'unseen' }; }
  finally { letGo(v); busy = false; }
  show(ex, res);
}

function show(ex, r) {
  if (!r || !r.ok) { intro(t('fcWhy.' + (r && ['short', 'unseen', 'noreps', 'video'].includes(r.why) ? r.why : 'unseen'))); return; }
  const S = r.summary, row = { id: Date.now(), ex, n: S.n, clean: S.clean, depth: S.depth, downS: S.downS, holdS: S.holdS, flags: S.flags };
  const saved = B.save(row);
  const lines = r.reps.map((p, i) => `<li><b>${t('fcRep', i + 1)}</b> · ${p.flags.length ? `<span class="fcx-w">${t('fcWatch')} ${p.flags.map(f => t('ff.' + f)).join(t('sep'))}</span>` : t('fcOk')}</li>`).join('');
  const nums = [S.depth != null ? t('fcDepth', S.depth) : '', S.downS != null ? t('fcDown', S.downS) : '', S.holdS != null ? t('fcHold', S.holdS) : ''].filter(Boolean).join(' · ');
  shell(`<h2>${esc(t('fcH', B.exName()))}</h2><div class="fcx-msg"><b>${t('fcRes', S.clean, S.n)}</b>${nums ? `<div class="small mute">${nums}</div>` : ''}</div>
  <ul class="clean fcx-reps">${lines}</ul>${r.cues.length ? `<div class="cue">${r.cues.map(c => t('fc.' + c)).join(' ')}</div>` : `<div class="small">${t('fcNone')}</div>`}
  ${saved ? `<div class="small mute">${t('fcSaved')}</div>` : ''}<div class="fcx-btns"><button class="btn ghost sm" data-fa="again">${t('fcAgain')}</button></div>`);
}

function close() { if (root) { root.remove(); root = null; } busy = false; B && B.closed && B.closed(); }
window.GBFormCheck = { open(bridge) { B = bridge; intro(); }, close, _show: show };
})();
