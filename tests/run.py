#!/usr/bin/env python3
"""Gym Buddy regression suite (release gate).

    python tests/run.py [--url http://localhost:8765] [--browser PATH] [-v]

Without --url it serves the repo (parent of tests/) with `python -m http.server` on a free port that it
starts and stops itself. Drives headless Chrome/Edge over CDP (stdlib only, see cdp.py).
Never touches the cloud: Supabase/YouTube requests are blocked, state is seeded straight into localStorage.
Exit code 0 = all checks pass, 1 = at least one FAIL, 2 = could not run (no browser etc).
"""
import argparse, json, os, re, shutil, socket, subprocess, sys, tempfile, time, traceback, urllib.request
from urllib.parse import urljoin

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from cdp import Page, CDPError  # noqa: E402
from formtests import FormChecks  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
VIEWPORTS = [(360, 640), (390, 844)]
BLOCK = ["*supabase.co*", "*youtube*", "*youtu.be*", "*ytimg*", "*googlevideo*"]
FAKE_AUTH = {"access": "x", "refresh": "x", "exp": 9999999999}

# ---------- JS snippets run inside the page ----------
JS_SEED = r"""((o)=>{
  const P=window.PROGRAM, p2=n=>String(n).padStart(2,'0');
  const iso=off=>{const d=new Date();d.setDate(d.getDate()-off);return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate())};
  const sessions=[];
  for(let k=0;k<o.n;k++){
    const day=(k%3)+1, ids=[...P.warmup,...P.days[day].main,...P.finisher], log={};
    ids.forEach(id=>{const e=P.ex[id],sets=[];for(let i=0;i<(e.sets12||1);i++)sets.push({w:e.start?e.start+k*e.step:0,r:e.kind==='timed'?(e.secs||0):e.lo+(k%2),ok:true});log[id]={sets}});
    sessions.push({id:1700000000000+k,date:iso((o.n-k)*2),day,done:true,pos:ids.length-1,log,swaps:{},pain:['none','mild','none','none'][k%4]});
  }
  const S={start:iso(o.n?o.n*2+7:0),sessions,swims:[],seen:true,lang:o.lang||'en',t:Date.now()};
  localStorage.clear();
  localStorage.setItem('gymbuddy.photo','data:image/gif;base64,R0lGODlhAQABAAAAACw=');
  if(!o.nostate)localStorage.setItem('gymbuddy.v1',JSON.stringify(S));
  if(o.auth)localStorage.setItem('gymbuddy.auth',JSON.stringify(o.auth));
  return true})"""

JS_FIND = r"""((sel,txt)=>{
  const e=[...document.querySelectorAll(sel)].find(x=>!txt||x.textContent.includes(txt)); if(!e)return null;
  let r=e.getBoundingClientRect();
  if(r.bottom<0||r.top>innerHeight){e.scrollIntoView({block:'center'});r=e.getBoundingClientRect()}
  return [r.x+r.width/2,r.y+r.height/2]})"""

JS_FIT = r"""(()=>{const d=document.documentElement,b=document.querySelector('.sheet>div'),r=b&&b.getBoundingClientRect();
  return {sh:d.scrollHeight,bsh:document.body.scrollHeight,ih:innerHeight,sheet:!!b,top:r?r.top:0,bottom:r?r.bottom:0}})()"""

JS_STRIP = r"""(()=>{const st=document.querySelector('.strip');if(!st)return null;
  const dots=[...st.querySelectorAll('.dot')].map(e=>{const r=e.getBoundingClientRect();return [r.x,r.y,r.width,r.height]});
  const lt=[...st.querySelectorAll('.dayc')].map(e=>{const t=[...e.childNodes].find(n=>n.nodeType===3),g=document.createRange();g.selectNodeContents(t);const r=g.getBoundingClientRect();return [r.x+r.width/2,r.y]});
  const cs=getComputedStyle(st.querySelector('.dot.today')||st.querySelector('.dot'));
  const sr=st.getBoundingClientRect(),z=parseFloat(document.getElementById('app').style.zoom)||1;
  const rel=dots.map(d=>[(d[0]-sr.x)/z,(d[1]-sr.y)/z,d[2]/z,d[3]/z]);
  return {dots,rel,lt,today:st.querySelectorAll('.dot.today').length,ring:cs.boxShadow,outline:cs.outlineStyle,cls:[...st.querySelectorAll('.dot')].map(e=>e.className.replace('dot','').trim())}})()"""

JS_STATE = "JSON.parse(localStorage.getItem('gymbuddy.v1')||'null')"

JS_ANIMS = r"""[...document.getAnimations()].filter(a=>{if(a.playState!=='running'&&a.playState!=='pending')return false;const t=a.effect&&a.effect.target;return !(t&&t.closest&&t.closest('.floaties'))})
  .map(a=>a.animationName||a.transitionProperty||'anim').slice(0,5)"""

JS_SNAP = r"""(()=>{
  const q=s=>document.querySelector(s), t=s=>{const e=q(s);return e?e.textContent.trim():null};
  const bar=q('.bar'), rows=[...document.querySelectorAll('.setrow')].map(r=>Math.round(r.getBoundingClientRect().y*100)/100);
  const skip=[...document.querySelectorAll('button')].find(b=>b.dataset.a==='skip'&&/skip|跳过/i.test(b.textContent));
  return {name:t('h1.exname'),sh:document.documentElement.scrollHeight,ih:innerHeight,
    safety:t('.safety'),skip:!!skip,rows,barY:bar?Math.round(bar.getBoundingClientRect().y*100)/100:null,
    steps:document.querySelectorAll('.setrow .step button').length,fin:!!q('.fin'),login:!!q('.login'),
    nextLabel:t('.bar [data-a=next]'),anims:""" + JS_ANIMS + r"""}})()"""


