import type { Object3D } from 'three';
import type { Asset3D } from './model';

export interface LoadedModel {
  scene: Object3D;
  dispose(): void;
}

export type LoadedModels = ReadonlyMap<string, LoadedModel>;
export function loadGLB(bytes: ArrayBuffer): Promise<LoadedModel>;
export function loadAssetModel(asset: Asset3D): Promise<LoadedModel>;
