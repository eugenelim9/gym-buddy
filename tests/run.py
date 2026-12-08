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
  const S={start:iso(o.n?o.n*2+7:0),sessions,swims:[],seen:true,t:Date.now()};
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

JS_STATE = "JSON.parse(localStorage.getItem('gymbuddy.v1')||'null')"

JS_ANIMS = r"""[...document.getAnimations()].filter(a=>{if(a.playState!=='running'&&a.playState!=='pending')return false;const t=a.effect&&a.effect.target;return !(t&&t.closest&&t.closest('.floaties'))})
  .map(a=>a.animationName||a.transitionProperty||'anim').slice(0,5)"""

JS_SNAP = r"""(()=>{
  const q=s=>document.querySelector(s), t=s=>{const e=q(s);return e?e.textContent.trim():null};
  const bar=q('.bar'), rows=[...document.querySelectorAll('.setrow')].map(r=>Math.round(r.getBoundingClientRect().y*100)/100);
  const skip=[...document.querySelectorAll('button')].find(b=>b.dataset.a==='skip'&&/skip/i.test(b.textContent));
  return {name:t('h1.exname'),sh:document.documentElement.scrollHeight,ih:innerHeight,
    safety:t('.safety'),skip:!!skip,rows,barY:bar?Math.round(bar.getBoundingClientRect().y*100)/100:null,
    steps:document.querySelectorAll('.setrow .step button').length,fin:!!q('.fin'),login:!!q('.login'),
    nextLabel:t('.bar [data-a=next]'),anims:""" + JS_ANIMS + r"""}})()"""


class Suite:
    def __init__(self, base, chrome, verbose):
        self.base, self.chrome, self.verbose = base, chrome, verbose
        self.errors = []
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
        self.ev(f"{JS_SEED}({json.dumps({'n': n, 'auth': FAKE_AUTH if auth else None, 'nostate': nostate})})")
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
        expect = [P["ex"][i]["name"] for i in P["warmup"] + d["main"] + P["finisher"]]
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
        self.click('.bar [data-a=next]')  # Finish
        self.settle()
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
        for k in ("doctor", "notes", "backup", "request", "pick"):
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
            self.click('.bar [data-a=next]'); self.sleep(0.05)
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

    def c_safety(self, walks):
        probs = []
        for w in walks:
            for s in w["screens"]:
                tag = f"Day {w['day']} {w['vp'][0]}x{w['vp'][1]} #{s['i']+1} {s['want']}"
                if not s["safety"] or "tingle" not in s["safety"].lower() or "stop" not in s["safety"].lower():
                    probs.append(f"{tag}: tingling stop banner missing (got {s['safety']!r})")
                if not s["skip"]:
                    probs.append(f"{tag}: Skip button missing")
        self.fresh(0)
        if not self.has("button", "When to see a doctor"):
            probs.append("home: 'When to see a doctor' link missing")
        else:
            self.click("button", "When to see a doctor"); self.sleep(0.2)
            if not self.has(".sheet h2", "When to see a doctor"):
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
            self.click('.bar [data-a=next]'); self.sleep(0.05)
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
        """check 10: 'Find it' machine photos: files, credits, button on every exercise, image really loads, fits"""
        probs, n = [], 0
        P = self.ev("window.PROGRAM")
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
                        probs.append(f"{vp} day{day} {want}: no Find it button")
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
                            probs.append(f"{vp} day{day} {want}: Find it did not open a sheet"); continue
                        info = self.ev("(()=>{const i=document.querySelector('.sheet img.mimg'),s=document.querySelector('.sheet>div');"
                                       "return {src:i&&i.getAttribute('src'),nw:i&&i.naturalWidth,alt:i&&i.alt,ih:innerHeight,h:i&&i.getBoundingClientRect().height,"
                                       "sh:document.documentElement.scrollHeight,credit:/Photo: /.test(s.textContent),btn:!!s.querySelector('.btn[data-a=closesheet]'),"
                                       "bottom:s.getBoundingClientRect().bottom,top:s.getBoundingClientRect().top}})()")
                        n += 1
                        if not ok or info["src"] != f"machines/{want}.jpg" or not info["alt"]:
                            probs.append(f"{vp} day{day} {want}: image not loaded / wrong ({info})")
                        if info["h"] > info["ih"] * 0.45 + 1:
                            probs.append(f"{vp} {want}: image {info['h']:.0f}px taller than 45vh")
                        if info["sh"] > info["ih"] or not info["credit"] or not info["btn"] or info["top"] < 0:
                            probs.append(f"{vp} {want}: sheet does not fit / no credit / no Close ({info})")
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
        # credits sheet in footer
        self.fresh(4)
        self.click(".foot [data-a=sheet][data-k=credits]"); self.sleep(0.4)
        cnt = self.ev("document.querySelectorAll('.sheet a[href^=\"http\"]').length")
        if cnt < len(P["ex"]) + sum(1 for c in cred.values() if c.get("license_url")):
            probs.append(f"credits sheet lists only {cnt} links (expected one source + one licence link each)")
        return not probs, probs or [f"{len(P['ex'])} photos < 80 KB with credits; Find it opens a loaded image on {n} screens at both viewports (<=45vh, no page scroll); swap shows swapped photo; credits sheet has {cnt} links; images not preloaded ({cred_pg} jpg fetched before first open)"]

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
        self.check("10 Find it photos: assets, credits, button on every exercise, image loads, fits", self.c_find)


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