class Suite(FormChecks):
    def __init__(self, base, chrome, verbose):
        self.base, self.chrome, self.verbose = base, chrome, verbose
        self.errors = []
        self.lang = None  # None = English (the seeds always set lang explicitly, so the run never depends on the machine locale); 'zh' = 简体中文
        self.results = []
        self.page = None
        self.vp = None
        self.chrome_port = 0

    # ----- plumbing -----
    def on_event(self, m):
        mth, p = m["method"], m.get("params", {})
        if mth == "Runtime.exceptionThrown":
            d = p["exceptionDetails"]
            self.errors.append("exception: " + (d.get("exception", {}).get("description") or d.get("text", "")).split("\n")[0])
        elif mth == "Runtime.consoleAPICalled" and p.get("type") == "error":
            self.errors.append("console.error: " + " ".join(str(a.get("value", a.get("description", ""))) for a in p.get("args", []))[:200])
        elif mth == "Log.entryAdded":
            e = p["entry"]
            if e.get("level") == "error" and (e.get("source") != "network" or (e.get("url") or "").startswith(self.base)):
                self.errors.append(f"log[{e.get('source')}]: {e.get('text')} {e.get('url') or ''}"[:220])
        elif mth == "Network.responseReceived":
            r = p["response"]
            if r["url"].startswith(self.base) and r["status"] >= 400:
                self.errors.append(f"HTTP {r['status']} {r['url']}")
        elif mth == "Network.loadingFailed":
            rid = p.get("requestId")
            u = getattr(self, "_req", {}).get(rid, "")
            if u.startswith(self.base) and not p.get("canceled"):
                self.errors.append(f"load failed {u}: {p.get('errorText')}")
        elif mth == "Network.requestWillBeSent":
            if not hasattr(self, "_req"):
                self._req = {}
            self._req[p["requestId"]] = p["request"]["url"]

    def start_page(self):
        import urllib.request as ur
        port = self.chrome_port
        tabs = json.loads(ur.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=10).read())
        tab = next(t for t in tabs if t["type"] == "page")
        self.page = Page(tab["webSocketDebuggerUrl"], self.on_event)
        for d in ("Page", "Runtime", "Log", "Network"):
            self.page.call(d + ".enable")
        self.page.call("Network.setCacheDisabled", cacheDisabled=True)
        self.page.call("Network.setBypassServiceWorker", bypass=True)
        self.page.call("Network.setBlockedURLs", urls=BLOCK)

    def set_viewport(self, w, h):
        self.vp = (w, h)
        self.page.call("Emulation.setDeviceMetricsOverride", width=w, height=h, deviceScaleFactor=1, mobile=True)

    def ev(self, expr):
        return self.page.eval(expr)

    def sleep(self, s):
        self.page.pump(s)

    def settle(self, timeout=2.5):
        """wait until no (non-decorative) CSS animation is running"""
        end = time.time() + timeout
        while time.time() < end:
            self.sleep(0.05)
            if not self.ev(JS_ANIMS):
                break
        self.sleep(0.05)

    def fresh(self, n=0, auth=True, nostate=False, path=""):
        self.page.goto(self.base + path)
        self.ev(f"{JS_SEED}({json.dumps({'n': n, 'auth': FAKE_AUTH if auth else None, 'nostate': nostate, 'lang': self.lang or 'en'})})")
        self.page.reload()
        self.sleep(0.3)
        self.settle()

    def click(self, sel, txt=None, wait=True):
        pos = self.ev(f"{JS_FIND}({json.dumps(sel)},{json.dumps(txt)})")
        if not pos:
            raise AssertionError(f"element not found: {sel} {txt or ''}".strip())
        self.page.mouse_click(*pos)
        if wait:
            self.sleep(0.12)

    def has(self, sel, txt=None):
        return bool(self.ev(f"{JS_FIND}({json.dumps(sel)},{json.dumps(txt)})"))

    def state(self):
        return self.ev(JS_STATE)

    def snap(self):
        return self.ev(JS_SNAP)

    def take_errors(self):
        e, self.errors = self.errors, []
        return e

    def start_day(self, day):
        self.click('[data-a=sheet][data-k=pick]')
        self.sleep(0.1)
        self.click(f'.sheet [data-a=start][data-k="{day}"]')
        self.settle()

    def fetch_text(self, name):
        return urllib.request.urlopen(urljoin(self.base, name), timeout=10).read().decode("utf-8", "replace")

    def record(self, name, ok, evidence):
        self.results.append((name, ok, evidence))
        print(f"{'PASS' if ok else 'FAIL'}  {name}")
        for line in (evidence if isinstance(evidence, list) else [evidence]):
            if line and (not ok or self.verbose):
                print("      " + str(line))
        sys.stdout.flush()

    def check(self, name, fn):
        if getattr(self, "only", None) and name.split()[0] not in self.only:
            return
        self.take_errors()
        try:
            ok, ev = fn()
            err = self.take_errors()
            if err:
                ok = False
                ev = (ev if isinstance(ev, list) else [ev]) + ["JS/page errors:"] + sorted(set(err))[:6]
        except Exception as ex:  # noqa
            ok, ev = False, ["exception: " + "".join(traceback.format_exception_only(type(ex), ex)).strip(),
                             traceback.format_exc().strip().splitlines()[-3]]
        self.record(name, ok, ev)

    # ----- walk of every exercise screen (shared by checks 3 and 8) -----
    def walk(self, day, vp):
        self.set_viewport(*vp)
        self.fresh(0)
        self.start_day(day)
        P = self.ev("window.PROGRAM")
        d = P["days"][str(day)]
        nm = (lambda i: P["zh"]["ex"][i]["name"]) if self.lang == "zh" else (lambda i: P["ex"][i]["name"])
        expect = [nm(i) for i in P["warmup"] + d["main"] + P["finisher"]]
        screens = []
        for i, want in enumerate(expect):
            self.settle()
            s = self.snap()
            s["i"], s["want"] = i, want
            s["tap"] = []
            if s["steps"]:
                for f, dd in (("w", 1), ("w", -1), ("r", 1), ("r", -1)):
                    sel = f'.setrow [data-a=step][data-f={f}][data-d="{dd}"]'
                    if not self.has(sel):
                        continue
                    before = self.snap()
                    self.click(sel, wait=False)
                    self.sleep(0.1)
                    after = self.snap()
                    s["tap"].append({"f": f, "d": dd, "rows": (before["rows"], after["rows"]),
                                     "bar": (before["barY"], after["barY"]),
                                     "anims": after["anims"], "fit": (after["sh"], after["ih"])})
            screens.append(s)
            if i < len(expect) - 1:
                self.click('.bar [data-a=next]')
        self.press_next()  # Finish (+ 'Finish anyway' if the Almost-there sheet shows)
        fin = self.snap()["fin"]
        return {"day": day, "vp": vp, "screens": screens, "finish_reached": fin}

    # ----- checks -----
    def c_program(self):
        P = self.ev("window.PROGRAM")
        probs = []
        ex = P["ex"]
        used = list(P["warmup"]) + list(P["finisher"]) + [i for d in P["days"].values() for i in d["main"]]
        for i in used:
            if i not in ex:
                probs.append(f"unknown exercise id used in plan: {i}")
        for k, e in ex.items():
            for a in (e.get("alts") or {}):
                if a not in ex:
                    probs.append(f"{k}: alt id not in ex: {a}")
            v = e.get("video", "")
            if not (isinstance(v, str) and len(v) == 11 and re.fullmatch(r"[A-Za-z0-9_-]{11}", v)):
                probs.append(f"{k}: video id not 11 chars: {v!r}")
        banned = [("push-up", r"push[\s-]?ups?"), ("plank on hands", r"plank on (your )?hands"), ("pull-up", r"pull[\s-]?ups?|chin[\s-]?ups?"),
                  ("deadlift", r"dead[\s-]?lifts?"), ("barbell squat", r"barbell squat|back squat|front squat"),
                  ("curl (arm/biceps; leg curl and curl-up are in the plan)", r"(?<!leg )\bcurls?\b(?!-?\s?ups?)"),
                  ("dip", r"\bdips?\b"), ("crunch machine", r"crunch machine|ab crunch")]
        for k, e in ex.items():
            for label, rx in banned:
                if re.search(rx, e["name"], re.I):
                    probs.append(f"banned exercise '{label}' in name of {k}: {e['name']}")
        for fn in ("program.js", "app.js", "index.html"):
            for m in re.finditer(r"\b(lbs?|pounds?)\b", self.fetch_text(fn), re.I):
                probs.append(f"non-kg unit '{m.group(0)}' in {fn}")
        for d, v in P["days"].items():
            if not v["main"]:
                probs.append(f"day {d} has no exercises")
        n = len(used)
        return (not probs, probs or [f"{len(ex)} exercises, {n} plan slots all resolve; all video ids 11 chars; no banned names; no 'lb' in program.js/app.js/index.html"])

    def c_login(self):
        self.set_viewport(*VIEWPORTS[0])
        self.fresh(1, auth=False)
        s = self.snap()
        ok = s["login"] and self.has("button", "Let me in") and not self.has(".bar [data-a=go]")
        self.fresh(0, auth=False, nostate=True)
        ok2 = self.snap()["login"]
        return ok and ok2, [f"login screen with seeded state but no auth: {s['login']}; with empty storage: {ok2}"]

    def c_screens(self):
        """check 1: load every screen and open every sheet without JS errors"""
        trail = []
        self.set_viewport(*VIEWPORTS[1])
        self.fresh(0, auth=False); trail.append("login")
        self.fresh(4); trail.append("home")
        for k in ("doctor", "notes", "backup", "request", "pick", "plan"):
            self.click(f'.foot [data-a=sheet][data-k={k}], [data-a=sheet][data-k={k}]'); self.sleep(0.2)
            assert self.has(".sheet"), f"sheet {k} did not open"
            self.click(".sheet .btn[data-a=closesheet]"); self.sleep(0.1); trail.append("sheet:" + k)
        self.click('.nav [data-a=go][data-k=progress]'); self.settle(); trail.append("progress")
        assert self.has("h1", "Progress")
        self.click('.nav [data-a=go][data-k=home]'); self.settle()
        self.fresh(0)
        self.start_day(1); trail.append("exercise")
        for k in ("overview", "swap", "tempo", "setup"):
            if self.has(f'[data-a=sheet][data-k={k}]') or k == "overview":
                self.click(f'[data-a=sheet][data-k={k}]'); self.sleep(0.2)
                self.click(".sheet .btn[data-a=closesheet]"); self.sleep(0.1); trail.append("sheet:" + k)
        self.click('.bar [data-a=next]'); self.settle()  # wrist hold: video toggle
        self.click('[data-a=video]'); self.sleep(0.3); self.click('[data-a=video]'); self.sleep(0.1); trail.append("video toggle")
        self.click('.bar [data-a=next]'); self.settle()
        self.click('[data-a=sheet][data-k=overview]'); self.sleep(0.2)
        self.click('.sheet [data-a=jump][data-k="3"]'); self.settle()
        self.click('[data-a=sheet][data-k=tempo], [data-a=sheet][data-k=setup], [data-a=sheet][data-k=overview]') ; self.sleep(0.1)
        self.ev("document.querySelector('.sheet .btn[data-a=closesheet]')&&document.querySelector('.sheet .btn[data-a=closesheet]').click()")
        for _ in range(30):
            if self.snap()["fin"]:
                break
            self.press_next()
        assert self.snap()["fin"], "never reached finish screen"
        trail.append("finish")
        self.click('[data-a=save]'); self.settle(); trail.append("save->home")
        self.fresh(4)
        self.click('.nav [data-a=go][data-k=progress]'); self.settle()
        self.click('[data-a=chart]'); self.sleep(0.3); trail.append("progress chart")
        self.click('[data-a=day]'); self.sleep(0.3); trail.append("day sheet")
        return True, ["screens: " + ", ".join(trail)]

    def c_fit(self, walks):
        probs, n = [], 0
        for w in walks:
            vp = f"{w['vp'][0]}x{w['vp'][1]}"
            if not w["finish_reached"]:
                probs.append(f"Day {w['day']} {vp}: finish screen not reached via Next")
            for s in w["screens"]:
                n += 1
                tag = f"Day {w['day']} {vp} #{s['i']+1} {s['want']}"
                if s["name"] != s["want"]:
                    probs.append(f"{tag}: showed {s['name']!r}")
                if s["sh"] != s["ih"]:
                    probs.append(f"{tag}: scrollHeight {s['sh']} != innerHeight {s['ih']}")
                if s["anims"]:
                    probs.append(f"{tag}: animations running at rest: {s['anims']}")
                for t in s["tap"]:
                    lab = f"{tag} tap {t['f']}{'+' if t['d']>0 else '-'}"
                    if t["rows"][0] != t["rows"][1]:
                        probs.append(f"{lab}: set row y {t['rows'][0]} -> {t['rows'][1]}")
                    if t["bar"][0] != t["bar"][1]:
                        probs.append(f"{lab}: bottom bar y {t['bar'][0]} -> {t['bar'][1]}")
                    if t["anims"]:
                        probs.append(f"{lab}: CSS animations running after tap: {t['anims']}")
                    if t["fit"][0] != t["fit"][1]:
                        probs.append(f"{lab}: scrollHeight {t['fit'][0]} != innerHeight {t['fit'][1]}")
        taps = sum(len(s["tap"]) for w in walks for s in w["screens"])
        return (not probs, probs[:12] + ([f"... {len(probs)-12} more"] if len(probs) > 12 else []) or
                [f"{n} screens (3 days x 2 viewports), {taps} +/- taps: all fit, rows/bar stable, no animations"])

    def c_safety(self, walks, lang="en"):
        zh = lang == "zh"
        probs = []
        for w in walks:
            for s in w["screens"]:
                tag = f"Day {w['day']} {w['vp'][0]}x{w['vp'][1]} #{s['i']+1} {s['want']}"
                sf = (s["safety"] or "")
                if not sf or not (("麻" in sf and "停" in sf) if zh else ("tingle" in sf.lower() and "stop" in sf.lower())):
                    probs.append(f"{tag}: tingling stop banner missing (got {s['safety']!r})")
                if not s["skip"]:
                    probs.append(f"{tag}: Skip button missing")
        self.fresh(0)
        dr = "什么时候该看医生" if zh else "When to see a doctor"
        if not self.has("button", dr):
            probs.append(f"home: '{dr}' link missing")
        else:
            self.click("button", dr); self.sleep(0.2)
            if not self.has(".sheet h2", dr):
                probs.append("doctor link does not open the doctor sheet")
        return (not probs, probs[:12] or ["tingle banner + Skip on every exercise screen; doctor link on home opens sheet"])

    def c_persist(self):
        self.set_viewport(*VIEWPORTS[1])
        self.fresh(0)
        self.start_day(1)
        P = self.ev("window.PROGRAM")
        n0, n1 = P["ex"][P["warmup"][0]]["name"], P["ex"][P["warmup"][1]]["name"]
        self.click('.setrow [data-a=check][data-i="0"]'); self.sleep(0.2)
        a = self.has(".setrow.ok")
        self.click('.bar [data-a=next]'); self.settle()
        assert self.snap()["name"] == n1, "Next did not go to second exercise"
        self.click('.setrow [data-a=check][data-i="0"]'); self.sleep(0.2)
        ok_dom = self.has(".setrow.ok")
        st = self.state()["sessions"][0]
        ok_store = st["log"][P["warmup"][1]]["sets"][0]["ok"] is True and st["log"][P["warmup"][0]]["sets"][0]["ok"] is True
        self.page.reload(); self.sleep(0.3); self.settle()
        s = self.snap()
        st2 = self.state()["sessions"][0]
        ok_after = self.has(".setrow.ok") and st2["log"][P["warmup"][1]]["sets"][0]["ok"] is True
        resumed = s["name"] == n1 and not s["login"]
        ok = a and ok_dom and ok_store and ok_after and resumed
        return ok, [f"tick marks .ok: {a and ok_dom}; saved in storage: {ok_store}; after reload row still ok: {ok_after}; "
                    f"resumed at {s['name']!r} (expected {n1!r}): {resumed}"]

    def c_skip_finish(self):
        self.set_viewport(*VIEWPORTS[1])
        self.fresh(0)
        self.start_day(1)
        P = self.ev("window.PROGRAM")
        first, second = P["warmup"][0], P["warmup"][1]
        self.click('.bar [data-a=skip]'); self.settle()
        skipped = self.state()["sessions"][0]["log"][first].get("skipped") is True
        moved = self.snap()["name"] == P["ex"][second]["name"]
        self.click('.setrow [data-a=check][data-i="0"]'); self.sleep(0.15)
        for _ in range(40):
            if self.snap()["fin"]:
                break
            self.press_next()
        fin = self.snap()["fin"]
        txt = self.ev("document.body.innerText")
        shows = "You did it" in txt and "1 skipped" in txt and self.has("[data-a=pain][data-k=none]") and self.has("[data-a=pain][data-k=bad]")
        self.click('[data-a=pain][data-k=mild]'); self.sleep(0.1)
        pain_set = self.state()["sessions"][0].get("pain") == "mild"
        self.click('[data-a=save]'); self.settle()
        s = self.state()["sessions"][0]
        saved = s["done"] is True and s.get("pain") == "mild" and s["log"][first].get("skipped") is True and not s.get("fin")
        home = not self.snap()["fin"] and self.has("[data-a=swim]")
        ok = skipped and moved and fin and shows and pain_set and saved and home
        return ok, [f"skip logged skipped={skipped}, advanced={moved}; finish screen={fin}, shows summary+pain choice={shows}; "
                    f"pain stored={pain_set}; Save -> done={s['done']} pain={s.get('pain')} back on home={home}"]

    def c_progress(self):
        out, ok = [], True
        self.set_viewport(*VIEWPORTS[1])
        for n in (0, 1, 4):
            self.fresh(n)
            self.click('.nav [data-a=go][data-k=progress]'); self.settle()
            h = self.has("h1", "Progress")
            body = self.ev("document.body.innerText")
            if n == 0:
                good = h and "Your progress lives here" in body
            else:
                good = h and self.has("[data-a=chart]") and (f"{n} workouts" in body or "First workout logged" in body)
                if good:
                    self.click("[data-a=chart]"); self.sleep(0.3)
                    good = self.has("svg.chart")
            out.append(f"{n} sessions: renders={good}")
            ok = ok and good
        return ok, out

    def c_find(self):
        """check 10: 'Example' machine photos: files, data, button on every exercise, image really loads, fits; no photo credits in the UI"""
        probs, n = [], 0
        P = self.prog()
        cred = json.loads(self.fetch_text("machines/credits.json"))
        for i, e in P["ex"].items():
            path = os.path.join(ROOT, "machines", i + ".jpg")
            if not os.path.exists(path):
                probs.append(f"machines/{i}.jpg missing"); continue
            if os.path.getsize(path) >= 80 * 1024:
                probs.append(f"machines/{i}.jpg is {os.path.getsize(path)} bytes (>= 80 KB)")
            c = cred.get(i) or {}
            for f in ("author", "license", "source_url", "shows"):
                if not str(c.get(f, "")).strip():
                    probs.append(f"credits[{i}].{f} empty")
            if not str(c.get("source_url", "")).startswith("https://"):
                probs.append(f"credits[{i}].source_url not https")
        if "machines/" in self.fetch_text("sw.js"):
            probs.append("sw.js precaches machines/ (should be runtime cache only)")
        for vp in VIEWPORTS:
            for day in (1, 2, 3):
                self.set_viewport(*vp)
                self.fresh(0)
                self.start_day(day)
                d = P["days"][str(day)]
                for want in P["warmup"] + d["main"] + P["finisher"]:
                    self.settle()
                    if not self.has(".exhead [data-a=sheet][data-k=find]"):
                        probs.append(f"{vp} day{day} {want}: no Example button")
                    else:
                        wide = self.ev("(()=>{const h=document.querySelector('.exhead');return h.scrollWidth>h.clientWidth+1||document.documentElement.scrollWidth>innerWidth})()")
                        if wide:
                            probs.append(f"{vp} day{day} {want}: exhead overflows horizontally")
                        before = self.snap()
                        self.click(".exhead [data-a=sheet][data-k=find]"); self.sleep(0.15)
                        for _ in range(30):
                            ok = self.ev("(()=>{const i=document.querySelector('.sheet img.mimg');return !!i&&i.complete&&i.naturalWidth>0})()")
                            if ok:
                                break
                            self.sleep(0.1)
                        if not self.has(".sheet"):
                            probs.append(f"{vp} day{day} {want}: Example did not open a sheet"); continue
                        info = self.ev("(()=>{const i=document.querySelector('.sheet img.mimg'),s=document.querySelector('.sheet>div');"
                                       "return {src:i&&i.getAttribute('src'),nw:i&&i.naturalWidth,alt:i&&i.alt,ih:innerHeight,h:i&&i.getBoundingClientRect().height,"
                                       "sh:document.documentElement.scrollHeight,credit:/Photo: |licen[cs]e|credit/i.test(s.textContent),title:document.querySelector('.sheet h2').textContent,label:document.querySelector('.exhead [data-k=find]').textContent,aria:document.querySelector('.exhead [data-k=find]').getAttribute('aria-label'),btn:!!s.querySelector('.btn[data-a=closesheet]'),"
                                       "bottom:s.getBoundingClientRect().bottom,top:s.getBoundingClientRect().top}})()")
                        n += 1
                        if not ok or info["src"] != f"machines/{want}.jpg" or not info["alt"]:
                            probs.append(f"{vp} day{day} {want}: image not loaded / wrong ({info})")
                        if info["h"] > info["ih"] * 0.45 + 1:
                            probs.append(f"{vp} {want}: image {info['h']:.0f}px taller than 45vh")
                        if info["sh"] > info["ih"] or info["credit"] or not info["btn"] or info["top"] < 0:
                            probs.append(f"{vp} {want}: sheet does not fit / shows a credit line / no Close ({info})")
                        if not info["title"].startswith("Example") or "Example" not in info["label"] or "example" not in (info["aria"] or "").lower():
                            probs.append(f"{vp} {want}: label/title not 'Example' ({info['label']!r}, {info['title']!r}, {info['aria']!r})")
                        self.click(".sheet .btn[data-a=closesheet]"); self.sleep(0.1)
                        if self.snap()["name"] != before["name"]:
                            probs.append(f"{vp} {want}: closing the sheet changed the screen")
                    if want != (P["warmup"] + d["main"] + P["finisher"])[-1]:
                        self.click(".bar [data-a=next]")
        # swapped exercise shows the photo of the move actually being done
        self.set_viewport(*VIEWPORTS[0]); self.fresh(0); self.start_day(1)
        for _ in range(4):
            self.click(".bar [data-a=next]"); self.settle()
        if self.has("[data-a=sheet][data-k=swap]"):
            self.click("[data-a=sheet][data-k=swap]"); self.sleep(0.2)
            sw = self.ev("(()=>{const b=document.querySelector('.sheet [data-a=useswap]');return b&&b.dataset.k})()")
            self.click(".sheet [data-a=useswap]"); self.settle()
            self.click(".exhead [data-a=sheet][data-k=find]"); self.sleep(0.4)
            src = self.ev("(()=>{const i=document.querySelector('.sheet img.mimg');return i&&i.getAttribute('src')})()")
            if src != f"machines/{sw}.jpg":
                probs.append(f"swapped to {sw} but photo is {src}")
        # lazy: no machines/ request on a plain exercise screen
        cred_pg = self.ev("performance.getEntriesByType('resource').filter(r=>/machines\\/[a-z]+\\.jpg/.test(r.name)).length")
        # photo credits are gone from the UI, kept in the repo docs
        self.fresh(4)
        foot = self.ev("document.querySelector('.foot').innerText")
        if "credit" in foot.lower() or self.has("[data-k=credits]"):
            probs.append("footer still shows Photo credits")
        doc = open(os.path.join(ROOT, "machines", "CREDITS.md"), encoding="utf-8").read()
        readme = open(os.path.join(ROOT, "README.md"), encoding="utf-8").read()
        for i_, c in cred.items():
            if c["author"] not in doc or c["license"] not in doc:
                probs.append(f"machines/CREDITS.md misses attribution for {i_}")
        if "CREDITS.md" not in readme or "Wikimedia" not in readme:
            probs.append("README.md does not point at the attribution")
        return not probs, probs or [f"{len(P['ex'])} photos < 80 KB with data; Example opens a loaded image on {n} screens at both viewports (<=45vh, no page scroll, no credit line, title 'Example: ...'); footer has no Photo credits; attribution kept in README.md + machines/CREDITS.md ({len(cred)} entries)"]

    # ================= deterministic clock + seeded states (checks 11+) =================
    def freeze(self, y, mo, d, h=10):
        """pin `new Date()` / Date.now() in every page load to a known day (ticks on from there)"""
        self.unfreeze()
        src = ("(()=>{const R=Date,base=new R(%d,%d,%d,%d,0,0).getTime(),t0=R.now(),now=()=>base+(R.now()-t0);"
               "class D extends R{constructor(...a){if(a.length===0)super(now());else super(...a)}static now(){return now()}}window.Date=D})()") % (y, mo - 1, d, h)
        self.frz = self.page.call("Page.addScriptToEvaluateOnNewDocument", source=src)["identifier"]

    def unfreeze(self):
        if getattr(self, "frz", None):
            self.page.call("Page.removeScriptToEvaluateOnNewDocument", identifier=self.frz)
            self.frz = None

    def boot(self, vp, S, auth=True):
        self.set_viewport(*vp)
        self.page.goto(self.base)
        parts = ["localStorage.clear()", "localStorage.setItem('gymbuddy.photo','data:image/gif;base64,R0lGODlhAQABAAAAACw=')"]
        if auth:
            parts.append("localStorage.setItem('gymbuddy.auth'," + json.dumps(json.dumps(FAKE_AUTH)) + ")")
        if S is not None:
            S = dict(S)
            S.setdefault("sessions", []); S.setdefault("swims", []); S.setdefault("seen", True); S.setdefault("lang", self.lang or "en")
            S["t"] = int(time.time() * 1000)
            parts.append("localStorage.setItem('gymbuddy.v1'," + json.dumps(json.dumps(S)) + ")")
        self.ev("(()=>{" + ";".join(parts) + "})()")
        self.page.reload(); self.sleep(0.3); self.settle()

    def mk(self, P, date, day, done=True, add=0.0, tick=None, pain=None, skipped=(), pos=None, fin=False):
        """a session; tick = {exercise id: ticked sets, -1 = no log at all}, default everything ticked"""
        ids = P["warmup"] + P["days"][str(day)]["main"] + P["finisher"]
        log = {}
        for i in ids:
            e = P["ex"][i]; n = e.get("sets12") or 1
            t = n if tick is None else tick.get(i, n)
            if t == -1:
                continue
            w = (e.get("start", 0) + add) if e.get("kind") in ("machine", "dumbbell") else 0
            r = (e.get("secs") or 0) if e.get("kind") == "timed" else e.get("lo", 10)
            log[i] = {"sets": [{"w": w, "r": r, "ok": k < t} for k in range(n)]}
            if i in skipped:
                log[i]["skipped"] = True
        self._sid = getattr(self, "_sid", 1700000100000) + 1
        s = {"id": self._sid, "date": date, "day": day, "done": done, "pos": len(ids) - 1 if pos is None else pos, "log": log, "swaps": {}}
        if pain:
            s["pain"] = pain
        if fin:
            s["fin"] = True
        return s

    def press_next(self):
        """Next/Finish; if the 'Almost there' sheet appears, take 'Finish anyway'"""
        self.click(".bar [data-a=next]"); self.sleep(0.15)
        if self.has(".sheet [data-a=finishanyway]"):
            self.click(".sheet [data-a=finishanyway]"); self.sleep(0.1)
        self.settle()

    def close_sheet(self):
        self.page.mouse_click(5, 5); self.sleep(0.2)

    def prog(self):
        self.page.goto(self.base)
        return self.ev("window.PROGRAM")

    def fitm(self):
        return self.ev(JS_FIT)

    # ---------- 11 week strip alignment ----------
    def c_strip(self):
        P = self.prog(); probs, out = [], []
        D = lambda d: f"2026-12-{d:02d}"
        mkd = lambda d, day: self.mk(P, D(d), day, tick={})
        st = {
            "empty": {"plan": [1, 3, 5]},
            "planned": {"plan": [0, 2, 6]},
            "gym done": {"plan": [1, 3, 5], "sessions": [mkd(7, 1), mkd(8, 2), mkd(9, 3)]},
            "swim": {"plan": [1, 3, 5], "swims": [D(7), D(8), D(9), D(10)]},
            "today": {"plan": [2, 3, 4]},
            "mixed": {"plan": [2, 4, 6], "sessions": [mkd(7, 1), mkd(9, 2)], "swims": [D(8), D(9)]},
        }
        self.freeze(2026, 12, 9)
        try:
            for vp in VIEWPORTS:
                ref = None
                for name, S in st.items():
                    self.boot(vp, S)
                    m = self.ev(JS_STRIP); tag = f"{vp[0]}x{vp[1]} {name}"
                    probs += self.strip_probs(m, tag)
                    if ref is None:
                        ref = m
                        d = m["rel"]; cx = [x[0] + x[2] / 2 for x in d]
                        out.append(f"{vp[0]}x{vp[1]}: 7 dots {d[0][2]:g}x{d[0][3]:g}px (CSS px), all at y={d[0][1]:g} in the strip, centre spacing {min(cx[i+1]-cx[i] for i in range(6)):.2f}-{max(cx[i+1]-cx[i] for i in range(6)):.2f}px")
                    else:
                        for a, b in zip(ref["rel"], m["rel"]):
                            if any(abs(p - q) > 0.05 for p, q in zip(a[1:], b[1:])):
                                probs.append(f"{tag}: a dot's top/size changed vs 'empty' state (relative to the strip, zoom removed) {a} -> {b}"); break
                    if name == "mixed":
                        self.click(".nav [data-a=go][data-k=progress]"); self.settle()
                        probs += self.strip_probs(self.ev(JS_STRIP), f"{vp[0]}x{vp[1]} progress")
                    if name in ("gym done", "swim", "mixed") and not (m["cls"].count("gym") + m["cls"].count("swim")):
                        probs.append(f"{tag}: no gym/swim dots rendered ({m['cls']})")
        finally:
            self.unfreeze()
        return not probs, probs[:10] or (out + ["same width/height/top/spacing in 6 states (empty, planned, gym done, swim, today, mixed) on Home; Progress strip measured too; today ring is a box-shadow"])

    def strip_probs(self, m, tag):
        pr = []
        if not m or len(m["dots"]) != 7:
            return [f"{tag}: strip has {len((m or {}).get('dots', []))} dots"]
        d = m["dots"]
        for k, nm in ((2, "width"), (3, "height"), (1, "top")):
            vals = [x[k] for x in d]
            if max(vals) - min(vals) > 0.01:
                pr.append(f"{tag}: dot {nm} differs {min(vals):.2f}..{max(vals):.2f}")
        cx = [x[0] + x[2] / 2 for x in d]; gaps = [cx[i + 1] - cx[i] for i in range(6)]
        if max(gaps) - min(gaps) > 0.5:
            pr.append(f"{tag}: uneven spacing {min(gaps):.2f}..{max(gaps):.2f}")
        lt = m["lt"]
        if max(y for _, y in lt) - min(y for _, y in lt) > 0.5:
            pr.append(f"{tag}: day letters not on one baseline")
        if any(abs(lt[i][0] - cx[i]) > 0.7 for i in range(7)):
            pr.append(f"{tag}: a letter is not centred over its circle")
        if m["today"] != 1 or m["outline"] != "none" or m["ring"] == "none":
            pr.append(f"{tag}: today ring should be one box-shadow (today={m['today']} outline={m['outline']} ring={m['ring'][:20]})")
        return pr

    # ---------- 12 choose my 3 days ----------
    def c_plan(self):
        P = self.prog(); probs, out = [], []
        base = {"start": "2026-12-07"}
        planned_idx = lambda: self.ev("[...document.querySelectorAll('.strip')[0].querySelectorAll('.dot')].map((e,i)=>e.classList.contains('plan')?i:-1).filter(i=>i>=0)")
        self.freeze(2026, 12, 9)
        try:
            for vp in VIEWPORTS:
                tag = f"{vp[0]}x{vp[1]}"
                self.boot(vp, base)
                if planned_idx() != [0, 2, 4]:
                    probs.append(f"{tag}: default plan dashes {planned_idx()} (want Mon/Wed/Fri = [0,2,4])")
                self.click("[data-a=sheet][data-k=plan]"); self.sleep(0.25)
                info = self.ev("""(()=>{const c=[...document.querySelectorAll('.sheet .chd-b')],sv=document.querySelector('.sheet [data-a=saveplan]');
                  return {letters:c.map(x=>x.textContent).join(''),on:c.filter(x=>x.classList.contains('on')).map(x=>+x.dataset.k),dis:sv.disabled,text:document.querySelector('.sheet').innerText}})()""")
                if info["letters"] != "MTWTFSS" or info["on"] != [1, 3, 5] or info["dis"]:
                    probs.append(f"{tag}: sheet start state {info['letters']} {info['on']} disabled={info['dis']}")
                if "Pick the 3 days that suit you. You can change this any time, and you can always train on other days too." not in info["text"]:
                    probs.append(f"{tag}: friendly copy missing")
                m = self.fitm()
                if m["sh"] > m["ih"]:
                    probs.append(f"{tag}: plan sheet scrolls the page")
                self.click(".sheet .chd-b[data-k=\"1\"]"); self.sleep(0.1)  # deselect Mon -> 2 chosen
                dis2 = self.ev("document.querySelector('.sheet [data-a=saveplan]').disabled")
                self.page.mouse_click(*self.ev(f"{JS_FIND}('.sheet [data-a=saveplan]')")); self.sleep(0.1)
                if not dis2 or not self.has(".sheet .chd-b") or self.state().get("plan") not in (None, [1, 3, 5]):
                    probs.append(f"{tag}: Save should be disabled with 2 chosen (disabled={dis2})")
                self.click(".sheet .chd-b[data-k=\"2\"]"); self.sleep(0.1)  # Tue -> 3 chosen
                self.click(".sheet .chd-b[data-k=\"6\"]"); self.sleep(0.1)  # 4th is ignored
                on = self.ev("[...document.querySelectorAll('.sheet .chd-b.on')].map(x=>+x.dataset.k)")
                if sorted(on) != [2, 3, 5]:
                    probs.append(f"{tag}: exactly 3 selectable failed: {on}")
                self.click(".sheet [data-a=saveplan]"); self.sleep(0.2)
                if self.state().get("plan") != [2, 3, 5] or self.has(".sheet"):
                    probs.append(f"{tag}: save did not store [2,3,5]: {self.state().get('plan')}")
                if planned_idx() != [1, 2, 4]:
                    probs.append(f"{tag}: strip dashes after save {planned_idx()} (want Tue/Wed/Fri = [1,2,4])")
                self.page.reload(); self.sleep(0.3); self.settle()
                if planned_idx() != [1, 2, 4] or self.state().get("plan") != [2, 3, 5]:
                    probs.append(f"{tag}: plan did not persist after reload")
                # bad plans fall back to Mon/Wed/Fri
                for bad in ([1, 1, 2], [9, 1, 2], "abc", [1, 2], [1.5, 2, 3]):
                    self.boot(vp, dict(base, plan=bad))
                    if planned_idx() != [0, 2, 4]:
                        probs.append(f"{tag}: bad plan {bad!r} gave {planned_idx()}")
                out.append(f"{tag}: 3 of 7 only, Save disabled until 3, saved [2,3,5], strip dashes Tue/Wed/Fri, persists, 5 bad plans fall back")
            # merge safety: an import without a plan keeps / defaults it
            self.boot(VIEWPORTS[0], dict(base, plan=[0, 2, 4]))
            if self.state().get("plan") != [0, 2, 4]:
                probs.append("stored plan [0,2,4] was rewritten on load")
        finally:
            self.unfreeze()
        return not probs, probs[:10] or out

    # ---------- 13 next workout is by rotation, not weekday ----------
    def c_nextday(self):
        P = self.prog(); probs, out = [], []
        D = lambda d: f"2026-12-{d:02d}"
        mkd = lambda d, day: self.mk(P, D(d), day, tick={})
        names = {k: v["name"] for k, v in P["days"].items()}
        cases = [  # (label, today(day-of-month), done sessions, expected day, planned?)
            ("Sat off-plan, nothing done", 12, [], 1, False),
            ("Sat off-plan, Day 1 done Mon", 12, [mkd(7, 1)], 2, False),
            ("Sat off-plan, Day 1+3 done", 12, [mkd(7, 1), mkd(11, 3)], 2, False),
            ("Sat off-plan, all 3 done (Day 3 last)", 12, [mkd(7, 1), mkd(9, 2), mkd(11, 3)], 1, False),
            ("Sat off-plan, only last week's Day 2", 12, [mkd(1, 2)], 1, False),
            ("Fri planned, Day 1 done Mon", 11, [mkd(7, 1)], 2, True),
            ("Wed planned, nothing done", 9, [], 1, True),
            ("Wed planned, Day 2 done Tue", 9, [mkd(8, 2)], 1, True),
        ]
        try:
            for label, day, sess, want, planned in cases:
                self.freeze(2026, 12, day)
                self.boot(VIEWPORTS[1], {"start": "2026-12-07", "sessions": sess})
                txt = self.ev("document.querySelector('.card').innerText")
                if planned:
                    ok = f"TODAY · DAY {want}" in txt.upper().replace("TODAY ·", "TODAY ·") and names[str(want)] in txt and not self.has("button", "Feel like training")
                    sel = ".card [data-a=start]"
                else:
                    ok = "REST DAY" in txt.upper() and f"Feel like training today? Do Day {want}" in txt
                    sel = ".card [data-a=start]"
                if not ok:
                    probs.append(f"{label}: card shows {txt[:90]!r}"); continue
                self.click(sel); self.settle()
                a = [s for s in self.state()["sessions"] if not s["done"]]
                if len(a) != 1 or a[0]["day"] != want or a[0]["date"] != D(day):
                    probs.append(f"{label}: started {a} (want Day {want})")
                out.append(f"{label} -> Day {want}")
            # done today: no extra button
            self.freeze(2026, 12, 12)
            self.boot(VIEWPORTS[1], {"start": "2026-12-07", "sessions": [mkd(12, 1)]})
            txt = self.ev("document.querySelector('.card').innerText")
            if "Workout done" not in txt or self.has("button", "Feel like training"):
                probs.append(f"done today card wrong: {txt[:80]!r}")
            # hero copy: two lines, no full stops (week 1 and week 8)
            for start, want in (("2026-12-07", "2 sets of everything\nKeep it easy"), ("2026-10-19", "Steady wins")):
                self.freeze(2026, 12, 11)
                self.boot(VIEWPORTS[0], {"start": start})
                t = self.ev("document.querySelector('.hero .small').innerText")
                if t != want:
                    probs.append(f"hero subtitle {t!r} != {want!r}")
                m = self.fitm()
                if m["sh"] > m["ih"]:
                    probs.append(f"hero change made Home scroll {m['sh']}>{m['ih']}")
            # weekly ring/hearts stay /3
            self.boot(VIEWPORTS[0], {"start": "2026-12-07", "sessions": [mkd(7, 1)]})
            if "/3" not in self.ev("document.querySelector('.wring').innerText.replace(/\\s/g,'')"):
                probs.append("weekly ring no longer /3")
        finally:
            self.unfreeze()
        return not probs, probs[:10] or out + ["done today shows Done with no extra button; hero 2 lines / no full stops; ring stays /3"]

    # ---------- 14 no page scroll on every non-Progress screen ----------
    def c_noscroll(self):
        P = self.prog(); probs, n = [], 0
        D = lambda d: f"2026-12-{d:02d}"
        note = "Seat 4, back pad 3, handles wide, left foot forward, strap loose, grip soft"[:80]
        notes = {i: note for i in P["ex"]}
        base = {"start": "2026-10-19", "plan": [1, 3, 5], "notes": notes, "form": {"on": False, "log": []}}
        peek = []

        def chk(tag):
            nonlocal n
            m = self.fitm(); n += 1
            if m["sh"] > m["ih"] or m["bsh"] > m["ih"]:
                probs.append(f"{tag}: page scrolls (scrollHeight {m['sh']} > innerHeight {m['ih']})")
            if m["sheet"] and (m["top"] < -0.5 or m["bottom"] > m["ih"] + 0.5):
                probs.append(f"{tag}: sheet leaves the screen (top {m['top']:.0f} bottom {m['bottom']:.0f} of {m['ih']})")
            return m

        home_sess = [self.mk(P, D(7), 1, tick={}, pain="bad"), self.mk(P, D(9), 3, tick={}, pain="bad")]
        day2_done = [self.mk(P, D(9), 2, tick={})]
        vp3 = VIEWPORTS + [(412, 915)]
        try:
            for vp in vp3:
                tg = f"{vp[0]}x{vp[1]}"
                self.unfreeze()
                self.set_viewport(*vp); self.fresh(1, auth=False); chk(tg + " login")
                self.freeze(2026, 12, 11)
                self.boot(vp, dict(base, sessions=home_sess))
                m = chk(tg + " home (Day 2, 6 exercises, week 8, soreness banner)")
                pl = self.ev("(()=>{const p=document.querySelector('.plist');return p&&[p.scrollHeight,p.clientHeight,getComputedStyle(p).overflowY]})()")
                if not pl:
                    probs.append(f"{tg}: plan list missing")
                else:
                    peek.append(f"{tg} plan list box {pl[1]}px of {pl[0]}px")
                for k in ("doctor", "notes", "backup", "request", "pick", "plan"):
                    self.click(f"[data-a=sheet][data-k={k}]"); self.sleep(0.25); chk(f"{tg} sheet {k}"); self.close_sheet()
                self.click(".prow"); self.sleep(0.25); chk(tg + " sheet how-to"); self.close_sheet()
                self.click("[data-a=swim]"); self.sleep(0.25); chk(tg + " sheet swim"); self.close_sheet()
                # tapping a plan row then closing keeps the list capped (no page scroll after re-render)
                chk(tg + " home after sheets")
                self.boot(vp, dict(base, sessions=day2_done))
                self.click(".strip .dot.gym"); self.sleep(0.3); chk(tg + " history day sheet (13 rows)"); self.close_sheet()
                self.freeze(2026, 12, 12)
                self.boot(vp, dict(base, sessions=home_sess)); chk(tg + " home rest day + Feel like training")
                self.freeze(2026, 12, 11)
                self.boot(vp, dict(base, sessions=home_sess + [self.mk(P, D(11), 2, done=False, tick={}, pos=3)])); chk(tg + " home in progress")
                self.boot(vp, dict(base, sessions=home_sess + [self.mk(P, D(11), 2, tick={})])); chk(tg + " home done today")
                # exercise screens of Days 1, 2 and 3 at week 8 (4 sets) with long setup notes
                for day in (1, 2, 3):
                    act = self.mk(P, D(11), day, done=False, tick={i: -1 for i in P["ex"]}, pos=0)
                    self.boot(vp, dict(base, sessions=(home_sess if day == 2 else day2_done) + [act]))
                    ids = P["warmup"] + P["days"][str(day)]["main"] + P["finisher"]
                    for idx, eid in enumerate(ids):
                        self.settle(); chk(f"{tg} Day {day} exercise {idx+1} {eid}")
                        if day == 2 and idx in (3, 4):
                            for k in ("overview", "swap", "setup", "tempo", "find"):
                                if self.has(f"[data-a=sheet][data-k={k}]"):
                                    self.click(f"[data-a=sheet][data-k={k}]"); self.sleep(0.4); chk(f"{tg} sheet {k} on {eid}"); self.close_sheet()
                        if idx < len(ids) - 1:
                            self.click(".bar [data-a=next]")
                    if day != 2:
                        continue
                    self.click(".bar [data-a=next]"); self.sleep(0.3)
                    if not self.has(".sheet [data-a=finishanyway]"):
                        probs.append(f"{tg}: finish-check sheet did not open")
                    else:
                        m = chk(tg + " finish-check sheet (13 incomplete)")
                    peek.append(f"{tg} finish-check list {self.ev('(()=>{const l=document.querySelector(\".fclist\");return l.clientHeight+\"/\"+l.scrollHeight})()')}")
                # finish screen worst case: many personal bests + skipped + one not done
                prev = self.mk(P, "2026-11-30", 2, add=-5)
                cur = self.mk(P, D(11), 2, done=False, add=0, skipped=(P["days"]["2"]["main"][1],), tick={P["days"]["2"]["main"][2]: -1}, fin=True)
                self.boot(vp, dict(base, sessions=[prev, cur])); chk(tg + " finish screen (bests + skipped + not done)")
        finally:
            self.unfreeze()
        return not probs, probs[:12] or [f"{n} screens/sheets (incl. Days 1-3 at week 8) x 3 phones (360x640, 390x844, 412x915): page never scrolls, sheets stay on screen"] + peek[:4]

    # ---------- 15 finish confirmation ----------
    def c_finish(self):
        P = self.prog(); probs, out = [], []
        import datetime
        today = datetime.date.today().isoformat()
        main = P["days"]["1"]["main"]; nm = lambda i: P["ex"][i]["name"]
        n2 = P["ex"][main[2]].get("sets12") or 1
        base = {"start": today}
        part = {main[1]: -1, main[2]: 1}
        rows = lambda: self.ev("[...document.querySelectorAll('.sheet .fclist .ovrow')].map(r=>[r.querySelector('b').textContent,r.querySelector('.small').textContent.trim()])")
        for vp in VIEWPORTS:
            tg = f"{vp[0]}x{vp[1]}"
            self.boot(vp, dict(base, sessions=[self.mk(P, today, 1, done=False, tick=part)]))
            self.click(".bar [data-a=next]"); self.sleep(0.3)
            want = [[nm(main[1]), "not started"], [nm(main[2]), f"1 of {n2} sets"]]
            got = rows()
            if got != want:
                probs.append(f"{tg}: sheet rows {got} != {want}")
            t = self.ev("document.querySelector('.sheet').innerText")
            for s in ("Almost there", "These still have sets left:", "Go back and finish them", "Finish anyway"):
                if s not in t:
                    probs.append(f"{tg}: sheet missing {s!r}")
            m = self.fitm()
            if m["sh"] > m["ih"] or m["bottom"] > m["ih"] + 0.5:
                probs.append(f"{tg}: finish sheet does not fit")
            if self.snap()["fin"]:
                probs.append(f"{tg}: went to finish screen behind the sheet")
            # tap a row -> lands on that exercise
            self.click(".sheet .fclist .ovrow", nm(main[2])); self.settle()
            if self.snap()["name"] != nm(main[2]) or self.has(".sheet"):
                probs.append(f"{tg}: row tap landed on {self.snap()['name']!r}")
            # primary -> first incomplete
            self.boot(vp, dict(base, sessions=[self.mk(P, today, 1, done=False, tick=part)]))
            self.click(".bar [data-a=next]"); self.sleep(0.3); self.click(".sheet [data-a=gofirst]"); self.settle()
            if self.snap()["name"] != nm(main[1]):
                probs.append(f"{tg}: 'Go back and finish them' landed on {self.snap()['name']!r}")
            # Finish anyway -> finish screen, logs kept; Back works
            self.boot(vp, dict(base, sessions=[self.mk(P, today, 1, done=False, tick=part)]))
            before = json.dumps(self.state()["sessions"][0]["log"], sort_keys=True)
            self.click(".bar [data-a=next]"); self.sleep(0.3); self.click(".sheet [data-a=finishanyway]"); self.settle()
            st = self.state()["sessions"][0]
            if not self.snap()["fin"] or json.dumps(st["log"], sort_keys=True) != before or st["done"]:
                probs.append(f"{tg}: Finish anyway wrong (fin={self.snap()['fin']} logs kept={json.dumps(st['log'], sort_keys=True) == before})")
            self.click("[data-a=back]"); self.settle()
            if self.snap()["fin"] or not self.snap()["name"]:
                probs.append(f"{tg}: Back from the finish screen broke")
            # overview marks incomplete
            self.boot(vp, dict(base, sessions=[self.mk(P, today, 1, done=False, tick=part)]))
            self.click("[data-a=sheet][data-k=overview]"); self.sleep(0.3)
            inc = self.ev("document.querySelectorAll('.sheet .ovrow.inc').length")
            if inc != 2:
                probs.append(f"{tg}: overview marks {inc} incomplete (want 2)")
            self.close_sheet()
            # complete workout, and one using Skip: straight to finish screen, no sheet
            for label, S1 in (("complete", self.mk(P, today, 1, done=False)),
                              ("using Skip", self.mk(P, today, 1, done=False, tick={main[1]: 0, main[2]: 1}, skipped=(main[1], main[2])))):
                self.boot(vp, dict(base, sessions=[S1]))
                self.click(".bar [data-a=next]"); self.sleep(0.3)
                if self.has(".sheet") or not self.snap()["fin"]:
                    probs.append(f"{tg}: {label} workout showed a sheet / no finish screen")
            out.append(f"{tg}: exactly the 2 incomplete rows with counts, row tap + Go back land on the right exercise, Finish anyway keeps logs, complete/Skip show no sheet")
        return not probs, probs[:10] or out

    # ---------- 16 body check-in chart ----------
    def c_body(self):
        P = self.prog(); probs, out = [], []
        sess = [self.mk(P, "2026-11-20", 1, tick={})]
        def B(n, waist):
            return [dict({"d": f"2026-11-{20+i:02d}", "kg": 60 + i * 0.4}, **({"waist": 70 - i * 0.5} if waist else {})) for i in range(n)]
        for vp in VIEWPORTS:
            tg = f"{vp[0]}x{vp[1]}"
            for n, waist in ((0, False), (1, False), (5, False), (5, True)):
                self.boot(vp, {"sessions": sess, "start": "2026-11-20", "body": B(n, waist)})
                self.click(".nav [data-a=go][data-k=progress]"); self.settle()
                q = lambda js: self.ev(f"(()=>{{const b=document.querySelector('.bodychart');return {js}}})()")
                txt = self.ev("document.body.innerText")
                has = q("!!b")
                if n == 0:
                    if has or "Add another check-in" in txt:
                        probs.append(f"{tg}: 0 entries should show nothing extra")
                    continue
                paths = q("b.querySelectorAll('svg path[stroke]').length"); pts = q("b.querySelectorAll('circle.pt').length")
                chips = q("b.querySelectorAll('.bchips .chip').length"); best = q("/BEST/.test(b.innerText)")
                add = "Add another check-in to see your line" in txt
                if n == 1 and (paths != 0 or pts != 1 or not add):
                    probs.append(f"{tg}: 1 entry: line={paths} points={pts} hint={add}")
                if n == 5 and (paths != 1 or pts != 5 or add or best):
                    probs.append(f"{tg}: 5 entries: line={paths} points={pts} hint={add} BEST={best}")
                if n == 5 and bool(chips) != waist:
                    probs.append(f"{tg}: toggle chips={chips} with waist={waist}")
                self.click(".bodychart g[data-a=bpt]"); self.sleep(0.2)
                tip = q("[...b.querySelectorAll('svg text')].map(t=>t.textContent).find(t=>/ · /.test(t))||''")
                if "kg" not in tip or "cm" in tip:
                    probs.append(f"{tg}: n={n} waist={waist} tooltip {tip!r} should be kg")
                if waist and n == 5:
                    self.click(".bodychart .chip", "Waist"); self.sleep(0.2)
                    self.click(".bodychart g[data-a=bpt]"); self.sleep(0.2)
                    tip = q("[...b.querySelectorAll('svg text')].map(t=>t.textContent).find(t=>/ · /.test(t))||''")
                    paths = q("b.querySelectorAll('svg path[stroke]').length")
                    if "cm" not in tip or "kg" in tip or paths != 1:
                        probs.append(f"{tg}: waist toggle tooltip {tip!r}, lines={paths}")
                out.append(f"{tg} n={n}{'+waist' if waist else ''}: line={paths} points={pts}")
        return not probs, probs[:10] or ["0 entries: nothing extra; 1: single point + hint; 5: one line, 5 points, tap shows kg tooltip; waist toggle switches to cm, one line at a time, no BEST label"]

    # ---------- 17 Aim for / Last time boxes hug content and never re-wrap ----------
    def c_aim(self):
        P = self.prog(); probs, n = [], 0
        JS_T = r"""(()=>{const b=[...document.querySelectorAll('.target>div')];return b.map(x=>{const r=x.getBoundingClientRect(),k=x.lastElementChild.getBoundingClientRect();
          const ls=[...x.querySelectorAll('.tv,.ts')];return {h:r.height,gap:r.bottom-k.bottom,wrap:ls.some(l=>l.getBoundingClientRect().height>26),cut:ls.some(l=>l.scrollWidth>l.clientWidth),mh:getComputedStyle(x).minHeight}})})()"""
        heights = []
        for vp, ns, days in ((VIEWPORTS[0], (0, 4), (1, 2, 3)), (VIEWPORTS[1], (4,), (2,))):
            for ns_ in ns:
                for day in days:
                    self.set_viewport(*vp); self.fresh(ns_); self.start_day(day)
                    d = P["days"][str(day)]
                    for i, eid in enumerate(P["warmup"] + d["main"] + P["finisher"]):
                        self.settle()
                        if self.has(".target"):
                            b = self.ev(JS_T); n += 1; tag = f"{vp[0]}x{vp[1]} n={ns_} day{day} {eid}"
                            if len({round(x['h'], 1) for x in b}) > 1:
                                probs.append(f"{tag}: box heights differ {[x['h'] for x in b]}")
                            if any(x["gap"] > 12.01 for x in b):
                                probs.append(f"{tag}: gap under text {[round(x['gap'],1) for x in b]} > 12px")
                            if any(x["wrap"] or x["cut"] for x in b):
                                probs.append(f"{tag}: text wraps or is cut off")
                            if any(x["mh"] not in ("0px", "auto", "normal") for x in b):
                                probs.append(f"{tag}: still has min-height {b[0]['mh']}")
                            heights.append((round(b[0]['h']), round(b[0]['gap'], 1)))
                        self.click(".bar [data-a=next]", wait=False); self.sleep(0.05)
        hs = sorted({h for h, _ in heights}); gp = max(g for _, g in heights)
        return not probs, probs[:10] or [f"{n} Aim-for/Last-time rows: boxes equal height {hs}px, max gap under text {gp}px (<=12), single-line, no min-height"]

    # ---------- 18 swim details sheet ----------
    def c_swim(self):
        P = self.prog(); probs, out = [], []
        D = lambda d: f"2026-12-{d:02d}"
        base = {"start": "2026-12-07", "sessions": [self.mk(P, D(7), 1, tick={})], "swims": [D(8)]}  # old-format string swim
        jstate = lambda: self.state()
        self.freeze(2026, 12, 9)
        try:
            for vp in VIEWPORTS:
                tg = f"{vp[0]}x{vp[1]}"
                self.boot(vp, base)
                if not self.ev("[...document.querySelectorAll('.strip .dot')][1].classList.contains('swim')"):
                    probs.append(f"{tg}: old-format string swim does not render in the strip")
                self.click("[data-a=swim]"); self.sleep(0.3)
                st = jstate()
                t = self.ev("document.querySelector('.sheet h2').textContent")
                if D(9) not in st["swims"] or "Nice swim" not in t or st.get("swimInfo"):
                    probs.append(f"{tg}: swim not logged on tap / title {t!r} / info {st.get('swimInfo')}")
                m = self.fitm()
                if m["sh"] > m["ih"] or m["top"] < 0 or m["bottom"] > m["ih"] + 0.5:
                    probs.append(f"{tg}: swim sheet does not fit {m}")
                self.click(".sheet [data-a=closesheet]", "Just log it"); self.sleep(0.2)
                if D(9) not in jstate()["swims"] or self.has(".sheet"):
                    probs.append(f"{tg}: 'Just log it' lost the swim")
                self.click(".nav [data-a=go][data-k=progress]"); self.settle()
                if "🏊 2" not in self.ev("document.querySelector('.wk').innerText"):
                    probs.append(f"{tg}: Progress swim count not 2: {self.ev('document.querySelector(\".wk\").innerText')!r}")
                if self.has(".swl"):
                    probs.append(f"{tg}: swim line shown without details")
                self.click(".nav [data-a=go][data-k=home]"); self.settle()
                # edit with details
                self.click("[data-a=swim]"); self.sleep(0.3)
                if "Swim details" not in self.ev("document.querySelector('.sheet h2').textContent") or not self.has(".sheet [data-a=swremove]"):
                    probs.append(f"{tg}: edit sheet title/remove missing")
                for _ in range(3):
                    self.click(".sheet [data-a=swstep][data-f=min][data-d=\"1\"]", wait=False); self.sleep(0.08)
                for _ in range(2):
                    self.click(".sheet [data-a=swstep][data-f=m][data-d=\"1\"]", wait=False); self.sleep(0.08)
                self.click(".sheet [data-a=swfeel][data-k=good]"); self.sleep(0.1)
                self.click(".sheet input[data-a=swnote]"); self.page.call("Input.insertText", text="easy lap"); self.sleep(0.1)
                self.click(".sheet [data-a=swsave]"); self.sleep(0.3)
                want = {"min": 15, "m": 50, "feel": "good", "note": "easy lap"}
                if (jstate().get("swimInfo") or {}).get(D(9)) != want:
                    probs.append(f"{tg}: saved details {(jstate().get('swimInfo') or {}).get(D(9))} != {want}")
                self.page.reload(); self.sleep(0.3); self.settle()
                if (jstate().get("swimInfo") or {}).get(D(9)) != want:
                    probs.append(f"{tg}: details did not persist")
                self.click(".nav [data-a=go][data-k=progress]"); self.settle()
                line = self.ev("(document.querySelector('.swl')||{}).textContent||''")
                if not all(x in line for x in ("15 min", "50 m", "good")):
                    probs.append(f"{tg}: Progress swim line {line!r}")
                self.click(".nav [data-a=go][data-k=home]"); self.settle()
                # re-open prefilled from the strip day, then remove
                self.click(".strip .dot.swim.today"); self.sleep(0.3)
                pre = self.ev("(()=>{const q=s=>document.querySelector('.sheet '+s);return [q('[data-f=min][data-a=swtype]').value,q('[data-f=m][data-a=swtype]').value,q('.opt.on')&&q('.opt.on').dataset.k,q('[data-a=swnote]').value]})()")
                if pre != ["15", "50", "good", "easy lap"]:
                    probs.append(f"{tg}: not pre-filled {pre}")
                self.click(".sheet [data-a=swremove]"); self.sleep(0.3)
                st = jstate()
                if D(9) in st["swims"] or (st.get("swimInfo") or {}).get(D(9)) or not self.ev("![...document.querySelectorAll('.strip .dot')][2].classList.contains('swim')"):
                    probs.append(f"{tg}: remove did not clear the swim")
                if D(8) not in st["swims"]:
                    probs.append(f"{tg}: remove touched another day")
                out.append(f"{tg}: no-details swim counted, details saved + persist + shown in Progress, edit pre-filled, remove works, sheet fits")
            # sanitizer: hostile / oversized details are capped and escaped
            hostile = dict(base, swimInfo={D(8): {"min": 1e9, "m": -5, "feel": "<img src=x>", "note": "<b>x</b>" * 60}, "nope": {"min": 5}, D(10): {"min": 9}})
            self.boot(VIEWPORTS[1], hostile)
            self.click(".nav [data-a=go][data-k=progress]"); self.settle()
            html = self.ev("(document.querySelector('.swl')||{innerHTML:''}).innerHTML")
            if "600 min" not in html or "<b>" in html or "<img" in html or "&lt;b&gt;" not in html:
                probs.append(f"hostile swim details not capped/escaped: {html[:160]!r}")
        finally:
            self.unfreeze()
        return not probs, probs[:10] or out + ["hostile details capped (600 min) and escaped; info for non-swim dates dropped"]

    # ---------- 简体中文 (i18n) ----------
    ZH_ALLOWED = {"YouTube", "Eugene"}  # the only Latin words allowed on a zh screen (a video site and the owner's name). kg / cm / EN are 2 letters and never match the 3+ letter scan.
    JS_TEXT = r"""(()=>{const out=[],add=(w,s)=>{if(s&&String(s).trim())out.push([w,String(s)])};
      add('text',document.body.innerText);add('title',document.title);
      document.querySelectorAll('svg text').forEach(e=>add('svg',e.textContent));
      document.querySelectorAll('[placeholder]').forEach(e=>add('placeholder',e.getAttribute('placeholder')));
      document.querySelectorAll('[aria-label]').forEach(e=>add('aria-label',e.getAttribute('aria-label')));
      document.querySelectorAll('img[alt]').forEach(e=>add('alt',e.getAttribute('alt')));
      document.querySelectorAll('iframe[title]').forEach(e=>add('iframe-title',e.title));
      const t=document.getElementById('toast');if(t&&t.classList.contains('show'))add('toast',t.textContent);
      return out})()"""

    def leaks(self, tag):
        """English words (3+ letters) visible/announced on the current zh screen"""
        out = []
        for where, txt in self.ev(self.JS_TEXT):
            for m in re.finditer(r"[A-Za-z]{3,}", txt):
                if m.group(0) not in self.ZH_ALLOWED:
                    out.append(f"{tag} [{where}]: {m.group(0)!r} in ...{txt[max(0, m.start()-18):m.end()+18]!r}".replace("\n", " "))
        return out

    def zh(self, fn):
        self.lang = "zh"
        try:
            return fn()
        finally:
            self.lang = None

    def c_i18n_tables(self):
        """every i18n key in both languages, every key used by app.js exists, zh content for all exercises"""
        P = self.prog(); probs = []
        I = self.ev("window.I18N")
        en, zh = I["en"], I["zh"]
        if set(en) != set(zh):
            probs.append(f"keys differ: only en {sorted(set(en)-set(zh))[:6]}, only zh {sorted(set(zh)-set(en))[:6]}")
        kinds = self.ev("(()=>{const o={};for(const k of Object.keys(I18N.en))o[k]=[typeof I18N.en[k],typeof I18N.zh[k],Array.isArray(I18N.en[k]),Array.isArray(I18N.zh[k]),String(I18N.zh[k]).length?1:0];return o})()")
        for k, v in kinds.items():
            if v[0] != v[1] or v[2] != v[3] or not v[4]:
                probs.append(f"key {k!r}: en/zh differ in type or zh empty {v}")
        # zh text of plain strings has some Chinese in it (not an English copy left behind)
        same = [k for k in en if isinstance(en[k], str) and en[k] == zh.get(k) and re.search(r"[A-Za-z]{3,}", en[k])]
        if same:
            probs.append(f"zh equals English for: {same[:8]}")
        src = self.fetch_text("app.js")
        used = set(re.findall(r"\bt\('([A-Za-z0-9_.\-]+)'", src)) | set(re.findall(r"\bU\('([a-z]+)'\)", src) and ['u.' + x for x in re.findall(r"\bU\('([a-z]+)'\)", src)])
        for k in sorted(x for x in used if not x.endswith(".")):
            if k not in en or k not in zh:
                probs.append(f"app.js uses t('{k}') but the key is missing")
        need = ["blk.Warm-up", "blk.Main", "blk.Finisher", "blk.Extra", "fe.easy", "fe.good", "fe.tough", "fw.easy", "fw.good", "fw.tough", "st.new", "st.working", "st.done", "st.flagged",
                "u.kg", "u.reps", "u.holds", "u.cm", "u.min", "u.m", "u.s", "kMachine", "kBody", "kDumbbell", "kTimed", "kBike"]
        probs += [f"dynamic key {k} missing" for k in need if k not in en or k not in zh]
        # program.js zh overlay
        ex, z = P["ex"], (P.get("zh") or {})
        zex = z.get("ex") or {}
        if len(ex) != 23:
            probs.append(f"expected 23 exercises, found {len(ex)}")
        cjk = re.compile(r"[\u4e00-\u9fff]")
        for i, e in ex.items():
            ze = zex.get(i)
            if not ze:
                probs.append(f"{i}: no zh entry"); continue
            if not cjk.search(ze.get("name", "")) or ze["name"] == e["name"]:
                probs.append(f"{i}: zh name missing/untranslated {ze.get('name')!r}")
            if not cjk.search(ze.get("how", "")):
                probs.append(f"{i}: zh how-to missing")
            for f in ("find", "note", "tempo"):
                if bool(e.get(f)) != bool(ze.get(f)):
                    probs.append(f"{i}: '{f}' present in one language only")
            if sorted((e.get("alts") or {})) != sorted(ze.get("alts") or {}):
                probs.append(f"{i}: zh alts ids differ from English {sorted(e.get('alts') or {})} vs {sorted(ze.get('alts') or {})}")
            for a, why in (ze.get("alts") or {}).items():
                if not cjk.search(why):
                    probs.append(f"{i}: zh alt {a} not translated")
            for f, v in ze.items():
                vs = list(v.values()) if isinstance(v, dict) else [v]
                for x in vs:
                    for m in re.finditer(r"[A-Za-z]{3,}", str(x)):
                        probs.append(f"{i}.{f}: Latin word {m.group(0)!r} in zh text")
        for c in P["cues"]:
            if not cjk.search((z.get("cues") or {}).get(c, "")):
                probs.append(f"cue {c}: no zh text")
        for d in P["days"]:
            if not cjk.search((z.get("days") or {}).get(d, "")):
                probs.append(f"day {d}: no zh name")
        banned = [("俯卧撑", r"俯卧撑"), ("引体向上", r"引体向上"), ("硬拉", r"硬拉"), ("杠铃深蹲", r"杠铃.{0,2}深蹲|深蹲.{0,2}杠铃"), ("弯举 (arm curl; 腿弯举 and 腕弯举 are in the plan)", r"(?<![腿腕])弯举"),
                  ("臂屈伸/双杠", r"臂屈伸|双杠"), ("卷腹机", r"卷腹机|腹肌机")]
        for i, ze in zex.items():
            for label, rx in banned:
                if re.search(rx, ze.get("name", "")):
                    probs.append(f"banned exercise '{label}' in zh name of {i}: {ze['name']}")
        cred = json.loads(self.fetch_text("machines/credits.json"))
        for i, c in cred.items():
            if not cjk.search(c.get("shows_zh", "")):
                probs.append(f"credits.json {i}: shows_zh missing")
        if re.search(r"\b(lbs?|pounds?|磅)\b|磅", self.fetch_text("i18n.js")):
            probs.append("non-kg unit in i18n.js")
        html = self.fetch_text("index.html"); swj = self.fetch_text("sw.js")
        if html.find("i18n.js") < 0 or html.find("i18n.js") > html.find("app.js"):
            probs.append("index.html must load i18n.js before app.js")
        if "'i18n.js'" not in swj:
            probs.append("sw.js FILES does not list i18n.js")
        m = re.search(r"gb-v(\d+)", swj)
        if not m or int(m.group(1)) <= 28:
            probs.append(f"sw.js cache name not bumped past gb-v28: {m and m.group(0)}")
        if re.search(r"<script(?![^>]*\bsrc=)", html):
            probs.append("inline <script> in index.html (CSP)")
        if not m or int(m.group(1)) < 30:
            probs.append(f"sw.js cache not bumped to gb-v30: {m and m.group(0)}")
        app = self.fetch_text("app.js")
        if not re.search(r"body\.length < \(/\[[^\]]*\\u3400-\\u9fff[^\]]*\]/\.test\(body\) \? 2 : 3\)", app):
            probs.append("request form length check is not CJK-aware (2 chars for CJK, 3 for latin)")
        if "hl=zh-CN" not in app:
            probs.append("YouTube embed has no hl=zh-CN for zh")
        for old in ("经常拿不稳东西", "器械负重", "手腕静力支撑", "腕屈曲", "腕伸展", "拇指向上举"):
            if old in self.fetch_text("i18n.js") + self.fetch_text("program.js"):
                probs.append(f"superseded zh wording still present: {old}")
        return not probs, probs[:12] or [f"{len(en)} i18n keys identical in en/zh (types match), all t('..') keys used by app.js exist; zh name/how for all {len(ex)} exercises, alts/find/note/tempo/cues/days/photo captions translated; no banned zh moves; sw.js lists i18n.js ({m.group(0)})"]

    def zh_screens(self):
        """check: visit every screen and sheet in 简体中文 and collect leaked English words"""
        P = self.prog(); probs, n = [], 0
        D = lambda d: f"2026-12-{d:02d}"
        notes = {}
        base = {"start": "2026-10-19", "plan": [1, 3, 5], "lang": "zh"}
        vp = VIEWPORTS[1]

        def scan(tag):
            nonlocal n
            n += 1
            if self.verbose:
                print("   scan", tag); sys.stdout.flush()
            probs.extend(self.leaks(tag))

        def sheet(k, tag=None):
            self.click(f"[data-a=sheet][data-k={k}]"); self.sleep(0.3); scan(tag or "sheet " + k); self.close_sheet()

        self.set_viewport(*vp); self.unfreeze()
        # control: the scanner must really see English (an English home screen has plenty of it)
        self.boot(vp, dict(base, lang="en", sessions=[]))
        if len(self.leaks("control")) < 5:
            probs.append("scanner self-test failed: an English screen shows <5 English words")
        # login (role from the invite decides the language; no state yet) + its error messages
        self.page.goto(self.base)
        self.ev("(()=>{localStorage.clear();localStorage.setItem('gymbuddy.role','athlete')})()"); self.page.reload(); self.sleep(0.4); self.settle()
        if not self.snap()["login"]:
            probs.append("login screen not shown")
        scan("login")
        self.click("[data-a=enter]"); self.sleep(0.3); scan("login empty code error")
        self.ev("(()=>{const i=document.getElementById('code');i.value='abc';i.dispatchEvent(new Event('input',{bubbles:true}))})()")
        self.click("[data-a=enter]"); self.sleep(0.8); scan("login network error")
        # home in several states
        hs = [self.mk(P, D(7), 1, tick={}, pain="bad"), self.mk(P, D(9), 3, tick={}, pain="bad")]
        self.freeze(2026, 12, 11)
        sw = {"swims": [D(8), D(10)], "swimInfo": {D(8): {"min": 30, "m": 800, "feel": "good", "note": "很舒服"}}}
        try:
            self.boot(vp, dict(base, sessions=hs, **sw)); scan("home (planned day, soreness banner, week strip)")
            for k in ("doctor", "notes", "backup", "request", "pick", "plan"):
                sheet(k)
            self.click(".prow"); self.sleep(0.3); scan("sheet how-to"); self.close_sheet()
            self.click("[data-a=swim]"); self.sleep(0.3); scan("sheet swim (edit)"); self.close_sheet()
            self.click(".strip .dot.gym"); self.sleep(0.3); scan("sheet day (history)"); self.close_sheet()
            self.click("[data-a=swimday]"); self.sleep(0.3); scan("sheet swim from strip"); self.close_sheet()
            self.boot(vp, dict(base, sessions=hs + [self.mk(P, D(11), 2, done=False, tick={}, pos=3)])); scan("home in progress")
            self.boot(vp, dict(base, sessions=hs + [self.mk(P, D(11), 2, tick={})])); scan("home done today")
            self.freeze(2026, 12, 12)
            self.boot(vp, dict(base, sessions=hs)); scan("home rest day")
            self.freeze(2026, 12, 10)  # Thursday, a swim day (2,4,6) that is not planned
            self.boot(vp, dict(base, sessions=hs)); scan("home swim day")
            self.freeze(2026, 12, 11)
            # first time ever: Before-you-start sheet, first-time hints
            self.boot(vp, dict(base, sessions=[], seen=False, start=None))
            self.start_day(1); scan("exercise (first time) + intro sheet"); self.close_sheet()
            # every exercise screen of all 3 days (history seeded so 'Last time' shows) + the sheets that carry exercise text
            for day in (1, 2, 3):
                self.boot(vp, dict(base, sessions=hs + [self.mk(P, D(4), day, add=0)]))
                self.start_day(day)
                ids = P["warmup"] + P["days"][str(day)]["main"] + P["finisher"]
                for idx, eid in enumerate(ids):
                    self.settle(); scan(f"day{day} exercise {idx+1} {eid}")
                    for k in ("find", "setup", "tempo", "swap") if day == 1 or idx in range(3, 3 + len(P["days"][str(day)]["main"])) else ("find",):
                        if self.has(f"[data-a=sheet][data-k={k}]"):
                            self.click(f"[data-a=sheet][data-k={k}]"); self.sleep(0.45 if k == "find" else 0.25)
                            if k == "swap" and self.has("[data-a=altprev]"):
                                self.click("[data-a=altprev]"); self.sleep(0.2)
                            scan(f"day{day} {eid} sheet {k}"); self.close_sheet()
                    if idx < len(ids) - 1:
                        self.click(".bar [data-a=next]")
                    if day == 1 and idx == 2:
                        self.click("[data-a=video]"); self.sleep(0.3); scan("video open"); self.click("[data-a=video]")
                self.click(".bar [data-a=next]"); self.sleep(0.3)
                if self.has(".sheet [data-a=finishanyway]"):
                    scan(f"day{day} finish-check sheet")
            # overview, skip, toasts
            self.boot(vp, dict(base, sessions=hs)); self.start_day(2)
            self.click('[data-a=sheet][data-k=overview]'); self.sleep(0.25); scan("sheet overview"); self.close_sheet()
            self.click(".bar [data-a=skip]"); self.sleep(0.15); scan("skipped card + skip toast")
            self.click('[data-a=sheet][data-k=overview]'); self.sleep(0.25); scan("overview with skipped"); self.close_sheet()
            self.click(".bar [data-a=next]"); self.settle(); self.click(".setrow [data-a=check][data-i='0']"); self.sleep(0.2); scan("rest timer pill + ticked set")
            for _ in range(3):
                self.click(".bar [data-a=next]")
            self.settle()
            if self.has("[data-a=sheet][data-k=swap]"):
                self.click("[data-a=sheet][data-k=swap]"); self.sleep(0.25)
                if self.has("[data-a=useswap]"):
                    self.click("[data-a=useswap]"); self.sleep(0.2); scan("swapped screen + toast")
                    if self.has("[data-a=unswap]"):
                        self.click("[data-a=unswap]"); self.sleep(0.2); scan("unswap toast")
            if self.has("[data-a=sheet][data-k=swap]"):
                self.click("[data-a=sheet][data-k=swap]"); self.sleep(0.25)
                if self.has("[data-a=later]"):
                    self.click("[data-a=later]"); self.sleep(0.2); scan("do-later toast")
            if self.has("[data-a=sheet][data-k=setup]"):
                self.click("[data-a=sheet][data-k=setup]"); self.sleep(0.25)
                self.ev("(()=>{const i=document.getElementById('setupin');i.value='座椅 4';i.dispatchEvent(new Event('input',{bubbles:true}))})()")
                self.click("[data-a=savesetup]"); self.sleep(0.2); scan("setup saved toast + pill")
            # finish screen (bests + skipped + not done) and its pain question
            prev = self.mk(P, "2026-11-30", 2, add=-5)
            cur = self.mk(P, D(11), 2, done=False, add=0, skipped=(P["days"]["2"]["main"][1],), tick={P["days"]["2"]["main"][2]: -1}, fin=True)
            self.boot(vp, dict(base, sessions=[prev, cur])); scan("finish screen")
            for k in ("none", "mild", "bad"):
                if not self.has(f"[data-a=pain][data-k={k}]"):
                    probs.append(f"finish screen: pain option {k} missing")
            self.click("[data-a=back]"); self.settle(); scan("back from finish")
            # progress with data: chart open, tooltip, history day, body check-in, swims
            body = [{"d": D(1), "kg": 55.5, "waist": 70}, {"d": D(5), "kg": 55.1, "waist": 69.5}, {"d": D(9), "kg": 54.8}]
            seeded = [self.mk(P, D(d), 1 + (d % 3), add=a, pain=pn) for d, a, pn in ((1, 0, "none"), (3, 2.5, "mild"), (5, 5, "bad"), (7, 7.5, "bad"), (9, 10, None))]
            self.boot(vp, dict(base, sessions=seeded, body=body, **sw))
            self.click(".nav [data-a=go][data-k=progress]"); self.settle(); scan("progress")
            self.click("[data-a=chart]"); self.sleep(0.4); self.click("g[data-a=pt]"); self.sleep(0.2); scan("progress chart + tooltip")
            self.click("[data-a=bm][data-k=waist]"); self.sleep(0.2); self.click("g[data-a=bpt]"); self.sleep(0.2); scan("body chart waist + tooltip")
            self.boot(vp, dict(base, sessions=[self.mk(P, D(9), 1)]))
            self.click(".nav [data-a=go][data-k=progress]"); self.settle(); scan("progress with 1 workout")
            self.boot(vp, dict(base, sessions=[]))
            self.click(".nav [data-a=go][data-k=progress]"); self.settle(); scan("progress empty")
            self.click("[data-a=bodysave]"); self.sleep(0.15); scan("body save without weight (toast)")
            # plan sheet: 4th day toast
            self.click(".foot [data-a=go], .nav [data-a=go][data-k=home]"); self.settle()
            self.click("[data-a=sheet][data-k=plan]"); self.sleep(0.25)
            self.ev("document.querySelectorAll('.chd-b:not(.on)')[0].click()"); self.sleep(0.15); scan("plan sheet: 4th day toast")
        finally:
            self.unfreeze()
        return not probs, probs[:12] or [f"{n} zh screens/sheets/toasts scanned (login+errors, home x6 states, every exercise of 3 days with find/setup/tempo/swap sheets, finish, progress, charts, body, history, swim): no English words (allowed: {sorted(self.ZH_ALLOWED)})"]

    def c_lang(self):
        """language: default by role, toggle in footer, persists across reload, comes back from a snapshot, bad values ignored"""
        P = self.prog(); probs, out = [], []
        self.set_viewport(*VIEWPORTS[1])

        def boot_raw(S=None, role=None, auth=True):
            self.page.goto(self.base)
            parts = ["localStorage.clear()", "localStorage.setItem('gymbuddy.photo','data:image/gif;base64,R0lGODlhAQABAAAAACw=')"]
            if auth:
                parts.append("localStorage.setItem('gymbuddy.auth'," + json.dumps(json.dumps(FAKE_AUTH)) + ")")
            if role:
                parts.append(f"localStorage.setItem('gymbuddy.role','{role}')")
            if S is not None:
                parts.append("localStorage.setItem('gymbuddy.v1'," + json.dumps(json.dumps(S)) + ")")
            self.ev("(()=>{" + ";".join(parts) + "})()")
            self.page.reload(); self.sleep(0.3); self.settle()
            return self.ev("document.documentElement.lang")
        snap = {"sessions": [], "swims": [], "seen": True, "start": None, "plan": [1, 3, 5], "t": int(time.time() * 1000)}
        got = {k: boot_raw(dict(snap), role=r) for k, r in (("athlete", "athlete"), ("tester", "tester"), ("admin", "admin"))}
        if got != {"athlete": "zh-CN", "tester": "en", "admin": "en"}:
            probs.append(f"default by role wrong (athlete->zh, tester/admin->en): {got}")
        out.append(f"default by role: {got}")
        # role unknown: follows the phone's language (an install made before roles were stored)
        ua = self.ev("navigator.userAgent")
        try:
            self.page.call("Emulation.setUserAgentOverride", userAgent=ua, acceptLanguage="zh-CN")
            zl = boot_raw(dict(snap)); nl = self.ev("navigator.language")
            self.page.call("Emulation.setUserAgentOverride", userAgent=ua, acceptLanguage="en-US")
            el = boot_raw(dict(snap))
            if nl.startswith("zh") and zl != "zh-CN":
                probs.append(f"unknown role with a zh phone should be zh, got {zl}")
            if el != "en":
                probs.append(f"unknown role with an English phone should be en, got {el}")
            out.append(f"unknown role: zh phone ({nl}) -> {zl}, en phone -> {el}")
        finally:
            self.page.call("Emulation.setUserAgentOverride", userAgent=ua, acceptLanguage="en-US")
        # saved choice beats role; garbage is ignored
        a = boot_raw(dict(snap, lang="en"), role="athlete"); b = boot_raw(dict(snap, lang="zh"), role="tester"); c = boot_raw(dict(snap, lang="fr<script>"), role="athlete")
        if (a, b, c) != ("en", "zh-CN", "zh-CN"):
            probs.append(f"saved lang vs role: {(a, b, c)} expected ('en','zh-CN','zh-CN')")
        out.append(f"snapshot lang beats role (en for athlete -> {a}, zh for tester -> {b}); invalid value ignored -> {c}")
        # toggle from the footer, persists across reload and lands in the snapshot that is synced
        boot_raw(dict(snap, lang="en"), role="tester")
        if not self.has(".foot [data-a=lang]"):
            probs.append("home footer has no language toggle")
        self.click(".foot [data-a=lang]"); self.sleep(0.3); self.settle()
        h1 = self.ev("document.querySelector('.hero h1').textContent"); st = self.state()
        if st.get("lang") != "zh" or self.ev("document.documentElement.lang") != "zh-CN" or not re.search(r"周.*第\d+周", h1):
            probs.append(f"toggle EN->zh failed: state lang {st.get('lang')!r}, hero {h1!r}")
        if self.ev("document.fonts&&getComputedStyle(document.body).fontFamily").find("PingFang") < 0:
            probs.append("zh font stack missing PingFang SC")
        self.page.reload(); self.sleep(0.3); self.settle()
        if self.ev("document.documentElement.lang") != "zh-CN" or self.state().get("lang") != "zh":
            probs.append("zh not kept after reload")
        self.click('.nav [data-a=go][data-k=progress]'); self.settle()
        if not self.has(".foot [data-a=lang]") or not self.has("h1", "进步"):
            probs.append("progress page: zh title or toggle missing")
        self.ev("document.querySelector('.foot [data-a=lang]').scrollIntoView({block:'center'})")  # on Progress the fixed nav bar covers the footer until she scrolls
        self.click(".foot [data-a=lang]"); self.sleep(0.3); self.settle()
        if self.state().get("lang") != "en" or not self.has("h1", "Progress"):
            probs.append(f"toggle zh->EN failed: lang={self.state().get('lang')!r} h1={self.ev('document.querySelector(\"h1\").textContent')!r}")
        self.page.reload(); self.sleep(0.3); self.settle()
        if self.ev("document.documentElement.lang") != "en":
            probs.append("EN not kept after reload")
        out.append(f"footer toggle EN->zh->EN, kept after reload, state.lang saved ({h1!r})")
        # the toggle changes only the language: workout data untouched
        s0 = dict(snap, sessions=[self.mk(P, "2026-12-01", 1)], lang="en")
        boot_raw(s0, role="tester"); self.click(".foot [data-a=lang]"); self.sleep(0.2)
        s1 = self.state()
        if s1["sessions"] != s0["sessions"] or s1.get("plan") != s0["plan"]:
            probs.append("toggling the language changed workout data")
        return not probs, probs[:10] or out

    def run(self):
        walks = []
        self.check("1 no JS errors on any screen (login, home, sheets, exercise, finish, progress)", self.c_screens)
        self.check("2 login screen shows when no auth", self.c_login)

        def w():
            for vp in VIEWPORTS:
                for day in (1, 2, 3):
                    walks.append(self.walk(day, vp))
            return True, ["walked"]
        self.check("3a walk Day 1/2/3 at 360x640 and 390x844 (no JS errors)", w)
        self.check("3b every exercise reachable via Next; fits viewport; +/- keeps layout still; no animations", lambda: self.c_fit(walks))
        self.check("4 tick persists after reload; in-progress workout resumes at same exercise", self.c_persist)
        self.check("5 Skip logs skipped; finish screen, pain choice, Save writes done", self.c_skip_finish)
        self.check("6 Progress renders with 0, 1 and 4 seeded sessions", self.c_progress)
        self.check("7 program.js sanity (ids, video ids, banned moves, kg only)", self.c_program)
        self.check("8 safety invariants in DOM (tingle banner, Skip, doctor link)", lambda: self.c_safety(walks))

        def swc():
            src = self.fetch_text("sw.js")
            r = self.ev("(()=>{try{new Function(" + json.dumps(src) + ");return 'ok'}catch(e){return String(e)}})()")
            files = re.search(r"FILES\s*=\s*(\[[^\]]*\])", src)
            probs = [] if r == "ok" else [f"sw.js does not parse: {r}"]
            if files:
                for f in json.loads(files.group(1).replace("'", '"')):
                    try:
                        urllib.request.urlopen(urljoin(self.base, f), timeout=10).read(1)
                    except Exception as e:  # noqa
                        probs.append(f"sw.js lists {f}: {e}")
            else:
                probs.append("FILES list not found in sw.js")
            return not probs, probs or ["sw.js parses; every FILES entry is served"]
        self.check("9 service worker parses; cached files exist", swc)
        self.check("10 Example photos: assets, button on every exercise, image loads, fits; credits moved to README", self.c_find)
        self.check("11 week strip: 7 equal columns, identical circles in 6 states (measured)", self.c_strip)
        self.check("12 Choose my 3 days: 3 of 7, saves, persists, strip follows, bad plans fall back", self.c_plan)
        self.check("13 next workout by rotation; off-plan 'Feel like training today'; hero copy", self.c_nextday)
        self.check("14 no page scroll on any non-Progress screen/sheet (360x640, 390x844, 412x915)", self.c_noscroll)
        self.check("15 finish confirmation: Almost there sheet, rows, jump, Finish anyway", self.c_finish)
        self.check("16 body check-in chart with 0, 1 and 5 entries (+ waist toggle)", self.c_body)
        self.check("17 Aim-for / Last-time boxes: equal, hug content, never wrap", self.c_aim)
        self.check("18 swim details sheet: optional, persists, shown in Progress, edit/remove, old swims", self.c_swim)
        # ---- 简体中文: the same gates, again in Chinese (the English run above is unchanged) ----
        walks_zh = []

        def wz():
            self.lang = "zh"
            try:
                for vp in VIEWPORTS:
                    for day in (1, 2, 3):
                        walks_zh.append(self.walk(day, vp))
            finally:
                self.lang = None
            return True, ["walked in zh"]
        self.check("19 i18n tables: every key in en+zh, program.js zh for all 23 exercises, photo captions, sw/index wiring", self.c_i18n_tables)
        self.check("20 language: default by role, footer toggle, persists across reload and snapshot, garbage ignored", self.c_lang)
        self.check("21 zh: no English words leak on any screen, sheet, toast or aria label", self.zh_screens)
        self.check("22a zh: walk Day 1/2/3 at 360x640 and 390x844 (no JS errors)", wz)
        self.check("22b zh: every exercise reachable; fits viewport; +/- keeps layout still; no animations", lambda: self.c_fit(walks_zh))
        self.check("22c zh: safety invariants (tingle banner, Skip, doctor link)", lambda: self.zh(lambda: self.c_safety(walks_zh, "zh")))
        self.check("23 zh: no page scroll on any non-Progress screen/sheet (360x640, 390x844, 412x915)", lambda: self.zh(self.c_noscroll))
        self.check("24 zh: week strip identical circles; Aim-for boxes never wrap", lambda: self.zh(lambda: (lambda a, b: (a[0] and b[0], a[1] + b[1]))(self.c_strip(), self.c_aim())))
        # ---- Form check (opt-in, experimental): docs/form-check-design.md ----
        self.check("25 form rules: synthetic fixtures give the expected reps/flags; no score without reps; FORM_EX safe", self.c_formrules)
        self.check("26 Form check OFF (default, legacy, off+history): zero form DOM, no camera, no model request, no cache", self.c_form_off)
        self.check("27 settings sheet: svg gear, labelled switch (>=44px, keyboard), experimental badge, blur, no scroll/flash; screenshots", self.c_settings)
        self.check("28 Form check ON: pill only on eligible moves, fits, +/- still; Progress form-trend card; hidden when OFF", self.c_form_on)
        self.check("29 form data: cleanSnap drops junk, legacy loads, pull merges by id, old backup keeps form", self.c_form_data)
        self.check("30 form flow: overlay, record/choose, numbers-only result, no score on failure, nothing sent", self.c_form_flow)
        self.check("31 zh: settings, Form check ON screens, card and result in Chinese", lambda: self.zh(lambda: (lambda a, b, c: (a[0] and b[0] and c[0], a[1] + b[1] + c[1]))(self.c_settings("zh"), self.c_form_on("zh"), self.c_form_flow("zh"))))
        self.check("32 week-8 Day 1 (4 sets) fits every phone with Form check OFF", self.c_wk8_fit)


