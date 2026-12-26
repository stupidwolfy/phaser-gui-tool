import { BufferAttribute, BufferGeometry, Mesh, MeshStandardMaterial } from 'three';
import { GLTFExporter } from 'three/addons/exporters/GLTFExporter.js';
import { MAX_MODEL_BYTES } from '../model';

export const gridSide = 49;
export const featureWidth = 120;
const planeSide = 64;
const level = 25;
const maxTriangles = 80_000;
const planeAxes = [[0, 1], [0, 2], [1, 2]] as const;

export function samplePlanes(planes: Float32Array, points: Float32Array) {
  const features = new Float32Array(points.length / 3 * featureWidth);
  const pixel = (edge: number) => (edge + 1) * planeSide / 2 - 0.5;
  for (let start = 0; start < points.length; start += 3) {
    for (const [plane, [u, v]] of planeAxes.entries()) {
      const column = pixel(points[start + u]);
      const row = pixel(points[start + v]);
      const x = Math.floor(column), y = Math.floor(row);
      const dx = column - x, dy = row - y;
      const at = (index: number, xx: number, yy: number) =>
        xx >= 0 && xx < planeSide && yy >= 0 && yy < planeSide ? planes[index + yy * planeSide + xx] : 0;
      for (let channel = 0; channel < 40; channel += 1) {
        const index = (plane * 40 + channel) * planeSide ** 2;
        const top = at(index, x, y) * (1 - dx) + at(index, x + 1, y) * dx;
        const bottom = at(index, x, y + 1) * (1 - dx) + at(index, x + 1, y + 1) * dx;
        features[(start / 3) * featureWidth + plane * 40 + channel] = top * (1 - dy) + bottom * dy;
      }
    }
  }
  return features;
}

function gridPoint(index: number) {
  const toUnit = (i: number) => i / (gridSide - 1) * 2 - 1;
  return [
    toUnit(index % gridSide),
    toUnit(Math.floor(index / gridSide) % gridSide),
    toUnit(Math.floor(index / gridSide ** 2)),
  ];
}

export function gridPoints(start: number, count: number) {
  const points = new Float32Array(count * 3);
  for (let i = 0; i < count; i += 1) points.set(gridPoint(start + i), i * 3);
  return points;
}

// A consistent cube split shares edge vertices between adjacent cells.
const tetrahedra = [[0, 5, 1, 6], [0, 1, 2, 6], [0, 2, 3, 6], [0, 3, 7, 6], [0, 7, 4, 6], [0, 4, 5, 6]];
const zStride = gridSide ** 2;
const offsets = [0, 1, 1 + gridSide, gridSide, zStride, zStride + 1, zStride + 1 + gridSide, zStride + gridSide];
const gridCount = gridSide ** 3;

export function polygonize(density: Float32Array) {
  const positions: number[] = [];
  const indices: number[] = [];
  const edges = new Map<number, number>();
  function vertex(a: number, b: number) {
    const key = Math.min(a, b) * gridCount + Math.max(a, b);
    const existing = edges.get(key);
    if (existing !== undefined) return existing;
    const from = gridPoint(a), to = gridPoint(b);
    const t = (level - density[a]) / (density[b] - density[a]);
    const index = positions.length / 3;
    for (let axis = 0; axis < 3; axis += 1) positions.push(from[axis] + t * (to[axis] - from[axis]));
    edges.set(key, index);
    return index;
  }
  function face(a: number, b: number, c: number, inside: number, outside: number) {
    const [ox, oy, oz] = gridPoint(outside);
    const [ix, iy, iz] = gridPoint(inside);
    const [dx, dy, dz] = [ox - ix, oy - iy, oz - iz];
    const [ax, ay, az] = [positions[a * 3], positions[a * 3 + 1], positions[a * 3 + 2]];
    const [ux, uy, uz] = [positions[b * 3] - ax, positions[b * 3 + 1] - ay, positions[b * 3 + 2] - az];
    const [vx, vy, vz] = [positions[c * 3] - ax, positions[c * 3 + 1] - ay, positions[c * 3 + 2] - az];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    if (!nx && !ny && !nz) return;
    if (nx * dx + ny * dy + nz * dz > 0) indices.push(a, b, c);
    else indices.push(a, c, b);
    if (indices.length > maxTriangles * 3) throw new Error('This reconstruction exceeds the 80,000 triangle limit.');
  }
  for (let z = 0; z < gridSide - 1; z += 1) {
    for (let y = 0; y < gridSide - 1; y += 1) {
      for (let x = 0; x < gridSide - 1; x += 1) {
        const origin = x + y * gridSide + z * zStride;
        const signs = offsets.map((offset) => density[origin + offset] > level);
        if (signs.every(Boolean) || signs.every((sign) => !sign)) continue;
        for (const tetra of tetrahedra) {
          const inside = tetra.filter((corner) => signs[corner]).map((corner) => origin + offsets[corner]);
          const outside = tetra.filter((corner) => !signs[corner]).map((corner) => origin + offsets[corner]);
          if (!inside.length || !outside.length) continue;
          if (inside.length === 2) {
            const [a, b] = inside, [c, d] = outside;
            const ac = vertex(a, c), ad = vertex(a, d), bc = vertex(b, c), bd = vertex(b, d);
            face(ac, ad, bc, a, c);
            face(ad, bd, bc, a, c);
          } else {
            const lone = inside.length === 1 ? inside[0] : outside[0];
            const other = inside.length === 1 ? outside : inside;
            const [a, b, c] = other.map((corner) => vertex(lone, corner));
            face(a, b, c, inside[0], outside[0]);
          }
        }
      }
    }
  }
  if (!indices.length) throw new Error('No surface was found. Try a tightly framed PNG cutout of a solid object.');
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices) };
}

export async function writeMesh(positions: Float32Array, indices: Uint32Array, colors: Float32Array) {
  // TripoSR's Z-up model to the upstream demo's Y-up viewing orientation.
  // Adjust the pivot to the bottom so newly placed objects sit on the ground.
  const radius = 0.87;
  let bottom = Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const [x, y, z] = positions.subarray(i, i + 3);
    positions.set([-y * radius, z * radius, -x * radius], i);
    bottom = Math.min(bottom, positions[i + 1]);
  }
  for (let i = 1; i < positions.length; i += 3) positions[i] -= bottom;
  for (let i = 0; i < colors.length; i += 1) {
    const s = Math.max(0, Math.min(1, colors[i]));
    colors[i] = s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }
  const geometry = new BufferGeometry();
  const material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.9 });
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('color', new BufferAttribute(colors, 3));
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.computeVertexNormals();
  try {
    const result = await new GLTFExporter().parseAsync(new Mesh(geometry, material), { binary: true });
    if (!(result instanceof ArrayBuffer) || result.byteLength > MAX_MODEL_BYTES) {
      throw new Error('The generated GLB exceeds the 8 MiB asset limit.');
    }
    return result;
  } finally {
    geometry.dispose();
    material.dispose();
  }
}
