# Local pixel sprite handoff

Select an **Image** in the 2D editor and open **Review sprite PNG…** in
its Image section. Choose a PNG file or paste an image from the clipboard
while the review dialog is open. Review displays the native dimensions
and enlarges the preview with nearest-neighbor sampling over a checkerboard.

- **Use on this image** adds the asset and assigns it to the selected Image
  in one undo step. It starts on the still frame of the new asset.
- **Add to Assets** adds the asset without changing the selected Image.
- **Cancel** discards the preview. Choose another PNG to replace the preview
  before committing. The regular **Import image…** command continues to
  handle other formats and larger images.

The review accepts still PNGs up to 256×256 pixels and 512 KiB. It checks
the PNG header and dimensions before decoding. The regular image importer
re-encodes the accepted image to PNG, retaining its dimensions and alpha.
Only the accepted, embedded PNG enters the project archive, browser draft,
or standalone offline game. Set **Pixel art** in the project's settings if
the game should also use nearest-neighbor sampling. The review itself
works without a model, a network connection or WebGPU.

## On-device model feasibility

[AnticPan/mini-pixel-art on GitHub](https://github.com/AnticPan/mini-pixel-art/tree/b0ba29f8994082ab1af89351bcce9f2d86919269)
and its [Hugging Face model revision](https://huggingface.co/AnticPan/mini-pixel-art/tree/bd954d7888f863e37a6af8846bb523bf6aec214f)
publish code and weights under MIT. The publisher's [LICENSE](https://huggingface.co/AnticPan/mini-pixel-art/blob/bd954d7888f863e37a6af8846bb523bf6aec214f/LICENSE)
and [NOTICE](https://huggingface.co/AnticPan/mini-pixel-art/blob/bd954d7888f863e37a6af8846bb523bf6aec214f/NOTICE)
state that the model was trained from scratch on Angais's dataset. Its
[dataset card](https://huggingface.co/datasets/Angais/pixel-art-atlas-1.4m#rights-and-provenance)
limits the CC0 dedication to rights Angais can waive. It identifies Krea 2
Turbo and a pixel-art LoRA as the source and retains the caveats in the
[Krea 2 Community License](https://www.krea.ai/krea-2-licensing) and
[Acceptable Use Policy](https://www.krea.ai/acceptable-use-policy).
Section 2.3 sets a commercial revenue threshold for use of the Krea model,
derivatives and outputs. The published materials do not resolve how those
conditions apply to the independently trained sprite weights. The editor
therefore ships the PNG handoff without this model.

| Candidate artifact | Published bytes | Published fingerprint |
| --- | ---: | --- |
| m-p1 WebGPU int8 `docs/models/m-p1.bin` | 4,522,988 | Git blob `5921c00a1e9d787785cf009f736510120d709078` |
| m-p1 fp32 `m-p1/model.onnx` | 17,670,779 | SHA-256 `9463bbafc304d173488a736bfc1dac7c407883d8b792a5968fdb40637428e747` |

The table records repository metadata. No candidate weights or demo scripts
were downloaded or executed. No inference timings or GPU compatibility
claims were established.

[PixilabAI/smalt-small](https://huggingface.co/PixilabAI/smalt-small/tree/269391ee446e09ee08d2d38c65d661d0a7a1d36e)
publishes MIT terms for its code and weights and describes training on openly
licensed art. The checked revision supplies a 97,908,284-byte FP32
Safetensors checkpoint and Python inference. Its browser-facing studio uses
a Python app. The checked release supplies no compact browser checkpoint or
training-source manifest. Tessera's published weights have [non-commercial terms](https://huggingface.co/thejagstudio/tessera-small#license).