def find_browser(explicit):
    cands = [explicit] if explicit else []
    cands += [os.environ.get("CHROME_PATH", ""),
              r"C:\Program Files\Google\Chrome\Application\chrome.exe", r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
              r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe", r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
              "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser",
              "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
    for c in cands:
        if c and os.path.exists(c):
            return c
    for n in ("chrome", "google-chrome", "chromium", "msedge"):
        p = shutil.which(n)
        if p:
            return p
    return None


def free_port():
    s = socket.socket(); s.bind(("127.0.0.1", 0)); p = s.getsockname()[1]; s.close(); return p


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--url", help="test an already-running server instead of serving the repo")
    ap.add_argument("--browser")
    ap.add_argument("--only", help="comma list of check numbers, e.g. 11,12 (debug only; the gate runs everything)")
    ap.add_argument("-v", "--verbose", action="store_true")
    a = ap.parse_args()
    chrome = find_browser(a.browser)
    if not chrome:
        print("BLOCKED: no Chrome/Edge found (use --browser PATH)"); return 2
    server = None
    if a.url:
        base = a.url.rstrip("/") + "/"
    else:
        port = free_port()
        server = subprocess.Popen([sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", ROOT],
                                  stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        base = f"http://127.0.0.1:{port}/"
    prof = tempfile.mkdtemp(prefix="gb-chrome-")
    cport = free_port()
    proc = None
    code = 2
    try:
        for _ in range(50):
            try:
                urllib.request.urlopen(base, timeout=2).read(1); break
            except Exception:
                time.sleep(0.1)
        else:
            print("BLOCKED: server not reachable at", base); return 2
        proc = subprocess.Popen([chrome, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check",
                                 "--disable-extensions", "--disable-background-networking", "--mute-audio",
                                 f"--user-data-dir={prof}", f"--remote-debugging-port={cport}", "about:blank"],
                                stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(100):
            try:
                urllib.request.urlopen(f"http://127.0.0.1:{cport}/json/version", timeout=1).read(); break
            except Exception:
                time.sleep(0.2)
        else:
            print("BLOCKED: browser did not start"); return 2
        print(f"Gym Buddy regression suite: {base}  browser: {os.path.basename(chrome)}")
        t0 = time.time()
        s = Suite(base, chrome, a.verbose)
        s.chrome_port = cport
        s.only = set(a.only.split(",")) if a.only else None
        s.start_page()
        s.run()
        bad = [r for r in s.results if not r[1]]
        print(f"\n{len(s.results)-len(bad)}/{len(s.results)} checks passed in {time.time()-t0:.0f}s -> {'PASS' if not bad else 'FAIL'}")
        code = 1 if bad else 0
    except CDPError as e:
        print("BLOCKED: browser/CDP failure:", e); code = 2
    finally:
        if proc:
            proc.terminate()
            try:
                proc.wait(10)
            except Exception:
                proc.kill()
        if server:
            server.terminate()
        shutil.rmtree(prof, ignore_errors=True)
    return code


if __name__ == "__main__":
    sys.exit(main())
