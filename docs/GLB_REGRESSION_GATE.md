# GLB regression gate

The comparison used the production builds of `93102e3` (before GLB import)
and `a3c08a1` (with GLB import). A temporary HTTP server served both builds at
`http://localhost:4241/phaser-gui-tool/`. A request header selected the build,
so both runs used the same origin and paths. Each run used a fresh Edge test
context with Pixel 7 emulation, a 390 × 844 CSS pixel viewport, and a device
scale factor of 1.

## Step Up touch comparison

The unchanged mobile Step Up test passed once on each build under the same
Playwright configuration. The test covers the horizontal touch control, jump,
score and health, restart, and the exported game opened from disk offline.

A separate probe alternated builds in six fresh contexts, three per build.
It waited for the rendered player and HUD at the expected starting state and
took the same canvas screenshot as the test. The 390 × 219.375 canvas had the
same placement on every run. Edge delivered a trusted `pointerdown` and
`touchstart` to the canvas in all six runs. Phaser mapped the touch at
`(98.719, 635.875)` in the page to `(243, 378)` in the game. The player
moved from x=100 to x=446 and collected the first boost every time
(score 0 → 5, HP 3).

The earlier port 4232 failure left the player at x=100 with score 0 until the
test timed out. A trace-instrumented run on that same production preview
subsequently passed the full Step Up test. The failing runs did not capture
whether Edge delivered the touch, so the original missed input does not have
a confirmed cause. The controlled comparison detected no build-dependent
difference in touch delivery or gameplay.

The wider current-build run also missed the first touch in Inserted Pad Run.
On the same-port comparison, the baseline reproduced the exact timeout at
x=638, score 0, HP 3, and counter 7. The current build passed that comparison.

## GLB screenshot readiness

One production run reported 2,150 textured pixels before Restart and 2,151
after. The trace showed the browser draft finishing between screenshots and
changing the mobile canvas height from 761 to 740 pixels. The GLB test now
waits for the reopened project's draft checkpoint before entering Play.
The exact pixel-count assertion remains in place.

The corrected 3D suite passed 9 cases with 1 skip. The skip runs the real
browser quota test only on desktop. The production build and typecheck passed.

## Baseline failures

Three mobile cases in `tests/assets.spec.ts` failed against both builds in
the same-port comparison. The placeholder test and the image-removal test
fell below the expected placeholder pixel count. The image import/save/open
test failed the image-centre assertion. The comparison ended with two passes
and six failures across the two builds. Assertions were kept as written.

## Production preview sweep

The final one-worker, no-retry run used the production preview on port 4232
and the following specs in Edge.

```powershell
$env:PORT = '4232'
$env:CHROMIUM_PATH = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'
npm test -- tests/three-assets.spec.ts tests/three-mode.spec.ts tests/templates.spec.ts tests/native-files.spec.ts tests/checkpoint.spec.ts tests/pad-run.spec.ts tests/offline.spec.ts tests/assets.spec.ts --workers=1 --reporter=list --output=test-results/glb-gate-verified
```

The 52-case sweep finished with 41 passes, 4 failures, and 7 platform skips.
All applicable 3D cases passed. Mobile Step Up and Inserted Pad Run passed.
The failures were the three mobile image cases above and a first-touch timeout
in mobile first-visit Pad Run, which remained at x=638, score 0, and HP 3.
The unchanged first-visit Pad Run test passed on both builds in its same-port
comparison. Its missed touch has no confirmed cause.

The local trace folders for the comparisons are `test-results/glb-gate-ab`,
`test-results/glb-gate-ab-inserted`, and `test-results/glb-gate-ab-pad-run`.
The draft-related canvas resize was captured in `test-results/glb-gate-final`.
