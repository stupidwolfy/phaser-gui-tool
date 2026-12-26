import { LoadingManager, Texture } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// Decoder-free extensions supported by this static-mesh importer.
const supported = new Set([
  'KHR_mesh_quantization', 'KHR_texture_transform', 'KHR_materials_unlit',
  'KHR_materials_clearcoat', 'KHR_materials_emissive_strength', 'KHR_materials_ior',
  'KHR_materials_specular', 'KHR_materials_sheen', 'KHR_materials_transmission',
  'KHR_materials_volume', 'KHR_materials_iridescence', 'KHR_materials_anisotropy',
]);
const compressed = new Set([
  'KHR_draco_mesh_compression', 'EXT_meshopt_compression', 'KHR_texture_basisu',
  'MSFT_texture_dds',
]);
const malformed = () => new Error('Invalid or malformed GLB.');

function checkExtensions(names) {
  if (!Array.isArray(names)) throw malformed();
  for (const name of names) {
    if (compressed.has(name)) throw new Error('This GLB uses compression or a texture format that needs an unavailable decoder.');
    if (!supported.has(name)) throw new Error('This GLB uses an unsupported glTF extension.');
  }
}

function table(json, key, limit) {
  const entries = json[key] ?? [];
  if (!Array.isArray(entries) || entries.length > limit ||
      entries.some((entry) => !entry || typeof entry !== 'object' || Array.isArray(entry))) throw malformed();
  return entries;
}

function index(value, entries) {
  if (!Number.isInteger(value) || value < 0 || value >= entries.length) throw malformed();
  return entries[value];
}

function checkGraph(nodes, scenes) {
  const states = new Uint8Array(nodes.length);
  const hasParent = new Set();
  for (const node of nodes) {
    if (node.children === undefined) continue;
    if (!Array.isArray(node.children)) throw malformed();
    for (const child of node.children) {
      index(child, nodes);
      if (hasParent.has(child)) throw malformed();
      hasParent.add(child);
    }
  }
  function visit(id) {
    if (states[id] === 1) throw malformed();
    if (states[id] === 2) return;
    states[id] = 1;
    for (const child of nodes[id].children ?? []) visit(child);
    states[id] = 2;
  }
  nodes.forEach((_, id) => visit(id));
  for (const scene of scenes) {
    const roots = scene.nodes ?? [];
    if (!Array.isArray(roots) || new Set(roots).size !== roots.length) throw malformed();
    for (const root of roots) {
      index(root, nodes);
      if (hasParent.has(root)) throw malformed();
    }
  }
}

function checkContainer(bytes) {
  if (bytes.byteLength < 20) throw malformed();
  const header = new DataView(bytes);
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2 ||
      header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4e4f534a) throw malformed();
  const jsonLength = header.getUint32(12, true);
  const binHeader = 20 + jsonLength;
  if (jsonLength % 4 || binHeader > bytes.byteLength) throw malformed();
  let json;
  try {
    json = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(bytes, 20, jsonLength)));
  } catch {
    throw malformed();
  }
  if (json?.asset?.version !== '2.0' || (json.asset.minVersion && json.asset.minVersion !== '2.0')) throw malformed();
  checkExtensions(json.extensionsUsed ?? []);
  checkExtensions(json.extensionsRequired ?? []);
  // Inspect extension declarations where they actually occur as well. Custom
  // extras are opaque metadata and aren't interpreted as glTF extensions.
  const pending = [json];
  while (pending.length) {
    const part = pending.pop();
    for (const [key, value] of Object.entries(part)) {
      if (key === 'extensions') {
        if (!value || typeof value !== 'object' || Array.isArray(value)) throw malformed();
        checkExtensions(Object.keys(value));
      } else if (key !== 'extras' && value && typeof value === 'object') {
        pending.push(value);
      }
    }
  }

  const images = table(json, 'images', 32);
  const buffers = table(json, 'buffers', 16);
  if ([...buffers, ...images].some((resource) => 'uri' in resource)) {
    throw new Error('This GLB has URI resources. Embed all buffers and PNG or JPEG textures in the GLB binary chunk.');
  }
  if (binHeader + 8 > bytes.byteLength || header.getUint32(binHeader + 4, true) !== 0x004e4942) throw malformed();
  const binLength = header.getUint32(binHeader, true);
  if (binLength % 4 || binHeader + 8 + binLength > bytes.byteLength) throw malformed();
  for (let offset = binHeader + 8 + binLength; offset < bytes.byteLength;) {
    if (offset + 8 > bytes.byteLength || header.getUint32(offset + 4, true) === 0x004e4942) throw malformed();
    const length = header.getUint32(offset, true);
    if (length % 4 || offset + 8 + length > bytes.byteLength) throw malformed();
    offset += 8 + length;
  }
  const byteLength = buffers[0]?.byteLength;
  if (buffers.length !== 1 || !Number.isInteger(byteLength) || byteLength < 1 ||
      byteLength > binLength || binLength - byteLength > 3) throw malformed();
  const views = table(json, 'bufferViews', 2048);
  for (const view of views) {
    const offset = view.byteOffset ?? 0;
    if (view.buffer !== 0 || !Number.isInteger(offset) || offset < 0 ||
        !Number.isInteger(view.byteLength) || view.byteLength < 1 || offset + view.byteLength > byteLength) throw malformed();
  }
  for (const image of images) {
    if (image.mimeType !== 'image/png' && image.mimeType !== 'image/jpeg') {
      throw new Error('Use PNG or JPEG textures embedded in the GLB.');
    }
    const view = index(image.bufferView, views);
    const offset = binHeader + 8 + (view.byteOffset ?? 0);
    if (image.mimeType === 'image/png') {
      if (view.byteLength < 24 || header.getUint32(offset) !== 0x89504e47 ||
          header.getUint32(offset + 4) !== 0x0d0a1a0a || header.getUint32(offset + 12) !== 0x49484452) {
        throw new Error('Could not decode an embedded GLB texture.');
      }
      if (header.getUint32(offset + 16) > 4096 || header.getUint32(offset + 20) > 4096) {
        throw new Error('GLB textures must be 4096 pixels or smaller on each side.');
      }
    } else if (view.byteLength < 2 || header.getUint16(offset) !== 0xffd8) {
      throw new Error('Could not decode an embedded GLB texture.');
    }
  }
  const accessors = table(json, 'accessors', 2048);
  let elements = 0;
  for (const accessor of accessors) {
    const width = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT2: 4, MAT3: 9, MAT4: 16 }[accessor.type];
    if (!Number.isInteger(width) || !Number.isInteger(accessor.count) || accessor.count < 1) throw malformed();
    elements += accessor.count * width;
    if (elements > 8_000_000) throw new Error('This GLB has too much geometry for the editor.');
    if (accessor.bufferView !== undefined) index(accessor.bufferView, views);
  }
  const nodes = table(json, 'nodes', 512);
  const scenes = table(json, 'scenes', 16);
  const meshes = table(json, 'meshes', 256);
  if (table(json, 'animations', 512).length || table(json, 'skins', 512).length) {
    throw new Error('Import a static GLB mesh. Animation and skins are unsupported.');
  }
  if (table(json, 'cameras', 512).length) throw new Error('Import a GLB without cameras. Add a game camera in the editor.');
  index(json.scene ?? 0, scenes);
  checkGraph(nodes, scenes);
  for (const node of nodes) {
    if (node.mesh !== undefined) index(node.mesh, meshes);
  }
  let primitiveCount = 0;
  for (const mesh of meshes) {
    if (!Array.isArray(mesh.primitives) || !mesh.primitives.length) throw malformed();
    primitiveCount += mesh.primitives.length;
    for (const primitive of mesh.primitives) {
      if (!primitive || ![4, 5, 6].includes(primitive.mode ?? 4)) throw new Error('Import a GLB with triangle meshes.');
      const position = index(primitive.attributes?.POSITION, accessors);
      if (position.type !== 'VEC3') throw malformed();
      if (primitive.targets !== undefined) throw new Error('Import a static GLB without morph targets.');
      if (primitive.indices !== undefined) index(primitive.indices, accessors);
    }
  }
  if (primitiveCount > 1024) throw new Error('This GLB has too many mesh primitives for the editor.');
}

