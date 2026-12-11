#!/usr/bin/env python3
"""Make the synthetic pose fixtures for tests/run.py check 25 (formrules.js). Deterministic (seeded).

    python tests/fixtures/form/gen.py

Each fixture = {"ex", "expect", "clip": {"frames": [{"t", "lm": [[x, y, vis] x 33]}]}} in pixels.
The stick figure faces +x, left side (11/23/25/27) visible to the camera, right side half hidden.
These are NOT real people: they only pin down the rules (rep counting, flags, 'no score' cases)."""
import json, math, os, random

HERE = os.path.dirname(os.path.abspath(__file__))
FPS = 10


def frame(t, pts, vis=0.95, far=0.3):
    lm = [[400.0, 300.0, vis] for _ in range(33)]
    for name, (x, y) in pts.items():
        for i in {"sh": (11, 12), "hip": (23, 24), "knee": (25, 26), "ankle": (27, 28), "heel": (29, 30)}[name]:
            lm[i] = [round(x, 2), round(y, 2), vis if i % 2 else far]
    return {"t": round(t, 3), "lm": lm}


def rot(v, deg):
    r = math.radians(deg); c, s = math.cos(r), math.sin(r)
    return (v[0] * c - v[1] * s, v[0] * s + v[1] * c)


def squat_pose(K):
    """knee angle K (deg) -> landmark pixels; ang(hip, knee, ankle) == K"""
    ankle = (400.0, 900.0)
    a = math.radians((180 - K) * 0.35)  # shin tips forward as she sits
    knee = (ankle[0] + 210 * math.sin(a), ankle[1] - 210 * math.cos(a))
    u = ((ankle[0] - knee[0]) / 210, (ankle[1] - knee[1]) / 210)
    d = rot(u, K)  # rotate towards the back (-x)
    if d[0] > 0 and K < 179:
        d = rot(u, -K)
    hip = (knee[0] + 220 * d[0], knee[1] + 220 * d[1])
    b = math.radians((180 - K) * 0.4)
    sh = (hip[0] + 260 * math.sin(b), hip[1] - 260 * math.cos(b))
    return {"sh": sh, "hip": hip, "knee": knee, "ankle": ankle, "heel": (ankle[0] - 20, ankle[1] + 5)}


def bridge_pose(E):
    """hip extension E (deg, 0 = straight shoulder-hip-knee, <0 hips towards the floor)"""
    sh, knee, ankle = (200.0, 800.0), (560.0, 640.0), (600.0, 800.0)
    dx, dy = knee[0] - sh[0], knee[1] - sh[1]; L = math.hypot(dx, dy)
    n = (-dy / L, dx / L)  # normal pointing down (towards the floor, +y)
    if n[1] < 0:
        n = (-n[0], -n[1])
    M = (sh[0] + dx * 0.55, sh[1] + dy * 0.55)

    def ext(h):
        hip = (M[0] + n[0] * h, M[1] + n[1] * h)
        ux, uy, vx, vy = sh[0] - hip[0], sh[1] - hip[1], knee[0] - hip[0], knee[1] - hip[1]
        th = math.degrees(math.acos(max(-1, min(1, (ux * vx + uy * vy) / (math.hypot(ux, uy) * math.hypot(vx, vy))))))
        return -(180 - th) if h > 0 else (180 - th), hip
    lo, hi = -300.0, 300.0  # ext decreases as h grows
    for _ in range(60):
        mid = (lo + hi) / 2
        if ext(mid)[0] > E:
            lo = mid
        else:
            hi = mid
    return {"sh": sh, "hip": ext(lo)[1], "knee": knee, "ankle": ankle, "heel": (ankle[0] + 10, ankle[1] + 5)}


def timeline(segs):
    """segs = [(seconds, from, to)] -> per-frame values (linear ramps), sampled at FPS"""
    out, t = [], 0.0
    for dur, a, b in segs:
        n = max(1, round(dur * FPS))
        for k in range(n):
            out.append((round(t + k / FPS, 3), a + (b - a) * k / n))
        t += n / FPS
    out.append((round(t, 3), segs[-1][2]))
    return out


def squat_reps(reps, top0=175):
    segs, top = [(0.8, top0, top0)], top0
    for bot, down, up in reps:
        segs += [(down, top, bot), (0.3, bot, bot), (1.0, bot, up), (0.6, up, up)]
        top = up
    return segs


def bridge_reps(reps, low=-42):
    segs = [(0.6, low, low)]
    for pk, hold in reps:
        segs += [(0.8, low, pk), (hold, pk, pk), (1.0, pk, low), (0.5, low, low)]
    return segs


def clip(vals, pose, seed, vis=0.95, hide=None):
    rnd = random.Random(seed)
    fr = []
    for i, (t, v) in enumerate(vals):
        p = pose(v + rnd.uniform(-1, 1))
        fr.append(frame(t, p, vis=(0.2 if hide and hide(i) else vis)))
    return {"frames": fr}


def main():
    F = {
        "squat_clean": ("boxsquat", clip(timeline(squat_reps([(92, 1.6, 175)] * 4)), squat_pose, 1),
                        {"ok": True, "n": 4, "clean": 4, "flags": {}}),
        "squat_flags": ("boxsquat", clip(timeline(squat_reps([(92, 1.6, 175), (120, 1.6, 175), (92, 0.5, 175), (92, 1.6, 150), (92, 1.6, 175)])), squat_pose, 2),
                        {"ok": True, "n": 5, "clean": 2, "flags": {"shallow": 1, "fast_down": 1, "no_lockout": 1}}),
        "squat_unseen": ("boxsquat", clip(timeline(squat_reps([(92, 1.6, 175)] * 3)), squat_pose, 3, hide=lambda i: i % 3 != 0),
                         {"ok": False, "why": "unseen"}),
        "squat_noreps": ("boxsquat", clip(timeline([(4.0, 174, 174)]), squat_pose, 4), {"ok": False, "why": "noreps"}),
        "squat_short": ("boxsquat", clip(timeline([(1.0, 175, 92)]), squat_pose, 5), {"ok": False, "why": "short"}),
        "bridge_clean": ("bridge", clip(timeline(bridge_reps([(-3, 2.2)] * 4)), bridge_pose, 6),
                         {"ok": True, "n": 4, "clean": 4, "flags": {}}),
        "bridge_flags": ("bridge", clip(timeline(bridge_reps([(-3, 2.2), (-26, 2.2), (25, 2.2), (-3, 0.6)])), bridge_pose, 7),
                         {"ok": True, "n": 4, "clean": 1, "flags": {"hips_low": 1, "overarch": 1, "short_hold": 1}}),
        "bridge_unseen": ("bridge", clip(timeline(bridge_reps([(-3, 2.2)] * 3)), bridge_pose, 8, vis=0.3),
                          {"ok": False, "why": "unseen"}),
    }
    index = {}
    for name, (ex, c, expect) in F.items():
        with open(os.path.join(HERE, name + ".json"), "w", newline="\n") as f:
            json.dump({"ex": ex, "expect": expect, "clip": c}, f, separators=(",", ":"))
        index[name] = len(c["frames"])
    with open(os.path.join(HERE, "index.json"), "w", newline="\n") as f:
        json.dump(sorted(index), f)
    print(json.dumps(index))


if __name__ == "__main__":
    main()
