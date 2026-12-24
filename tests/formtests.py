"""Form check (opt-in, experimental) regression checks 25-30. Mixed into Suite in run.py.
Design: docs/form-check-design.md. All form-check UI carries [data-form]; with the switch OFF there must be none."""
import base64, json, os, re, time, urllib.request

SHOTS = os.environ.get("GB_SHOTS") or os.path.join(os.environ.get("TMPDIR") or os.environ.get("TEMP") or ".", "gb-form-shots")
FORM_IDS = ["boxsquat", "bridge"]
GUM_STUB = ("window.__gum=0;try{if(navigator.mediaDevices){navigator.mediaDevices.getUserMedia=function(){window.__gum++;"
            "return Promise.reject(new Error('stub'))}}}catch(e){}")
# fake Supabase for pull(): remote snapshot comes from localStorage 'test.remote'; pushes are counted, never sent
FETCH_STUB = r"""(()=>{const of=window.fetch;window.__push=0;window.fetch=function(u,o){u=String(u);
 if(/supabase\.co/.test(u)){if(/snapshots\?select=data/.test(u)){const r=localStorage.getItem('test.remote');
   return Promise.resolve(new Response(r?JSON.stringify([{data:JSON.parse(r)}]):'[]',{status:200}))}
  if(/snapshots\?on_conflict/.test(u)){window.__push++;const b=String(o&&o.body||'');window.__pushMax=Math.max(window.__pushMax||0,b.length);if(/blob:|data:video|video\//.test(b))window.__pushVideo=1;return Promise.resolve(new Response('',{status:201}))}
  return Promise.resolve(new Response('[]',{status:200}))}
 return of.apply(this,arguments)}})()"""
JS_FORMDOM = r"""(async()=>({n:document.querySelectorAll('[data-form]').length,
  scripts:[...document.scripts].map(s=>s.src).filter(s=>/form(check|rules)/.test(s)),
  res:performance.getEntriesByType('resource').map(e=>e.name).filter(u=>/\/form\/|formcheck|formrules|\.task|\.wasm/.test(u)),
  gum:window.__gum||0, cache:('caches' in window)?await caches.has('gb-form-v1'):false}))()"""
BANNED_FORM_WORDS = r"good form|perfect|safe form|correct form|动作标准|完美|标准动作"