function collectResources(scenes) {
  const resources = new Set();
  const bitmaps = new Set();
  for (const scene of scenes) {
    scene.traverse((object) => {
      if (!object.isMesh) return;
      resources.add(object.geometry);
      for (const material of [object.material].flat()) {
        resources.add(material);
        for (const item of Object.values(material)) {
          if (!(item instanceof Texture)) continue;
          resources.add(item);
          if (typeof item.image?.close === 'function') bitmaps.add(item.image);
        }
      }
    });
  }
  return {
    resources,
    dispose: () => {
      for (const resource of resources) resource.dispose();
      for (const bitmap of bitmaps) bitmap.close();
    },
  };
}

export async function loadGLB(bytes) {
  checkContainer(bytes);
  const manager = new LoadingManager();
  const urls = new Set();
  let textureFailed = false;
  manager.onError = () => { textureFailed = true; };
  manager.setURLModifier((url) => {
    // The only URLs GLTFLoader may open are blobs it makes from the BIN chunk.
    if (!url.startsWith('blob:')) throw new Error('External GLB resources are blocked.');
    urls.add(url);
    return url;
  });

  let gltf;
  try {
    gltf = await new GLTFLoader(manager).parseAsync(bytes, '');
  } catch {
    throw new Error('Could not decode this GLB. Check the mesh and embedded textures.');
  } finally {
    for (const url of urls) URL.revokeObjectURL(url);
  }
  const { resources, dispose } = collectResources(gltf.scenes);
  try {
    if (textureFailed) throw new Error('Could not decode an embedded GLB texture.');
    let hasMesh = false;
    gltf.scene.traverse((object) => { if (object.isMesh) hasMesh = true; });
    if (!hasMesh) throw new Error('The GLB default scene has no triangle meshes.');
    for (const resource of resources) {
      if (resource.isTexture && (resource.image.width > 4096 || resource.image.height > 4096)) {
        throw new Error('GLB textures must be 4096 pixels or smaller on each side.');
      }
      if (!resource.isBufferGeometry) continue;
      const position = resource.getAttribute('position');
      if (position.count < 3) throw malformed();
      const indices = resource.index?.array;
      const count = indices?.length ?? position.count;
      if (count < 3 || count % 3 || indices?.some((id) => !Number.isInteger(id) || id < 0 || id >= position.count)) throw malformed();
      resource.computeBoundingBox();
      if ([...resource.boundingBox.min, ...resource.boundingBox.max].some((number) => !Number.isFinite(number))) throw malformed();
    }
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((object) => {
      if (object.matrixWorld.elements.some((number) => !Number.isFinite(number))) throw malformed();
    });
    return { scene: gltf.scene, dispose };
  } catch (error) {
    dispose();
    throw error;
  }
}

export function decodeGLB(glb) {
  const binary = atob(glb);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes.buffer;
}

export async function loadAssetModel(asset) {
  try {
    return await loadGLB(decodeGLB(asset.glb));
  } catch (error) {
    throw new Error(`${asset.name}: ${error instanceof Error ? error.message : 'Could not load GLB.'}`);
  }
}
