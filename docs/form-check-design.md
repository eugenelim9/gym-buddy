# Form check (opt-in): design

Status: design only, no app code. Author: @architect, 2026-12-10. Read from app.js, program.js, sw.js, index.html, tests/run.py at `fa586ac`. No E2E was run for this doc.

## 0. Invariants (do not break)
- Feature OFF (the default) means **zero** form-check DOM, no camera prompt, no model/wasm request, no form cache.
- Video never leaves the phone and is never stored. Only numbers per rep are kept.
- The app flags issues. It never says "good form" / "动作标准", never certifies anything, and always shows the disclaimer (zh + en).
- program.js is untouched: no new exercises, banned list, kg-only and the tingling banner stay as they are. Side plank stays excluded because of the elbow.

## 1. Which exercises can be checked (single side-on clip, phone propped at hip height)
Landmarks come from a 2-D pose model (shoulder, hip, knee, ankle, heel, elbow, wrist). Movements in the sagittal plane are measurable. Frontal or transverse movements, and wrist-sized movements, are not.

| Tier | id | What we measure | Flags |
|---|---|---|---|
| MVP | `boxsquat` | knee angle at bottom, hip reaches bench height, time going down | `shallow`, `fast_down`, `no_lockout` |
| MVP | `bridge` | shoulder–hip–knee angle at top, top hold (program says 2s) | `hips_low`, `overarch`, `short_hold` |
| 2 | `hipthrust` | same as bridge (the machine can hide the hip, so allow a "can't see" result) | same |
| 2 | `legext` | knee extension at top, time to lower (program: 3s) | `partial`, `fast_lower` |
| 2 | `cablerow` | trunk-angle range across the rep ("no rocking") | `rocking` |
| 2 | `row`, `legpress` | elbow ~90° stop / knee ~90° bottom (frame may be occluded) | `past_90`, `shallow` |
| 3 | `legcurl` | time to return (3s) | `fast_return` |
| 3 | `curlup` | how long the hold lasts only (8s) | `short_hold` |
| No | `abduction`, `adduction`, `revpec`, `chestpress`, `pulldown` | frontal or transverse plane, or a front view is needed | — |
| No | `sideplank`, `deadbug` | elbow-sensitive / side-on view hides the opposite limb | — |
| No | wrist/forearm moves, `bike`, wrist holds | too small, or isometric | — |

The eligible list lives in the form module as `FORM_EX = ['boxsquat','bridge', ...]`, and every id must pass `isEx`. A test asserts it is a subset of `P.ex` and that no names match the banned list.

## 2. Two code shapes

**A. Inline in app.js.** Results go in `sess.log[id].form = {n, flagged, ...}`, `cleanSession` validates them, and the capture code lives in app.js.
- For: rides on the existing session sync and merge, with nothing new to merge.
- Against: app.js (831 lines) gains camera and model code that is parsed on every load. Old clients run `cleanSession` and drop `log[id].form` on their next save. The "off = nothing loaded" guarantee becomes a code-review promise rather than something structural.

**B. Separate lazy modules + one top-level owner (CHOSEN).**
- `formrules.js`: pure functions. Landmarks per frame go in, `{reps:[{flags[], depth, downS, holdS}], summary}` comes out. No DOM. Can be tested with fixture JSON.
- `formcheck.js`: camera, MediaPipe loader, overlay, result sheet. It is **injected as a `<script>` only when `S.form.on` and the user taps Check**.
- app.js changes are small: gear link, settings sheet, `S.form` cleaning and merge, a Check pill gated by `on && FORM_EX.includes(id)`, and the Progress card. The metric is computed in app.js from stored numbers only.
- Data (single owner `S.form`):
```js
S.form = { on: false,
  log: [ { id: 1765400000000, d: '2026-12-10', ex: 'boxsquat', n: 8, clean: 6,
           depth: 92, downS: 1.4, holdS: null, flags: { shallow: 1, fast_down: 1 } } ] }  // cap 300, oldest dropped
```
- `cleanSnap`: if `r.form` is an object, keep `on === true` and keep log rows where `isNum(id)`, `isDate(d)`, `isEx(ex) && FORM_EX.includes(ex)`, `0 ≤ clean ≤ n ≤ 50`, numbers are finite, and flag keys come from a known set. Anything else is dropped. If the field is missing, the feature is off, so old snapshots and backups load unchanged.
- `pull()` merge (same pattern as notes/body/swimInfo): `r.form.log = union by id of S.form.log and r.form.log`. Take `on` from the newer snapshot. If the remote has no `form` (older client), keep the local one. Any old client that saves before it updates strips `form` from the cloud, but this merge restores it from the phone, and the network-first SW keeps that window short.
- Why B: there is one owner of form state, "off" is structural (the script is never in the page), the scoring is unit-testable without a camera, and app.js stays readable.

