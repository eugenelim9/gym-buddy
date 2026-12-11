#!/usr/bin/env python3
"""Form check end-to-end smoke test with the REAL model (manual, not part of the release gate: it needs a clip file).

    python tests/form_e2e.py --ex boxsquat CLIP.webm [CLIP2.webm ...]

Boots the app with Form check ON at the given exercise, taps "Check form", feeds the clip to the
"Record a clip" file input (DOM.setFileInputFiles, like the phone's camera app handing back a file),
waits for the result and prints: overlay text, stored rows, page errors, every non-page request.
Uses headless Chrome with --disable-gpu, so the model falls back to the CPU delegate."""
import argparse, json, os, sys, time

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import run  # noqa: E402


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("clips", nargs="+")
    ap.add_argument("--ex", default="boxsquat", choices=["boxsquat", "bridge"])
    a = ap.parse_args()
    clips = [os.path.abspath(c) for c in a.clips]

    def go(self):
        P = self.prog()
        day = 2 if a.ex == "boxsquat" else 1
        ids = self.walk_ids(P, day)
        st = self.stubs(fetch=True)
        out = []
        for clip in clips:
            act = self.mk(P, time.strftime("%Y-%m-%d"), day, done=False, tick={}, pos=ids.index(a.ex))
            self.boot((390, 844), self.fseed(P, form={"on": True, "log": []}, sessions=[act]))
            r0 = len(getattr(self, "_req", {}))
            t0 = time.time()
            self.click(".pills [data-a=formcheck]"); self.sleep(1.0)
            doc = self.page.call("DOM.getDocument", depth=-1)
            node = self.page.call("DOM.querySelector", nodeId=doc["root"]["nodeId"], selector=".fcx input[capture]")["nodeId"]
            self.page.call("DOM.setFileInputFiles", nodeId=node, files=[clip])
            res = None
            for _ in range(600):
                self.sleep(0.25)
                txt = self.ev("(()=>{const o=document.querySelector('.fcx');return o?o.innerText:''})()") or ""
                if not self.ev("!!document.querySelector('.fcx canvas')") and ("Nothing was saved" in txt or "reps with nothing flagged" in txt or "could not start" in txt):
                    res = txt; break
            log = ((self.state() or {}).get("form") or {}).get("log", [])
            reqs = list(getattr(self, "_req", {}).values())[r0:]
            mine = sorted({u.replace(self.base, "/") for u in reqs if u.startswith(self.base)})
            ext = [u for u in reqs if not u.startswith(self.base) and not u.startswith(("data:", "blob:"))]
            urls = self.ev("[...document.querySelectorAll('video')].length")
            out.append({"clip": os.path.basename(clip), "secs": round(time.time() - t0, 1), "result": res, "rows": log,
                        "same_origin_requests": mine, "external": ext, "videos_left_in_dom": urls, "errors": self.take_errors()[:6],
                        "gum": self.ev("window.__gum"), "push_max_bytes": self.ev("window.__pushMax||0")})
        self.unstub(st)
        print(json.dumps(out, indent=1, ensure_ascii=False))
        ok = all(o["result"] and not o["external"] and not o["gum"] for o in out)
        return ok, ["see JSON above"]

    run.Suite.run = lambda self: self.check("E2E form check with the real model", lambda: go(self))
    sys.argv = [sys.argv[0]]
    return run.main()


if __name__ == "__main__":
    sys.exit(main())
