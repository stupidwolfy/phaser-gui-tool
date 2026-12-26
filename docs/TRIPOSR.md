# Local TripoSR image-to-3D

Open the 3D editor, then choose **Assets → Generate 3D Asset**. Select a
transparent PNG of a single object. The worker crops to the alpha bounds,
fits the subject to 85% of a square, and composites onto neutral gray at
512 × 512. The input limit is 16 MiB and 4096 pixels per side.

The first run requires consent to fetch the pinned model files from Hugging
Face. The editor serves a separate 28,747,728-byte ONNX Runtime Web 1.31.1
WASM file from its own origin. Files are cached in the browser's
origin-private file system. The image and generation stay on the device.
An open generator can use cached model and runtime files with networking
disabled. Opening the editor in a new browser session still requires its
ordinary site assets to load.

## Model provenance

The [converted TripoSR build](https://huggingface.co/cgb/triposr-onnx-webgpu/tree/6f63d20348a169e9a2f04bdd8c520816dd3200e0)
is pinned at `6f63d20348a169e9a2f04bdd8c520816dd3200e0`. The browser checks
each file's size and SHA-256 before using it, including when it comes from
the cache. The three files total **484,845,236 bytes**.

| File | Bytes | SHA-256 |
| --- | ---: | --- |
| `triplane_q8.onnx` | 885,712 | `7721f5a45e79e02de8c6e909c21fb8e922fd0b594038a8fc1cfefa42c79ad6d5` |
| `triplane_q8.onnx.data` | 483,785,728 | `50bf9b1c1218dc2c7fb6051d0d2cb7a48a1c5f75cc86e67a9d0e09a931298e35` |
| `decoder.onnx` | 173,796 | `6ff43581f1d2b46aa61764c2729a8d33985b51cb6c8088cf36ffee3fd70355eb` |

The conversion and the original Tripo AI and Stability AI model are MIT.
The bundled Meta DINO ViT-B/16 encoder is Apache-2.0. [Conversion card](https://huggingface.co/cgb/triposr-onnx-webgpu), [upstream weights](https://huggingface.co/stabilityai/TripoSR), [upstream MIT license](https://github.com/VAST-AI-Research/TripoSR/blob/main/LICENSE), [DINO encoder](https://huggingface.co/facebook/dino-vitb16), [DINO license](https://github.com/facebookresearch/dino/blob/main/LICENSE).

## Mesh generation

The worker uses the WebGPU execution provider for the ONNX encoder and
decoder. It samples the 3 × 40 × 64 × 64 triplane in XY, XZ, YZ order with
bilinear interpolation, zero padding, and `align_corners=false`. Its
49³ grid uses the upstream density threshold of 25 and radius of 0.87.
The converted decoder already applies density and color activations.
Marching tetrahedra builds the indexed mesh, with color sampled at its
vertices. The result uses a Y-up orientation and a ground-aligned pivot.
[Triplane renderer](https://github.com/VAST-AI-Research/TripoSR/blob/main/tsr/models/nerf_renderer.py),
[upstream mesh extraction](https://github.com/VAST-AI-Research/TripoSR/blob/main/tsr/system.py).

The generator caps output at 80,000 triangles and 8 MiB. Review the preview,
add the GLB to the Asset Library, then place it like any imported model.
Projects and offline games contain just the generated GLB. The model files
and ONNX runtime are loaded only for generation. The workflow requires
hardware WebGPU and browser-private storage. It produces static vertex-colored
meshes and leaves background removal to the input preparation.

## Local tests

The synthetic PNG, triplane sampling, and consent checks live in
`tests/three-generate.spec.ts`. Set `TRIPOSR_REAL_TEST=1` to enable the
hardware checks and the real first-use download in a fresh desktop test
context. The real test also repeats inference offline, reopens the saved
asset, and opens the exported game from disk.

On this Windows PC, Edge reported the Nvidia Blackwell hardware adapter
for the RTX 5070 Ti. The synthetic mug produced 16,088 triangles in a
484,036-byte GLB. The final preview check took 12.0 seconds from generation
through download and preview, including 2.1 seconds after model-file
verification. The cached offline run took 1.9 seconds after verification. ONNX used the
WebGPU execution provider. Image preparation, feature sampling, and surface
extraction ran in the browser worker on the CPU. The test observed only
GET requests and no HTTP requests during the cached offline run.

The targeted production suite passed 30 cases with four platform skips.
It covered generation, GLB assets, 3D mode, 2D checkpoints, templates, and
offline export. The earlier [GLB regression record](GLB_REGRESSION_GATE.md)
describes the broader mobile 2D limitations.
