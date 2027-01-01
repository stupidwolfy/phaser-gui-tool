# Generate a local 2D game from a prompt

Open **New → Generate 2D game from prompt**. Enter an English prompt or try an
example. **Download model and generate** authorizes the first model download.
The browser caches it in IndexedDB and can download it again after eviction.
Generation runs in a WebGPU worker. Cancel stops the worker. Prompts and model
responses stay in memory on the device.

Review and correct the blueprint before choosing **Apply to new project**.
Change the names, layout, palette, movement speed, pickup count, points,
health or ending settings directly. Edits update the preview immediately.
**Regenerate blueprint** replaces the current review with a fresh result.
The editor asks before replacing unsaved work. The result uses ordinary Phaser GUI Tool objects,
colliders, variables and visual rules. Edit those in the usual panels, or use
Play, Save/Open and offline HTML. Project files and game exports carry the scene
data and the usual game runtime. Model weights and inference stay in the editor.

Open **Optional sprite images** in review to choose separate local PNGs for
the player, pickups and hazards. Each field shows the source image and native
size. Choose another PNG to replace it or clear the field to use the default
shape. Selections stay available when regenerating the blueprint within the
same dialog. Closing the dialog discards them.

The editor embeds only the selected roles. It fits each sprite into the
original collision box using nearest-neighbor sampling and transparent
padding, so a wide or tall source image does not change how a jump, pickup or
collision works. Instances reuse the same embedded image. You can replace the
images or edit the resulting sprites after applying. Only the text prompt and
genre go to the local model worker. The PNGs stay in the editor and its
ordinary project and game exports.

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
and one HP by default. The supported palettes are forest, space, desert and
ocean. The editor blocks Apply until supported fields and reachable settings
pass validation.

## Win and loss rules

- **Winning score** ends the run on reaching that score after a pickup. A
  score of zero keeps the original collect-all goal and open play. With a
  winning score set, running out of pickups before reaching it also ends
  the run and shows **Goal missed**.
- **HP lost per hazard** changes damage from zero to eight. Hazards always
  cost five points. **End the run at zero HP** displays **Game over** on
  depletion. Review checks that the hazards can reach zero HP. For Step Up,
  the floor hazard must do enough damage even after the first pickup adds HP.
- Ending rules remove the active player and block subsequent contact
  scoring. **Restart** restores the player, pickups, hazards, score, health
  and goal. The rules are editable in the normal scene Rules panel and play
  the same way in offline HTML.

Prompts that explicitly mention winning, losing or damage ask Qwen for rule
suggestions. Review the settings before applying. Ordinary prompts and older
blueprints retain the original defaults. Try “Make an ocean lanes game with
two pearls worth seven points each. Start at one HP, take two damage from
coral, win at seven points and lose at zero HP.”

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

## Rule suggestion verification

The pinned Qwen model on the RTX 5070 Ti returned the requested Pillars
layout and original values for a Reef Run prompt without ending settings
in 4.26 s, including loading from the browser cache.
Two rule-specific prompts produced the following suggestions in the cached
Edge test profile with external requests blocked.

| Prompt | Requested layout, damage, score to win, lose at zero HP | Model output | Time to review |
| --- | --- | --- | ---: |
| Reef Practice | Lanes, 0 damage, open play, no zero-HP loss | Lanes, 0 damage, open play, zero-HP loss enabled | 1.91 s |
| Reef Trial | Pillars, 2 damage, win at 7, lose at zero HP | Lanes, 2 damage, open play, zero-HP loss enabled | 0.92 s |

Both responses named the pickup `Pearl 1, Pearl 2`. Review flagged the
comma and left the name, layout and ending settings available for correction
without generating again. The corrected Reef Trial project was saved and
reopened, then won, lost and restarted in Play and in offline HTML. The
offline game made zero HTTP requests.
