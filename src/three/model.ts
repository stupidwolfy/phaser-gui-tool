export const kinds = ['ground', 'cube', 'sphere', 'camera', 'light'] as const;
const objectKinds = [...kinds, 'model'] as const;
export const roles = ['decoration', 'wall', 'player', 'collectible'] as const;
export type Kind3D = typeof objectKinds[number];
export type Role3D = typeof roles[number];
export type Vector3D = [number, number, number];
export interface Body3D {
  type: 'fixed' | 'dynamic';
  density: number;
  friction: number;
  restitution: number;
}

export const defaultBody: Body3D = { type: 'fixed', density: 1, friction: 0.6, restitution: 0 };
export const gravityRange = [-30, 0] as const;
export function hasCollider(kind: Kind3D) {
  return kind === 'ground' || kind === 'cube' || kind === 'sphere';
}

export interface Node3D {
  id: string;
  name: string;
  kind: Kind3D;
  role: Role3D;
  position: Vector3D;
  rotation: Vector3D;
  scale: Vector3D;
  color: string;
  intensity: number;
  assetId?: string;
  body?: Body3D;
}

export interface Asset3D {
  id: string;
  name: string;
  /** Original GLB bytes encoded in base64. */
  glb: string;
}

export interface Project3D {
  format: 'phaser-gui-tool-3d';
  version: 2;
  name: string;
  nodes: Node3D[];
  assets: Asset3D[];
  gravityY?: number;
}

export const MAX_NODES = 250;
export const MAX_ASSETS = 32;
export const MAX_MODEL_BYTES = 8 * 1024 * 1024;
export const MAX_LIBRARY_BYTES = 16 * 1024 * 1024;
export const MAX_FILE_BYTES = Math.ceil(MAX_LIBRARY_BYTES / 3) * 4 + 512_000;
export const labels: Record<Kind3D, string> = {
  ground: 'Ground', cube: 'Cube', sphere: 'Sphere', camera: 'Camera', light: 'Light', model: 'Model',
};
export const transformLimits = {
  position: [-256, 256],
  rotation: [-360, 360],
  scale: [0.05, 128],
} as const;

export function makeNode(kind: Kind3D, id: string): Node3D {
  return {
    id,
    name: labels[kind],
    kind,
    role: 'decoration',
    position: kind === 'light' ? [0, 8, 4] : [0, 0.5, 0],
    rotation: [0, 0, 0],
    scale: kind === 'ground' ? [10, 0.2, 10] : [1, 1, 1],
    color: kind === 'light' ? '#fff1dc' : '#498cbd',
    intensity: 2.6,
  };
}

export function padRun3D(): Project3D {
  function node(id: string, kind: Kind3D, name: string, parts: Partial<Node3D>): Node3D {
    return { ...makeNode(kind, id), name, ...parts };
  }

  const wall = (id: string, name: string, position: Vector3D, scale: Vector3D) =>
    node(id, 'cube', name, { position, scale, role: 'wall', color: '#427796' });
  const coin = (id: string, position: Vector3D) =>
    node(id, 'sphere', 'Collectible', { position, scale: [0.58, 0.58, 0.58], role: 'collectible', color: '#ffc851' });

  return {
    format: 'phaser-gui-tool-3d',
    version: 2,
    name: 'Pad Run 3D',
    assets: [],
    nodes: [
      node('floor', 'ground', 'Arena floor', { position: [0, -0.1, 0], scale: [14, 0.2, 10], color: '#263b54' }),
      wall('north', 'North wall', [0, 0.4, -5], [14, 0.8, 0.3]),
      wall('south', 'South wall', [0, 0.4, 5], [14, 0.8, 0.3]),
      wall('west', 'West wall', [-7, 0.4, 0], [0.3, 0.8, 10]),
      wall('east', 'East wall', [7, 0.4, 0], [0.3, 0.8, 10]),
      wall('barrier', 'Center barrier', [0, 0.55, 0], [1, 1.1, 4.5]),
      wall('block', 'Raised block', [3.5, 0.55, 1.7], [2.4, 1.1, 0.8]),
      node('runner', 'sphere', 'Runner', { position: [-4.5, 0.45, 2], scale: [0.9, 0.9, 0.9], role: 'player', color: '#58e7bc' }),
      coin('coin-a', [-4.5, 0.42, -0.7]),
      coin('coin-b', [-2, 0.42, -3.6]),
      coin('coin-c', [4.6, 0.42, -3.2]),
      coin('coin-d', [2.5, 0.42, 3.3]),
      coin('coin-e', [5.7, 0.42, 0.5]),
      node('camera', 'camera', 'Game camera', { position: [0, 13, 12], rotation: [-47, 0, 0] }),
      node('sun', 'light', 'Sun', { position: [-4, 8, 5] }),
    ],
  };
}

