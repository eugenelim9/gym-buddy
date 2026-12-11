Vendored, unmodified, for on-device Form check (loaded only when the switch is on and "Check form" is tapped).

- `vision_bundle.mjs`, `wasm/vision_wasm_internal.{js,wasm}`, `LICENSE`, `NOTICE`: npm `@mediapipe/tasks-vision@1.3.0` (Apache-2.0).
- `pose_landmarker_lite.task`: https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/latest/pose_landmarker_lite.task
  (MediaPipe Pose Landmarker lite, Apache-2.0 per the MediaPipe model card), sha256 59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a, fetched 2026-12-10.

The folder name is the version: the service worker serves `form/*` cache-first from `gb-form-v1`, so a new version must use a new folder.
