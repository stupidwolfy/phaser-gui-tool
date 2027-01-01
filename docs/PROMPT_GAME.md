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

Ask for **arena** for an open center, **lanes** for a winding route around
two dividers, or **pillars** for four columns with narrow passages. Review
the choice before applying. Each layout uses fixed, editable wall and pad
positions. Earlier blueprints without a layout use arena.

Each layout has three possible pickup positions
and two hazards. The model selects the title, item and hazard names, palette,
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