export function physicsDemo3D(): Project3D {
  const scene = padRun3D();
  const cube = (id: string, name: string, position: Vector3D, color: string): Node3D => ({
    ...makeNode('cube', id), name, position, color, body: { ...defaultBody, type: 'dynamic' },
  });
  return {
    ...scene, name: 'Physics Lab', gravityY: -9.81,
    nodes: [
      ...scene.nodes.filter(({ id }) => !['barrier', 'block'].includes(id)).map((node): Node3D => {
        if (node.id === 'floor') return { ...node, body: { ...defaultBody } };
        if (node.id === 'runner') return { ...node, position: [-4.5, 0.46, 2] };
        return node;
      }),
      cube('push-box', 'Push box', [-2.8, 0.52, 2], '#f88850'),
      cube('fall-box', 'Falling box', [2.4, 3.6, -0.5], '#f35db0'),
      {
        ...makeNode('sphere', 'fall-ball'), name: 'Bouncing ball', position: [0.3, 4.6, -1.2],
        color: '#7e9fff', body: { ...defaultBody, type: 'dynamic', restitution: 0.65 },
      },
    ],
  };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function between(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && value >= min && value <= max;
}

function vector(value: unknown, [min, max]: readonly [number, number]): value is Vector3D {
  return Array.isArray(value) && value.length === 3 && value.every((item) => between(item, min, max));
}

function listed<T extends string>(list: readonly T[], value: unknown): value is T {
  return list.includes(value as T);
}

function validId(value: unknown): value is string {
  return typeof value === 'string' && /^[a-zA-Z0-9_-]{1,80}$/.test(value);
}

export function modelByteLength(glb: string) {
  const padding = glb.endsWith('==') ? 2 : Number(glb.endsWith('='));
  return glb.length / 4 * 3 - padding;
}

function parseAssets(value: unknown): Asset3D[] {
  if (!Array.isArray(value) || value.length > MAX_ASSETS) throw new Error('Invalid 3D asset library.');
  const ids = new Set<string>();
  let total = 0;
  return value.map((asset: unknown) => {
    if (!record(asset) || !validId(asset.id) || ids.has(asset.id) ||
        typeof asset.name !== 'string' || !asset.name.trim() || asset.name.length > 100 ||
        typeof asset.glb !== 'string' || asset.glb.length % 4 !== 0 ||
        modelByteLength(asset.glb) < 20 || modelByteLength(asset.glb) > MAX_MODEL_BYTES ||
        /[^A-Za-z0-9+/=]/.test(asset.glb) ||
        (asset.glb.includes('=') && asset.glb.indexOf('=') !== asset.glb.length - (asset.glb.endsWith('==') ? 2 : 1))) {
      throw new Error('The 3D project contains an invalid GLB asset.');
    }
    ids.add(asset.id);
    total += modelByteLength(asset.glb);
    if (total > MAX_LIBRARY_BYTES) throw new Error('The 3D asset library exceeds 16 MiB.');
    return { id: asset.id, name: asset.name, glb: asset.glb };
  });
}

export function parseProject3D(raw: string): Project3D {
  const data: unknown = JSON.parse(raw);
  if (!record(data) || data.format !== 'phaser-gui-tool-3d' || (data.version !== 1 && data.version !== 2)) {
    throw new Error('Choose a Three.js project (.scene3d.json) with version 1 or 2.');
  }
  const assets = data.version === 1 ? [] : parseAssets(data.assets);
  const assetsById = new Set(assets.map((asset) => asset.id));
  if (typeof data.name !== 'string' || data.name.length > 100 || !Array.isArray(data.nodes) || data.nodes.length > MAX_NODES) {
    throw new Error('Invalid 3D project name or scene.');
  }
  const ids = new Set<string>();
  let cameras = 0;
  let players = 0;
  const nodes = data.nodes.map((node: unknown): Node3D => {
    if (!record(node) || !validId(node.id) ||
      ids.has(node.id) || typeof node.name !== 'string' || node.name.length > 100 ||
      !listed(objectKinds, node.kind) || !listed(roles, node.role) ||
      !vector(node.position, transformLimits.position) || !vector(node.rotation, transformLimits.rotation) ||
      !vector(node.scale, transformLimits.scale) || typeof node.color !== 'string' ||
      !/^#[0-9a-f]{6}$/i.test(node.color) || !between(node.intensity, 0, 10) ||
      ((node.kind === 'camera' || node.kind === 'light') && node.role !== 'decoration')) {
      throw new Error('The 3D project contains an invalid object.');
    }
    ids.add(node.id);
    if (node.kind === 'camera') cameras += 1;
    if (node.role === 'player') players += 1;
    const { id, name, kind, role, position, rotation, scale, color, intensity, assetId } = node;
    const result: Node3D = { id, name, kind, role, position, rotation, scale, color, intensity };
    if (node.body !== undefined) {
      const body = node.body;
      if (!hasCollider(kind) || !record(body) || (body.type !== 'fixed' && body.type !== 'dynamic') ||
          !between(body.density, 0.05, 20) || !between(body.friction, 0, 1) || !between(body.restitution, 0, 1)) {
        throw new Error('The 3D project contains an invalid rigid body.');
      }
      result.body = { type: body.type, density: body.density, friction: body.friction, restitution: body.restitution };
    }
    if (kind !== 'model') return result;
    if (typeof assetId !== 'string' || !assetsById.has(assetId)) {
      throw new Error('A model object refers to a missing GLB asset.');
    }
    return { ...result, assetId };
  });
  if (cameras > 1 || players > 1) throw new Error('A scene can have one game camera and one player.');
  const result: Project3D = { format: data.format, version: 2, name: data.name, nodes, assets };
  if (data.gravityY !== undefined) {
    if (!between(data.gravityY, ...gravityRange)) throw new Error('The 3D project contains invalid gravity.');
    result.gravityY = data.gravityY;
  }
  return result;
}

export function playIssue(project: Project3D) {
  if (!project.nodes.some((node) => node.kind === 'camera')) return 'Add a game camera to play or export.';
  if (!project.nodes.some((node) => node.role === 'player')) return 'Assign the Player role to a mesh to play or export.';
  if (project.gravityY !== undefined && project.nodes.some((node) =>
    (node.role === 'wall' || node.role === 'player') && !hasCollider(node.kind))) {
    return 'Use primitive meshes for the player and walls in a physics scene.';
  }
  return null;
}
