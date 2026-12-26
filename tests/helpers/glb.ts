import { solidPng } from './png';

export const modelColor = '#f623da';
export const modelCenter = [-1.6, 1.2, -0.7] as const;

/** A textured tile with two nested glTF transforms, generated without a source file. */
export function texturedGlb(options: {
  padding?: number;
  invalidTexture?: boolean;
  uri?: string;
  extension?: string;
} = {}) {
  const position = [-0.8, 0, -0.8, -0.8, 0, 0.8, 0.8, 0, 0.8, 0.8, 0, -0.8];
  const uv = [0, 0, 0, 1, 1, 1, 1, 0];
  const indices = [0, 1, 2, 0, 2, 3];
  const texture = solidPng(4, 4, modelColor);
  // Corrupt the IDAT zlib header while leaving the PNG signature and IHDR intact.
  if (options.invalidTexture) texture[41] = 0;
  const textureStart = 48 + 32 + 12;
  const byteLength = textureStart + texture.length + (options.padding ?? 0);
  const bin = Buffer.alloc(Math.ceil(byteLength / 4) * 4);
  position.forEach((value, i) => bin.writeFloatLE(value, i * 4));
  uv.forEach((value, i) => bin.writeFloatLE(value, 48 + i * 4));
  indices.forEach((value, i) => bin.writeUInt16LE(value, 80 + i * 2));
  texture.copy(bin, textureStart);
  const document = {
    asset: { version: '2.0' },
    extensionsUsed: ['KHR_materials_unlit', ...(options.extension ? [options.extension] : [])],
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [
      { translation: [-2, 1.2, -0.7], children: [1] },
      { translation: [0.4, 0, 0], mesh: 0, extras: { nodeId: 'untrusted-child-id' } },
    ],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, TEXCOORD_0: 1 }, indices: 2, material: 0 }] }],
    materials: [{
      extensions: { KHR_materials_unlit: {} },
      doubleSided: true,
      pbrMetallicRoughness: { baseColorTexture: { index: 0 } },
    }],
    textures: [{ source: 0 }],
    images: [options.uri ? { uri: options.uri } : { bufferView: 3, mimeType: 'image/png' }],
    accessors: [
      { bufferView: 0, componentType: 5126, count: 4, type: 'VEC3', min: [-0.8, 0, -0.8], max: [0.8, 0, 0.8] },
      { bufferView: 1, componentType: 5126, count: 4, type: 'VEC2' },
      { bufferView: 2, componentType: 5123, count: 6, type: 'SCALAR' },
    ],
    bufferViews: [
      { buffer: 0, byteOffset: 0, byteLength: 48 },
      { buffer: 0, byteOffset: 48, byteLength: 32 },
      { buffer: 0, byteOffset: 80, byteLength: 12 },
      { buffer: 0, byteOffset: textureStart, byteLength: texture.length },
    ],
    buffers: [{ byteLength }],
  };
  const json = Buffer.from(JSON.stringify(document));
  const jsonLength = Math.ceil(json.length / 4) * 4;
  const start = Buffer.alloc(20 + jsonLength + 8, 0x20);
  start.write('glTF');
  start.writeUInt32LE(2, 4);
  start.writeUInt32LE(start.length + bin.length, 8);
  start.writeUInt32LE(jsonLength, 12);
  start.write('JSON', 16);
  json.copy(start, 20);
  start.writeUInt32LE(bin.length, 20 + jsonLength);
  start.write('BIN\0', 24 + jsonLength);
  return Buffer.concat([start, bin]);
}