class FormChecks:
    # ---------- helpers ----------
    def fseed(self, P, form=None, sessions=None, **kw):
        S = {"start": "2026-10-19", "plan": [1, 3, 5], "sessions": sessions or [], "swims": [], "seen": True}
        if form is not None:
            S["form"] = form
        S.update(kw)
        return S

    def flog(self, ex, n, clean, day, i, **kw):
        r = {"id": 1765000000000 + i * 1000, "d": f"2026-11-{day:02d}", "ex": ex, "n": n, "clean": clean,
             "depth": 90 if ex == "boxsquat" else None, "downS": 1.5 if ex == "boxsquat" else None,
             "holdS": 2.1 if ex == "bridge" else None, "flags": {}}
        r.update(kw)
        return r

    def stubs(self, fetch=False):
        ids = [self.page.call("Page.addScriptToEvaluateOnNewDocument", source=GUM_STUB)["identifier"]]
        if fetch:
            ids.append(self.page.call("Page.addScriptToEvaluateOnNewDocument", source=FETCH_STUB)["identifier"])
        return ids

    def unstub(self, ids):
        for i in ids:
            self.page.call("Page.removeScriptToEvaluateOnNewDocument", identifier=i)

    def formdom(self):
        return self.ev(JS_FORMDOM)

    def shot(self, name):
        os.makedirs(SHOTS, exist_ok=True)
        p = os.path.join(SHOTS, name + ".png")
        with open(p, "wb") as f:
            f.write(base64.b64decode(self.page.call("Page.captureScreenshot", format="png")["data"]))
        return p.replace("\\", "/")

    def open_settings(self):
        self.click(".foot [data-a=sheet][data-k=settings]"); self.sleep(0.35)

    def walk_ids(self, P, day):
        return P["warmup"] + P["days"][str(day)]["main"] + P["finisher"]

    # ---------- 25 rules (pure, fixtures) ----------
    def c_formrules(self):
        P = self.prog(); probs = []
        self.ev("new Promise(r=>{const s=document.createElement('script');s.src='formrules.js';s.onload=r;s.onerror=r;document.head.appendChild(s)})")
        R = self.ev("window.FORMRULES&&{EX:FORMRULES.EX,FLAGS:FORMRULES.FLAGS}")
        if not R:
            return False, ["formrules.js missing or did not define window.FORMRULES"]
        for i in R["EX"]:
            if i not in P["ex"]:
                probs.append(f"FORM_EX id {i} is not an exercise in program.js")
        for i in ("sideplank", "deadbug", "abduction", "adduction", "revpec", "chestpress", "pulldown", "bike"):
            if i in R["EX"]:
                probs.append(f"{i} must not be form-checkable (design table: excluded)")
        app = self.fetch_text("app.js")
        m = re.search(r"FORM_EX\s*=\s*(\[[^\]]*\])", app)
        if not m or json.loads(m.group(1).replace("'", '"')) != R["EX"]:
            probs.append(f"app.js FORM_EX {m and m.group(1)} != formrules EX {R['EX']}")
        m = re.search(r"FORM_FLAGS\s*=\s*(\{[^;]*\});", app)
        try:
            ff = json.loads(re.sub(r"(\w+):", r'"\1":', m.group(1)).replace("'", '"')) if m else None
        except Exception:  # noqa
            ff = None
        if ff != R["FLAGS"]:
            probs.append(f"app.js FORM_FLAGS {ff} != formrules FLAGS {R['FLAGS']}")
        names = json.loads(self.fetch_text("tests/fixtures/form/index.json"))
        out = []
        for n in names:
            fx = json.loads(self.fetch_text(f"tests/fixtures/form/{n}.json"))
            got = self.ev(f"(()=>{{const r=FORMRULES.analyze({json.dumps(fx['ex'])},{json.dumps(fx['clip'])});"
                          "return r.ok?{ok:true,n:r.summary.n,clean:r.summary.clean,flags:r.summary.flags,cues:r.cues.length}:{ok:false,why:r.why}})()")
            cues = got.pop("cues", None)
            if got != fx["expect"]:
                probs.append(f"{n}: expected {fx['expect']} got {got}")
            if got.get("ok") and not (0 <= cues <= 3):
                probs.append(f"{n}: {cues} cues (max 3)")
            out.append(f"{n}: {got}")
        # never a score without reps: empty / junk input gives no result
        junk = self.ev("[FORMRULES.analyze('boxsquat',{frames:[]}),FORMRULES.analyze('bridge',null),FORMRULES.analyze('legpress',{frames:[]})].map(r=>r.ok)")
        if any(junk):
            probs.append(f"junk input produced a result: {junk}")
        bad = self.ev("(()=>{const o=[];for(const L of ['en','zh'])for(const k of Object.keys(I18N[L]))if(/^(f[cf]|set)/.test(k)){const v=I18N[L][k],x=typeof v==='function'?String(v(1,2,'d')):String(v);if(new RegExp(%s,'i').test(x))o.push(L+':'+k)}return o})()" % json.dumps(BANNED_FORM_WORDS))
        if bad:
            probs.append(f"certification wording in form strings: {bad}")
        # wiring: model never precached, own cache survives app updates, CSP allows on-device wasm + local clip only
        sw, html = self.fetch_text("sw.js"), self.fetch_text("index.html")
        files = re.search(r"FILES\s*=\s*(\[[^\]]*\])", sw)
        if not files or re.search(r"form|\.wasm|\.task", files.group(1)):
            probs.append("sw.js FILES must not precache form check files")
        if "!x.startsWith('gb-form-')" not in sw or "gb-form-v1" not in sw:
            probs.append("sw.js activate must keep the gb-form-v1 cache")
        csp = re.search(r'Content-Security-Policy" content="([^"]*)"', html).group(1)
        for need in ("script-src 'self' 'wasm-unsafe-eval'", "media-src 'self' blob:", "connect-src 'self' https://rooxfcjctybotrochvrp.supabase.co"):
            if need not in csp:
                probs.append(f"CSP lacks {need!r}")
        if re.search(r"script-src[^;]*'unsafe-eval'|script-src[^;]*'unsafe-inline'|script-src[^;]*https?:", csp):
            probs.append("CSP script-src loosened beyond wasm-unsafe-eval")
        for f in ("vision_bundle.mjs", "wasm/vision_wasm_internal.js", "wasm/vision_wasm_internal.wasm", "pose_landmarker_lite.task", "LICENSE"):
            try:
                urllib.request.urlopen(self.base + "form/mp-1.3.0/" + f, timeout=10).read(1)
            except Exception as e:  # noqa
                probs.append(f"vendored form/mp-1.3.0/{f} not served: {e}")
        return not probs, probs[:10] or [f"{len(names)} fixtures match"] + out

    # ---------- 26 OFF = nothing ----------
    def c_form_off(self):
        P = self.prog(); probs, n = [], 0
        ids = self.stubs()
        legacy = self.fseed(P)  # no `form` at all (older install / backup)
        off_log = self.fseed(P, form={"on": False, "log": [self.flog("boxsquat", 5, 4, 1, 1)]})
        try:
            for tag, S in (("legacy", legacy), ("off+log", off_log)):
                for vp in ((360, 640), (390, 844)):
                    self.boot(vp, S)
                    def look(where):
                        nonlocal n
                        n += 1; d = self.formdom()
                        if d["n"] or d["scripts"] or d["res"] or d["gum"] or d["cache"]:
                            probs.append(f"{tag} {vp} {where}: {d}")
                    look("home")
                    self.open_settings(); look("settings sheet")
                    sw = self.ev("(()=>{const s=document.querySelector('.sheet [role=switch]');return s&&s.getAttribute('aria-checked')})()")
                    if sw != "false":
                        probs.append(f"{tag} {vp}: switch aria-checked {sw!r}, expected 'false'")
                    self.close_sheet()
                    self.click(".nav [data-a=go][data-k=progress]"); self.settle(); look("progress")
                    for day in (1, 2):
                        self.boot(vp, S); self.start_day(day)
                        for i, eid in enumerate(self.walk_ids(P, day)):
                            if eid in FORM_IDS:
                                look(f"Day {day} {eid}")
                            self.click(".bar [data-a=next]"); self.sleep(0.05)
            # switch on then off again: everything goes away, cache deleted
            self.boot((390, 844), legacy); self.open_settings()
            self.click(".sheet [role=switch]"); self.sleep(0.2)
            on = self.state().get("form", {}).get("on")
            self.ev("caches.open('gb-form-v1').then(c=>c.put('form/x',new Response('x')))"); self.sleep(0.2)
            self.click(".sheet [role=switch]"); self.sleep(0.4)
            st = self.state().get("form", {})
            self.close_sheet(); d = self.formdom()
            if on is not True or st.get("on") is not False:
                probs.append(f"toggle on/off did not persist: on={on} then {st.get('on')}")
            if d["n"] or d["cache"]:
                probs.append(f"after switching off: {d}")
            n += 1
        finally:
            self.unstub(ids)
        return not probs, probs[:10] or [f"{n} screens with Form check OFF (legacy snapshot + off-with-history, 360x640 + 390x844): "
                                         "0 [data-form] nodes, no formcheck/formrules script, no /form/ request, getUserMedia calls 0, no gb-form-v1 cache; on->off clears DOM and cache"]

    # ---------- 27 settings sheet ----------
    def c_settings(self, lang="en"):
        P = self.prog(); probs, shots, n = [], [], 0
        zh = lang == "zh"
        badge_t, beta_t = ("实验性功能", "测试版") if zh else ("Experimental", "Beta")
        for vp in ((360, 640), (390, 844), (412, 915)):
            tg = f"{vp[0]}x{vp[1]}"
            self.boot(vp, self.fseed(P, lang=lang))
            g = self.ev("(()=>{const g=document.querySelector('.foot [data-a=sheet][data-k=settings]');return g&&{svg:!!g.querySelector('svg'),txt:g.textContent.trim(),aria:g.getAttribute('aria-label')}})()")
            if not g or not g["svg"] or g["txt"] or not g["aria"]:
                probs.append(f"{tg} home gear: {g} (want inline svg, no text/emoji, aria-label)")
            self.click(".nav [data-a=go][data-k=progress]"); self.settle()
            if not self.has(".foot [data-a=sheet][data-k=settings] svg"):
                probs.append(f"{tg}: no gear on Progress")
            self.click(".nav [data-a=go][data-k=home]"); self.settle()
            self.open_settings()
            under = self.ev("[...document.getAnimations()].filter(a=>{const t=a.effect&&a.effect.target;return t&&!t.closest('.sheet')&&!t.closest('.floaties')}).length")
            if under:
                probs.append(f"{tg}: opening settings animates the screen underneath ({under}) - modal flash")
            for state in ("off", "on"):
                n += 1
                m = self.fitm()
                if m["sh"] > m["ih"] or m["bsh"] > m["ih"]:
                    probs.append(f"{tg} settings {state}: page scrolls ({m['sh']} > {m['ih']})")
                if not m["sheet"] or m["top"] < -0.5 or m["bottom"] > m["ih"] + 0.5:
                    probs.append(f"{tg} settings {state}: sheet off screen {m}")
                s = self.ev("""(()=>{const sh=document.querySelector('.sheet'),w=document.querySelector('.sheet [role=switch]');if(!w)return null;const r=w.getBoundingClientRect(),z=parseFloat(getComputedStyle(document.getElementById('app')).zoom)||1;
                  return {cls:sh.className,aria:w.getAttribute('aria-checked'),tag:w.tagName,w:r.width,h:r.height,txt:document.querySelector('.sheet>div').innerText,
                  blur:getComputedStyle(sh).backdropFilter||getComputedStyle(sh).webkitBackdropFilter||'',label:w.getAttribute('aria-labelledby')||w.getAttribute('aria-label')}})()""")
                if not s:
                    probs.append(f"{tg}: no role=switch in settings"); break
                if s["tag"] != "BUTTON" or not s["label"]:
                    probs.append(f"{tg}: switch must be a labelled <button role=switch> (got {s['tag']}, label {s['label']!r})")
                if s["w"] < 43.5 or s["h"] < 43.5:  # sub-pixel rounding from the counter-zoom
                    probs.append(f"{tg}: switch touch target {s['w']:.0f}x{s['h']:.0f} < 44px")
                if s["aria"] != ("true" if state == "on" else "false"):
                    probs.append(f"{tg}: aria-checked {s['aria']} while {state}")
                if badge_t not in s["txt"] or beta_t not in s["txt"]:
                    probs.append(f"{tg} {state}: experimental badge/explainer missing ({badge_t!r}/{beta_t!r})")
                if "blur" not in s["blur"]:
                    probs.append(f"{tg}: sheet backdrop not blurred ({s['blur']!r})")
                if state == "on" and not re.search(r"MB", s["txt"]):
                    probs.append(f"{tg}: ON shows no download size")
                if re.search(BANNED_FORM_WORDS, s["txt"], re.I):
                    probs.append(f"{tg}: banned certification wording in settings")
                if zh:
                    probs += self.leaks(f"{tg} settings {state}")
                if vp != (412, 915):
                    shots.append(self.shot(f"settings-{lang}-{tg}-{state}"))
                if state == "off":
                    y0 = self.ev("document.querySelector('.sheet [role=switch]').getBoundingClientRect().y")
                    self.ev("document.querySelector('.sheet [role=switch]').focus()")
                    self.page.call("Input.dispatchKeyEvent", type="keyDown", key=" ", code="Space", windowsVirtualKeyCode=32, text=" ")
                    self.page.call("Input.dispatchKeyEvent", type="keyUp", key=" ", code="Space", windowsVirtualKeyCode=32)
                    self.sleep(0.3)
                    y1 = self.ev("document.querySelector('.sheet [role=switch]').getBoundingClientRect().y")
                    if (self.state().get("form") or {}).get("on") is not True:
                        probs.append(f"{tg}: Space on the focused switch did not turn it on")
                    if abs(y1 - y0) > 0.5:
                        probs.append(f"{tg}: switch moved {y0}->{y1} when toggled (layout jump)")
                    if self.ev("document.activeElement&&document.activeElement.getAttribute('role')") != "switch":
                        probs.append(f"{tg}: focus lost after toggling (keyboard users)")
                    anims = self.ev("[...document.getAnimations()].filter(a=>a.playState==='running'&&!(a.effect&&a.effect.target&&a.effect.target.closest('.floaties,#toast'))).length")
                    if anims:
                        probs.append(f"{tg}: {anims} animations after toggling (flash)")
            self.page.reload(); self.sleep(0.3); self.settle()
            if (self.state().get("form") or {}).get("on") is not True:
                probs.append(f"{tg}: ON did not persist across reload")
        css = self.fetch_text("style.css")
        if not re.search(r"prefers-reduced-motion", css):
            probs.append("no prefers-reduced-motion rule")
        if re.search(r"data-k=\\?\"settings\\?\"[^`]*⚙", self.fetch_text("app.js")):
            probs.append("gear is an emoji")
        return not probs, probs[:10] or [f"{n} settings states x 3 phones: gear (svg) on Home+Progress, labelled button role=switch >=44px, "
                                         f"Space toggles + persists, aria-checked follows, '{badge_t}' + '{beta_t}' shown, blur backdrop, no page scroll, no underlying/after-toggle animation",
                                         "screenshots: " + ", ".join(shots)]

    # ---------- 28 ON: pill, layout, progress card ----------
    def c_form_on(self, lang="en"):
        P = self.prog(); probs, n = [], 0
        log = [self.flog("boxsquat", 5, k, k + 1, k, flags={"shallow": 5 - k} if k < 5 else {}) for k in range(1, 6)] + [self.flog("bridge", 4, 2, 9, 9, flags={"short_hold": 2})]
        S_on = self.fseed(P, form={"on": True, "log": log}, lang=lang)
        S_on["sessions"] = [self.mk(P, "2026-11-02", 2)]
        for vp in ((360, 640), (390, 844), (412, 915)):
            tg = f"{vp[0]}x{vp[1]}"
            for day in (1, 2):
                self.boot(vp, S_on); self.start_day(day)
                for eid in self.walk_ids(P, day):
                    self.settle(); n += 1
                    pill = self.has(".pills [data-a=formcheck][data-form]")
                    if pill != (eid in FORM_IDS):
                        probs.append(f"{tg} {eid}: Check-form pill shown={pill}")
                    m = self.fitm()
                    # only eligible screens change when ON (pill check above proves the rest are identical to OFF);
                    # week-8 Day 1 legpress/row already scroll at 360x640 with the feature OFF (pre-existing, reported separately)
                    if eid in FORM_IDS and m["sh"] > m["ih"]:
                        probs.append(f"{tg} {eid}: page scrolls with Form check on ({m['sh']}>{m['ih']})")
                    if pill:
                        o = self.ev("(()=>{const p=document.querySelector('.pills'),h=document.querySelector('.exhead');return [p.scrollWidth-p.clientWidth,h.scrollWidth-h.clientWidth]})()")
                        if max(o) > 1:
                            probs.append(f"{tg} {eid}: pills/exhead overflow {o}")
                        if self.has(".setrow [data-a=step]"):
                            sel = '.setrow [data-a=step][data-f=r][data-d="1"]'
                            b = self.snap(); self.click(sel, wait=False); self.sleep(0.1); a = self.snap()
                            if b["rows"] != a["rows"] or b["barY"] != a["barY"]:
                                probs.append(f"{tg} {eid}: +/- moved rows/bar with pill")
                    self.click(".bar [data-a=next]"); self.sleep(0.05)
            # Progress card from stored numbers only
            self.boot(vp, S_on); self.click(".nav [data-a=go][data-k=progress]"); self.settle()
            c = self.ev("(()=>{const c=document.querySelector('.fccard');return c&&{t:c.innerText,sp:c.querySelectorAll('svg.spark').length,form:c.hasAttribute('data-form')}})()")
            if not c:
                probs.append(f"{tg}: no form card on Progress while ON"); continue
            want = ["实验性", "不是医疗"] if lang == "zh" else ["Experimental", "not medical"]
            want += ["比最初 3 次检查的提示更少", "再检查"] if lang == "zh" else ["Fewer flags than your first 3 checks", "more check"]
            for w in want:
                if w not in c["t"]:
                    probs.append(f"{tg}: form card lacks {w!r}")
            if c["sp"] != 2 or not c["form"]:
                probs.append(f"{tg}: form card sparks {c['sp']} (want 2), data-form {c['form']}")
            if lang == "zh":
                probs += self.leaks(f"{tg} progress (form on)")
            if re.search(BANNED_FORM_WORDS, c["t"], re.I):
                probs.append(f"{tg}: banned certification wording on Progress")
        # OFF again: card gone, log kept
        S_off = dict(S_on, form={"on": False, "log": log})
        self.boot((390, 844), S_off); self.click(".nav [data-a=go][data-k=progress]"); self.settle()
        if self.has(".fccard") or len((self.state().get("form") or {}).get("log", [])) != len(log):
            probs.append("OFF: form card still shown or history lost")
        return not probs, probs[:12] or [f"{n} exercise screens x 3 phones with Form check ON: pill only on {FORM_IDS}, no scroll, no overflow, +/- still; "
                                         "Progress card: 2 sparklines, trend vs first 3 checks, 'need more checks' line, experimental + disclaimer; hidden when OFF, history kept"]

    # ---------- 32 week-8 Day 1 fits (4 sets), Form check OFF ----------
    def c_wk8_fit(self):
        P = self.prog(); probs, n = [], 0
        S = self.fseed(P, form={"on": False, "log": []})
        S["sessions"] = [self.mk(P, "2026-11-02", 2)]
        for vp in ((360, 640), (390, 844), (412, 915)):
            self.boot(vp, S); self.start_day(1)
            for eid in self.walk_ids(P, 1):
                self.settle(); n += 1
                m = self.fitm()
                if m["sh"] > m["ih"]:
                    probs.append(f"{vp[0]}x{vp[1]} {eid}: scrollHeight {m['sh']} > innerHeight {m['ih']}")
                self.click(".bar [data-a=next]"); self.sleep(0.05)
        return not probs, probs[:12] or [f"{n} week-8 Day 1 screens x 3 phones, Form check OFF: scrollHeight <= innerHeight"]

    # ---------- 29 data: clean, merge, backup ----------
    def c_form_data(self):
        P = self.prog(); probs = []
        good = self.flog("boxsquat", 5, 3, 1, 1, flags={"shallow": 2, "bogus": 1})
        bad = [{"id": "x", "d": "2026-11-01", "ex": "boxsquat", "n": 5, "clean": 3},
               self.flog("legpress", 5, 3, 1, 2), self.flog("boxsquat", 5, 9, 1, 3), self.flog("boxsquat", 99, 1, 1, 4),
               self.flog("boxsquat", 5, 3, 1, 5, depth="deep"), "junk", None, self.flog("sideplank", 3, 3, 1, 6)]
        self.boot((390, 844), self.fseed(P, form={"on": "yes", "log": [good] + bad}))
        self.open_settings()
        aria = self.ev("document.querySelector('.sheet [role=switch]').getAttribute('aria-checked')")
        if aria != "false":
            probs.append(f"on:'yes' must read as off, switch says {aria}")
        # toggle twice to force a save of the cleaned state
        self.click(".sheet [role=switch]"); self.sleep(0.15); self.click(".sheet [role=switch]"); self.sleep(0.3)
        f = (self.state() or {}).get("form") or {}
        lg = f.get("log", [])
        if len(lg) != 1 or lg[0].get("flags") != {"shallow": 2} or f.get("on") is not False:
            probs.append(f"malformed rows/flags not dropped: {json.dumps(f)[:300]}")
        # legacy snapshot (no form) loads untouched and keeps working
        legacy = self.fseed(P, sessions=[self.mk(P, "2026-11-02", 1)])
        self.boot((390, 844), legacy)
        if (self.state() or {}).get("sessions", [{}])[0].get("day") != 1 or self.take_errors():
            probs.append("legacy snapshot without form did not load cleanly")
        # pull merge with a fake cloud
        ids = self.stubs(fetch=True)
        try:
            a = self.flog("boxsquat", 5, 5, 1, 11); b = self.flog("bridge", 4, 3, 2, 12)
            local = self.fseed(P, form={"on": True, "log": [a]})
            remote_old = dict(self.fseed(P), t=int(time.time() * 1000) + 60000)  # newer, from an older client: no form
            self.boot((390, 844), local)
            self.ev(f"localStorage.setItem('test.remote',{json.dumps(json.dumps(remote_old))})")
            self.page.reload(); self.sleep(1.0)
            f = (self.state() or {}).get("form") or {}
            if not f.get("on") or [x["id"] for x in f.get("log", [])] != [a["id"]]:
                probs.append(f"newer remote without form wiped local form: {f}")
            remote_new = dict(self.fseed(P, form={"on": False, "log": [b]}), t=int(time.time() * 1000) + 120000)
            self.ev(f"localStorage.setItem('test.remote',{json.dumps(json.dumps(remote_new))})")
            self.page.reload(); self.sleep(1.0)
            f = (self.state() or {}).get("form") or {}
            if sorted(x["id"] for x in f.get("log", [])) != sorted([a["id"], b["id"]]) or f.get("on") is not False:
                probs.append(f"merge by id / on-from-newer failed: {f}")
        finally:
            self.unstub(ids)
        # backup restore without form keeps the phone's form history
        self.boot((390, 844), self.fseed(P, form={"on": True, "log": [good]}))
        self.ev("(()=>{const i=document.createElement('input');i.type='file';i.dataset.a='import';i.hidden=true;document.getElementById('app').appendChild(i)})()")
        self.click(".foot [data-a=sheet][data-k=backup]"); self.sleep(0.2)
        doc = self.page.call("DOM.getDocument", depth=-1)
        node = self.page.call("DOM.querySelector", nodeId=doc["root"]["nodeId"], selector=".sheet input[data-a=import]")["nodeId"]
        tmp = os.path.join(os.environ.get("TEMP", "."), "gb-old-backup.json")
        with open(tmp, "w") as fh:
            json.dump(self.fseed(P, sessions=[self.mk(P, "2026-11-03", 2)]), fh)
        self.page.call("DOM.setFileInputFiles", nodeId=node, files=[tmp]); self.sleep(0.6)
        f = (self.state() or {}).get("form") or {}
        if len(f.get("log", [])) != 1 or f.get("on") is not True:
            probs.append(f"old backup restore lost form history/switch: {f}")
        return not probs, probs or ["malformed form rows + unknown flags + on:'yes' dropped; legacy snapshot OK; newer remote w/o form keeps local; "
                                    "remote with form merges log by id, 'on' from newer; old backup restore keeps form"]

    # ---------- 30 flow without camera: overlay, honest results, nothing sent ----------
    def c_form_flow(self, lang="en"):
        P = self.prog(); probs = []
        ids = self.stubs(fetch=True)
        try:
            act = self.mk(P, time.strftime("%Y-%m-%d"), 2, done=False, tick={}, pos=len(P["warmup"]))
            self.boot((390, 844), self.fseed(P, form={"on": True, "log": []}, sessions=[act], lang=lang))
            r0 = len(getattr(self, "_req", {}))
            self.click(".pills [data-a=formcheck]"); self.sleep(1.0)
            o = self.ev("(()=>{const o=document.querySelector('.fcx');return o&&{form:o.hasAttribute('data-form'),t:o.innerText,files:[...o.querySelectorAll('input[type=file]')].map(i=>[i.accept,i.getAttribute('capture')])}})()")
            if not o:
                return False, ["Check form did not open the overlay"] + self.take_errors()
            exp = ["实验性", "不是医疗"] if lang == "zh" else ["Experimental", "not medical"]
            for w in exp:
                if w not in o["t"]:
                    probs.append(f"overlay lacks {w!r}")
            if ["video/*", "environment"] not in o["files"] or len(o["files"]) != 2:
                probs.append(f"record/choose inputs wrong: {o['files']}")
            if self.ev("window.__gum") != 0:
                probs.append("getUserMedia was called")
            fx = json.loads(self.fetch_text("tests/fixtures/form/squat_flags.json"))
            self.ev("new Promise(r=>{if(window.FORMRULES)return r();const s=document.createElement('script');s.src='formrules.js';s.onload=r;document.head.appendChild(s)})")
            self.ev(f"GBFormCheck._show('boxsquat',FORMRULES.analyze('boxsquat',{json.dumps(fx['clip'])}))"); self.sleep(0.3)
            t = self.ev("document.querySelector('.fcx').innerText")
            lg = ((self.state() or {}).get("form") or {}).get("log", [])
            if len(lg) != 1 or lg[0]["n"] != 5 or lg[0]["clean"] != 2 or lg[0]["flags"] != {"shallow": 1, "fast_down": 1, "no_lockout": 1}:
                probs.append(f"result not stored as numbers: {lg}")
            if lg and set(lg[0]) - {"id", "d", "ex", "n", "clean", "depth", "downS", "holdS", "flags"}:
                probs.append(f"stored row has extra fields: {sorted(lg[0])}")
            want = (["2", "5", "实验性", "第 1 次"] if lang == "zh" else ["2 of 5 reps", "Experimental", "Rep 1", "not medical"])
            for w in want:
                if w not in t:
                    probs.append(f"result view lacks {w!r}")
            if re.search(BANNED_FORM_WORDS, t, re.I):
                probs.append("result view certifies form")
            cues = self.ev("document.querySelectorAll('.fcx .cue').length")
            if lang == "zh":
                probs += self.leaks("result")
            for why in ("unseen", "noreps", "short"):
                self.ev(f"GBFormCheck._show('boxsquat',{{ok:false,why:'{why}'}})"); self.sleep(0.1)
                tt = self.ev("document.querySelector('.fcx').innerText")
                if re.search(r"\d+\s*(of|/)\s*\d+|\d+%", tt) and lang == "en":
                    probs.append(f"{why}: a score is shown without a result")
            if len(((self.state() or {}).get("form") or {}).get("log", [])) != 1:
                probs.append("a failed check saved a row")
            self.click(".fcx [data-fa=close]"); self.sleep(0.2)
            if self.ev("document.querySelectorAll('.fcx').length"):
                probs.append("overlay did not close")
            # switching off while scripts are loaded removes every form node
            self.click(".top [data-a=go][data-k=home]"); self.settle()
            self.open_settings(); self.click(".sheet [role=switch]"); self.sleep(0.3); self.close_sheet()
            d = self.formdom()
            if d["n"]:
                probs.append(f"after OFF: {d['n']} form nodes remain")
            reqs = list(getattr(self, "_req", {}).values())[r0:]
            ext = [u for u in reqs if not u.startswith(self.base) and not u.startswith("data:") and not u.startswith("blob:")]
            if ext:
                probs.append(f"network requests left the page during form check: {ext[:3]}")
            pv = self.ev("[window.__push||0,window.__pushMax||0,window.__pushVideo||0]")
            if pv[2] or pv[1] > 200000:
                probs.append(f"cloud push looks like it carries media: pushes {pv[0]}, max body {pv[1]} bytes")
        finally:
            self.unstub(ids)
        return not probs, probs[:10] or [f"overlay opens (record/choose inputs, no getUserMedia), experimental notice + disclaimer; fixture result stored as numbers only "
                                         f"(5 reps, 2 clean, 3 flags, {cues} cue box; cloud sync of numbers only: {pv[0]} push(es), max {pv[1]} bytes, no media), failed checks show no score and save nothing; OFF removes all form DOM; no external request"]
