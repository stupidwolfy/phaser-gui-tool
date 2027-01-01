import { CreateMLCEngine, type AppConfig, type MLCEngine } from '@mlc-ai/web-llm';
import { asksForRules, baseBlueprintSchema, blueprintSchema } from './blueprint';
import type { GenerationMessage, GenerationRequest } from './protocol';

const modelId = 'Qwen2.5-0.5B-Instruct-q4f16_1-MLC';
const config: AppConfig = {
  cacheBackend: 'indexeddb',
  model_list: [{
    model_id: modelId,
    model: 'https://huggingface.co/mlc-ai/Qwen2.5-0.5B-Instruct-q4f16_1-MLC/resolve/32ff081fe7e4dfe4ffb167b94c66fdf11e02b8ad/',
    model_lib: 'https://raw.githubusercontent.com/mlc-ai/binary-mlc-llm-libs/146ed9cd4b4062e967b017fd2291f7106b50599f/web-llm-models/v0_2_87/base/Qwen2-0.5B-Instruct-q4f16_1_cs1k-webgpu.wasm',
    overrides: { context_window_size: 2048 },
    required_features: ['shader-f16'],
    integrity: {
      config: 'sha256-VDnAO99O58/g+Kl6ZYgBiwFE3BKAxxu66ihTzbq4dLk=',
      model_lib: 'sha256-KiA6qSgARP1LbSecLIvz7xHp5FBDW5c+9JTl1GHk8t0=',
      tokenizer: { 'tokenizer.json': 'sha256-wDghF+oynN8JcEETL21zWSS2l5JNb2/DlFcT6WzodTk=' },
    },
  }],
};

const send = (message: GenerationMessage) => self.postMessage(message);
const ruleInstructions = ' Set hazardDamage to HP lost per hazard (0-8, default 1). Set winScore to the requested winning score (0-60, default 0, which keeps playing). Set loseAtZero true only if the request says the game ends at zero HP; otherwise false.';
let engine: MLCEngine | undefined;

self.addEventListener('message', async ({ data: { prompt, genre } }: MessageEvent<GenerationRequest>) => {
  try {
    if (!engine) {
      const adapter = await navigator.gpu?.requestAdapter();
      if (!adapter || !adapter.features.has('shader-f16')) {
        send({ kind: 'error', message: 'Local generation needs a WebGPU adapter with shader-f16. Try a current browser with hardware acceleration enabled.' });
        return;
      }
      engine = await CreateMLCEngine(modelId, {
        appConfig: config, logLevel: 'ERROR',
        initProgressCallback: ({ progress, text }) => send({ kind: 'progress', progress, text }),
      });
    }
    send({ kind: 'generating' });
    const includeRules = asksForRules(prompt);
    const instructions = includeRules ? ruleInstructions : '';
    const exampleRules = includeRules ? ',"hazardDamage":1,"winScore":0,"loseAtZero":false' : '';
    const result = await engine.chat.completions.create({
      messages: genre === 'platformer' ? [
        { role: 'system', content: 'Turn the side-view platformer request into JSON. Set layout to arena because the editor builds a fixed set of steps. Copy requested numbers exactly within the supported ranges. Use one short name for each item, with no counts or commas. Use palette forest, space, desert, or ocean; speed slow, normal, or fast; pickups 1-3; points 1-20; health 1-8. Fill in missing details. Output only JSON in English.' + instructions },
        { role: 'user', content: 'Make a side-view platformer called Ice Steps. Jump to collect two crystals for 9 points each. Avoid icicles. Use ocean colors, slow movement and 3 HP.' },
        { role: 'assistant', content: `{"layout":"arena","title":"Ice Steps","collectible":"Crystal","hazard":"Icicle","palette":"ocean","pickups":2,"points":9,"health":3,"speed":"slow"${exampleRules}}` },
        { role: 'user', content: prompt },
      ] : [
        { role: 'system', content: 'Turn the game request into JSON. Copy requested numbers exactly within the supported ranges. Use one short name for each item, with no commas. Choose layout arena (open center), lanes (winding corridors), or pillars (four columns). Follow the requested layout. Use palette forest, space, desert, or ocean; speed slow, normal, or fast; pickups 1-3; points 1-20; health 1-8. Fill in missing details. Output only JSON in English.' + instructions },
        { role: 'user', content: 'Make an arena desert game called Dune Dash. Collect one gem, avoid rocks, get 4 points per gem, start with 2 HP and move at normal speed.' },
        { role: 'assistant', content: `{"layout":"arena","title":"Dune Dash","collectible":"Gem","hazard":"Rock","palette":"desert","pickups":1,"points":4,"health":2,"speed":"normal"${exampleRules}}` },
        { role: 'user', content: prompt },
      ],
      temperature: 0, max_tokens: 240,
      response_format: { type: 'json_object', schema: includeRules ? blueprintSchema : baseBlueprintSchema },
    });
    const choice = result.choices[0];
    if (choice?.finish_reason !== 'stop' || !choice.message.content) {
      send({ kind: 'error', message: 'The model did not finish its blueprint. Try a shorter, more specific prompt.' });
      return;
    }
    send({ kind: 'result', output: choice.message.content });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    send({ kind: 'error', message: engine
      ? `Local generation failed. Try a shorter prompt or reopen the generator. ${detail}`
      : `The local model could not load. Check your connection, browser storage and WebGPU support, then try again. ${detail}` });
  }
});
