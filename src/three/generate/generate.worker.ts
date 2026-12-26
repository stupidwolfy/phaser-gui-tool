/// <reference lib="webworker" />
/// <reference types="@webgpu/types" />
import { env, InferenceSession, Tensor } from 'onnxruntime-web/webgpu';
import wasmUrl from '../../../node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.asyncify.wasm?url';
import { browserRuntime, files, missingModelBytes, readModelFiles } from './artifacts';
import { prepareImage } from './image';
import type { GenerateRequest, GenerateUpdate } from './protocol';
import { featureWidth, gridPoints, gridSide, polygonize, samplePlanes, writeMesh } from './surface';

const worker = self as unknown as DedicatedWorkerGlobalScope;
const update = (message: GenerateUpdate) => worker.postMessage(message);
const status = (message: string) => update({ kind: 'status', message });
const batchSize = 8192;

async function hardwareAdapter() {
  const adapter = await worker.navigator.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.info.isFallbackAdapter) {
    throw new Error('A hardware WebGPU adapter is required. Enable graphics acceleration and try again.');
  }
  if (adapter.limits.maxBufferSize < 256 * 1024 ** 2 ||
      adapter.limits.maxStorageBufferBindingSize < 128 * 1024 ** 2) {
    throw new Error('This WebGPU adapter has insufficient buffer limits for TripoSR.');
  }
  return adapter;
}

function readTensor(tensor: Tensor | undefined, dimensions: number[], name: string) {
  if (!tensor || tensor.type !== 'float32' || tensor.dims.length !== dimensions.length ||
      tensor.dims.some((size, index) => size !== dimensions[index])) {
    throw new Error(`Unexpected TripoSR ${name} output shape.`);
  }
  const values = tensor.data as Float32Array;
  if (values.some((value) => !Number.isFinite(value))) throw new Error(`TripoSR returned invalid ${name} values.`);
  return values;
}

async function encode(image: Float32Array, model: Awaited<ReturnType<typeof readModelFiles>>) {
  const session = await InferenceSession.create(model.encoder, {
    executionProviders: ['webgpu'],
    externalData: [{ path: files.weights[0], data: model.weights }],
  });
  const input = new Tensor('float32', image, [1, 3, 512, 512]);
  try {
    status('Reconstructing the image on WebGPU…');
    const output = await session.run({ image: input });
    try {
      return readTensor(output.triplane, [1, 3, 40, 64, 64], 'triplane').slice();
    } finally {
      for (const tensor of Object.values(output)) tensor.dispose();
    }
  } finally {
    input.dispose();
    await session.release();
  }
}

async function decode(session: InferenceSession, planes: Float32Array, points: Float32Array, color: boolean) {
  const count = points.length / 3;
  const input = new Tensor('float32', samplePlanes(planes, points), [count, featureWidth]);
  try {
    const name = color ? 'color' : 'density';
    const output = await session.run({ features: input }, [name]);
    try {
      return readTensor(output[name], [count, color ? 3 : 1], name).slice();
    } finally {
      for (const tensor of Object.values(output)) tensor.dispose();
    }
  } finally {
    input.dispose();
  }
}

async function reconstruct(request: GenerateRequest) {
  const adapter = await hardwareAdapter();
  const image = await prepareImage(request.image);
  const missing = await missingModelBytes();
  if (missing && request.download) {
    const storage = await worker.navigator.storage.estimate();
    if (storage.quota !== undefined && storage.usage !== undefined &&
        storage.quota - storage.usage < missing + 35 * 1024 ** 2) {
      throw new Error('Free browser storage before downloading the model.');
    }
  }
  status('Reading and verifying model files…');
  const model = await readModelFiles(request.download, (received) => update({ kind: 'download', received }));
  status('Starting the local WebGPU runtime…');
  const started = performance.now();
  env.wasm.numThreads = 1;
  env.wasm.wasmBinary = await browserRuntime(wasmUrl);
  env.webgpu.adapter = adapter;
  const planes = await encode(image, model);
  const decoder = await InferenceSession.create(model.decoder, { executionProviders: ['webgpu'] });
  try {
    status('Sampling the 3D surface…');
    const density = new Float32Array(gridSide ** 3);
    for (let start = 0; start < density.length; start += batchSize) {
      const points = gridPoints(start, Math.min(batchSize, density.length - start));
      density.set(await decode(decoder, planes, points, false), start);
    }
    status('Building and coloring the mesh…');
    const { positions, indices } = polygonize(density);
    const colors = new Float32Array(positions.length);
    for (let start = 0; start < positions.length; start += batchSize * 3) {
      colors.set(await decode(decoder, planes, positions.subarray(start, start + batchSize * 3), true), start);
    }
    const glb = await writeMesh(positions, indices, colors);
    const adapterName = [adapter.info.vendor, adapter.info.architecture].filter(Boolean).join(' ') || 'hardware adapter';
    const result: GenerateUpdate = {
      kind: 'done', glb, triangles: indices.length / 3, seconds: (performance.now() - started) / 1000, adapter: adapterName,
    };
    worker.postMessage(result, [glb]);
  } finally {
    await decoder.release();
  }
}

worker.onmessage = ({ data }: MessageEvent<GenerateRequest>) => {
  void reconstruct(data).catch((error: unknown) => {
    update({ kind: 'error', message: error instanceof Error ? error.message : 'Local generation failed.' });
  });
};