## 3. Settings + gear (no-scroll rule)
- **Gear:** `⚙` link added to the existing footer second row: `Suggest · 中文/EN · ⚙`. It adds no height on Home or Progress and reuses the `.foot .link::after` hit area. `aria-label` is "Settings" / "设置".
- **Settings** is a sheet (`data-k="settings"`), so it uses the existing sheet machinery and fit tests. Contents: one row `Form check / 动作检查` with `role="switch" aria-checked`, a 2-line explainer ("Uses your camera on this phone. Video is never saved or sent."), and when switched on, the one-time download size plus the disclaimer.
- **Check entry:** a `📹 Check form` pill in the existing `.pills` row on the exercise screen (the exhead already holds 3 buttons and has no room at 360px). It appears only when on and the exercise is eligible.
- **Capture and result:** a full-screen sheet with the camera, a 15s cap and a skeleton overlay. The result shows a per-rep list (OK / watch) and at most 3 cues. Like `ui.video`, it is a scroller exception.

## 4. Metric
- **Clean-rep %** per check = `clean / n`, where clean means reps with no flags. Progress card "Form check" (shown only when on): per eligible exercise, a sparkline of the last 8 checks plus a line "Fewer flags than your first 3 checks" or "About the same". The comparison needs ≥3 checks; otherwise it shows "Do 3 checks to see a trend".
- **Secondary trend:** depth (`boxsquat`: % of target bottom angle, capped at 100) and tempo (median seconds down or hold vs the program's tempo). Both are shown as numbers next to the target, never coloured red or green, matching the body-diary tone.
- Wording never claims safe or good form. The disclaimer is always under the card.

## 5. Offline, size, loading
- **CSP** (index.html meta) blocks this today. It needs `script-src 'self' 'wasm-unsafe-eval'`. All assets are self-hosted under `/form/` (no CDN), so `connect-src` stays `'self'`. This relaxation applies to all users even when the feature is off. That is low risk but a real change; Eugene should sign off.
- **Model:** MediaPipe Pose Landmarker **lite** (33 landmarks incl. heel, which matters for squat). Estimated one-time cost ≈ 10–15 MB (tasks-vision wasm + `.task` model). **Unverified; measure in U4.** The fallback is MoveNet Lightning on TF.js WebGL, which needs no wasm-eval but has 17 points and no heel.
- **SW:** do NOT add `/form/*` to `FILES`, because everyone would download it. Use a separate cache `gb-form-v1`, filled only when the user switches on ("Download for gym use"). `activate` currently deletes every cache `!== V`, so it must keep `gb-form-*`. Serve `/form/*` cache-first with versioned filenames. Switching off deletes `gb-form-v1`.
- Cold load: model init 1–3 s on a mid-range phone (estimate), with a spinner in the capture sheet only.

## 6. Migration order (each unit = 1 commit + cache bump + suite green)
- U1 `formrules.js` + `tests/fixtures/form/*.json` + unit check. Not loaded by the app.
- U2 `S.form` cleaning + pull merge + backup import. No UI.
- U3 Gear + settings sheet + switch. Off-DOM and no-scroll checks.
- U4 CSP + vendored `/form/` assets + `gb-form-v1` cache logic. Measure real bytes.
- U5 `formcheck.js` capture/result for `boxsquat`, `bridge`, with disclaimer. Manual test on her real phone.
- U6 Progress card + metric.
- U7 Tier-2 exercises, one per commit, each with fixtures.

## 7. Test hooks (tests/run.py)
- `c_form_off`: default state, and also a seeded legacy snapshot with no `form`, walked across every screen and sheet already covered by `c_noscroll`. Assert `document.querySelectorAll('[data-form]').length === 0` (all form UI carries `data-form`), no `script[src*="formcheck"]`, no `performance` resource entry under `/form/`, a stubbed `getUserMedia` call count of 0, and `caches.has('gb-form-v1') === false`.
- `c_settings`: gear present on Home and Progress, sheet opens, switch defaults to `aria-checked="false"`, toggling persists `S.form.on`, no page scroll at 360×640, 390×844 and 412×915.
- `c_form_on`: pill shown only on `FORM_EX` ids, `.pills` and `.exhead` do not overflow, Progress card renders from seeded log, disclaimer present.
- `c_formrules`: fixtures produce the expected flags (deterministic, no camera). Optional E2E via Chrome `--use-fake-device-for-media-stream --use-file-for-fake-video-capture=<clip>.y4m`.
- `c_persist` / cleanSnap: malformed `form` dropped, unknown flag keys dropped, merge keeps local log when remote lacks it.
- i18n: existing key-parity check covers the new strings. Add a regex ban on `good form|perfect|safe form|动作标准|完美` in strings.
- Unchanged and must stay green: `c_program` banned list, `c_i18n_tables` zh banned list, `c_safety` tingling banner, kg-only.

## Open questions for Eugene
1. Accept `'wasm-unsafe-eval'` in the CSP (needed for on-device MediaPipe)?
2. Flag thresholds are engineering guesses. Have a physio or coach sanity-check them before U5 ships to her.
