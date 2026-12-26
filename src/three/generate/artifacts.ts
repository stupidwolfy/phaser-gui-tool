const revision = '6f63d20348a169e9a2f04bdd8c520816dd3200e0';
const modelRoot = `https://huggingface.co/cgb/triposr-onnx-webgpu/resolve/${revision}/`;
const cacheDirectory = `phaser-triposr-${revision}`;
export const files = {
  encoder: ['triplane_q8.onnx', 885712, '7721f5a45e79e02de8c6e909c21fb8e922fd0b594038a8fc1cfefa42c79ad6d5'],
  weights: ['triplane_q8.onnx.data', 483785728, '50bf9b1c1218dc2c7fb6051d0d2cb7a48a1c5f75cc86e67a9d0e09a931298e35'],
  decoder: ['decoder.onnx', 173796, '6ff43581f1d2b46aa61764c2729a8d33985b51cb6c8088cf36ffee3fd70355eb'],
} as const;
type ModelFile = typeof files[keyof typeof files];
const locationOf = (file: ModelFile) => modelRoot + file[0];
export const modelSize = Object.values(files).reduce((bytes, file) => bytes + file[1], 0);

async function openModelDirectory() {
  const root = await navigator.storage.getDirectory();
  return root.getDirectoryHandle(cacheDirectory, { create: true });
}

export async function clearModelFiles() {
  const root = await navigator.storage.getDirectory();
  try {
    await root.removeEntry(cacheDirectory, { recursive: true });
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotFoundError') throw error;
  }
}

async function read(directory: FileSystemDirectoryHandle, name: string) {
  try {
    return await (await directory.getFileHandle(name)).getFile();
  } catch (error) {
    if (error instanceof DOMException && error.name === 'NotFoundError') return null;
    throw error;
  }
}

async function write(directory: FileSystemDirectoryHandle, name: string, bytes: ArrayBuffer) {
  const handle = await directory.getFileHandle(name, { create: true });
  const writer = await handle.createWritable();
  try {
    const data = new Uint8Array(bytes);
    const chunkSize = 8 * 1024 ** 2;
    for (let from = 0; from < data.length; from += chunkSize) {
      await writer.write(data.subarray(from, from + chunkSize));
    }
    await writer.close();
  } catch (error) {
    await writer.abort().catch(() => {});
    throw error;
  }
}

export async function missingModelBytes() {
  const directory = await openModelDirectory();
  let missing = 0;
  for (const file of Object.values(files)) {
    if ((await read(directory, file[0]))?.size !== file[1]) missing += file[1];
  }
  return missing;
}

async function matches(buffer: ArrayBuffer, file: ModelFile) {
  if (buffer.byteLength !== file[1]) return false;
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  return Array.from(hash, (byte) => byte.toString(16).padStart(2, '0')).join('') === file[2];
}

export async function readModelFiles(allowDownload: boolean, progress: (received: number) => void) {
  const directory = await openModelDirectory();
  let received = 0;
  const output = {} as Record<keyof typeof files, ArrayBuffer>;
  for (const key of Object.keys(files) as (keyof typeof files)[]) {
    const file = files[key];
    const url = locationOf(file);
    const cached = await read(directory, file[0]);
    if (cached?.size === file[1]) {
      const buffer = await cached.arrayBuffer();
      if (await matches(buffer, file)) {
        output[key] = buffer;
        received += file[1];
        continue;
      }
      await directory.removeEntry(file[0]);
      throw new Error(`The cached ${file[0]} failed verification. Download it again to continue.`);
    }
    if (!allowDownload) throw new Error('The model download is required. Reopen the generator to check the cache.');
    const response = await fetch(url, { credentials: 'omit', referrerPolicy: 'no-referrer' }).catch(() => null);
    if (!response?.ok || !response.body) throw new Error(`Could not download ${file[0]} from Hugging Face.`);
    const reader = response.body.getReader();
    const bytes = new Uint8Array(file[1]);
    let offset = 0;
    let lastUpdate = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        if (offset + value.length > bytes.length) throw new Error(`${file[0]} is larger than expected.`);
        bytes.set(value, offset);
        offset += value.length;
        if (performance.now() - lastUpdate > 100) {
          progress(received + offset);
          lastUpdate = performance.now();
        }
      }
    } finally {
      await reader.cancel();
    }
    if (offset !== bytes.length || !(await matches(bytes.buffer, file))) {
      throw new Error(`${file[0]} failed size or SHA-256 verification.`);
    }
    try {
      await write(directory, file[0], bytes.buffer);
    } catch (error) {
      throw new Error(`Could not cache ${file[0]} in browser storage. ${error instanceof Error ? error.message : ''}`.trim());
    }
    output[key] = bytes.buffer;
    received += bytes.length;
    progress(received);
  }
  return output;
}

export async function browserRuntime(url: string) {
  const directory = await openModelDirectory();
  const request = new URL(url, self.location.origin);
  const fileName = request.pathname.split('/').at(-1)!;
  const cached = await read(directory, fileName);
  if (cached?.size) return cached.arrayBuffer();
  const response = await fetch(request, { credentials: 'same-origin' });
  if (!response.ok) throw new Error('The local ONNX runtime could not load.');
  const bytes = await response.arrayBuffer();
  await write(directory, fileName, bytes);
  return bytes;
}
