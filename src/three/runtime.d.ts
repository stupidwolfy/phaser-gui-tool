import type { Object3D, PerspectiveCamera, Scene } from 'three';
import type { Node3D, Project3D } from './model';
import type { LoadedModels } from './glb.js';

export function createStage(host: HTMLElement, editable?: boolean): {
  canvas: HTMLCanvasElement;
  scene: Scene;
  camera: PerspectiveCamera;
  objects: Map<string, Object3D>;
  setNodes(nodes: Node3D[], models: LoadedModels): void;
  render(): void;
  dispose(): void;
};

export function mountGame(host: HTMLElement, project: Project3D, models: LoadedModels): () => void;
