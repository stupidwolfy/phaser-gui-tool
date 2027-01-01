# Generate a local 2D game from a prompt

Open **New → Generate 2D game from prompt**. Enter an English prompt or try an
example. **Download model and generate** authorizes the first model download.
The browser caches it in IndexedDB and can download it again after eviction.
Generation runs in a WebGPU worker. Cancel stops the worker. Prompts and model
responses stay in memory on the device.

Review the blueprint before choosing **Apply to new project**. The editor asks
before replacing unsaved work. The result uses ordinary Phaser GUI Tool objects,
colliders, variables and visual rules. Edit those in the usual panels, or use
Play, Save/Open and offline HTML. Project files and game exports carry the scene
data and the usual game runtime. Model weights and inference stay in the editor.

For a top-down game, ask for **arena** for an open center, **lanes** for a
winding route around two dividers, or **pillars** for four columns with narrow
passages. Each layout has three possible pickup positions and two hazards.
Earlier blueprints without a layout use arena.

For a side-view game, ask for a platformer with jumping or select
**Side-view platformer** in **Game genre**. The editor suggests genre from
explicit wording and lets you change it before generation or at review.
The platformer uses Step Up's editable ground, two ascending platforms,
gravity, a ground hazard and up to three pickups. Use Left/Right and Up on a
keyboard, or the directional pad and jump button on a touchscreen. The model
fills in blueprint values while the editor supplies the geometry and jump
physics.

In either genre, the model selects the title, item and hazard names, palette,
pickup count from 1–3, points per pickup from 1–20, starting HP from 1–8 and one
of three movement speeds. Pickups add one HP and hazards subtract five points
and one HP. Restart resets the run. The supported palettes are forest, space,
desert and ocean. A malformed or out-of-range blueprint stops at review and
leaves the project intact.

## Model and download

- [WebLLM](https://github.com/mlc-ai/web-llm) is pinned to 0.2.89 and licensed
  Apache-2.0. The editor exposes the bundled package license.
- [Qwen2.5 0.5B Instruct](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct)
  is Apache-2.0. The 4-bit, float16 MLC conversion is pinned to
  [revision 32ff081](https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/tree/32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad).
- The compiled [model library](https://github.com/mlc-ai/binary-mlc-llm-libs/blob/146ed9cd4b4062e967b017fd2291f7106b50599f/web-llm-models/v0_2_87/base/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm)
  is pinned separately. WebLLM checks SHA-256 for the compiled library, tokenizer
  and chat config. Eight weight shards and their metadata come from the pinned
  model revision.
- The model files and compiled library total 290,875,248 bytes, about 291 MB
  before HTTP overhead. Use a secure browser context with WebGPU hardware
  acceleration and shader-f16. The worker checks the adapter before fetching.

## Windows hardware verification before layout selection

In isolated headless Edge 159 with WebGPU enabled and ANGLE D3D11, the browser
reported a non-fallback NVIDIA Blackwell adapter. Windows identified the
card as a GeForce RTX 5070 Ti.

| Actual blueprint | Model result | Time to review |
| --- | --- | ---: |
| Nebula Run | Space, fast, 3 stars, comets, 15 points, 5 HP | 16.05 s including first download |
| Forest Trail | Forest, slow, 2 acorns, thorns, 6 points, 2 HP | 0.41 s with the model loaded |
| Nebula Run from browser cache | Same blueprint after closing and reopening the generator with external requests blocked | 3.94 s |

The cached run made zero external requests. A separate check with Edge's default
launch flags also generated both blueprints from cache and played Nebula Run.
The applied Nebula Run scored
15 points and gained one HP on a star, lost five points and one HP on a comet, and
returned to 0 points and 5 HP on Restart. CI fixtures exercise the worker boundary
and editor without downloading a model. Physical iPad and Android inference have
not been tested.

## Layout and platformer verification

In a disposable Edge profile on the RTX 5070 Ti, the pinned cached model
matched all three Reef Run layout requests. Every response selected Pearl,
Coral, ocean, normal speed, three pickups, seven points per pickup and four
starting HP. Review took 3.94 s after loading from browser cache, then 0.41 s
each for lanes and pillars with the model loaded.

Two explicit platformer prompts selected the side-view editor mode and
returned valid blueprints. Cliff Hop returned desert, slow, two pickups,
six points and three HP in 0.40 s, with the labels `2 gems` and `Rocks`.
Canopy Climb returned forest, normal, three Acorns, Thorns, eight points and
four HP in 0.42 s. The cached checks made zero external requests. When asked
to classify genre directly in an experimental schema, the small model chose
platformer for the three top-down prompts. The editor's genre selector keeps
that choice reviewable while the model fills in the blueprint fields.

The generated Reef Run pillars game and Canopy Climb were saved and exercised
in editor Play and in standalone HTML with the browser offline. Canopy Climb
reached all three pickups, incurred hazard damage, showed the completion
message and reset to zero score and four HP. The exported games made zero HTTP
requests. Playwright worker fixtures cover desktop and emulated mobile; no
physical touchscreen device was tested.
