export interface GenerateRequest {
  image: File;
  download: boolean;
}

export type GenerateUpdate =
  | { kind: 'status'; message: string }
  | { kind: 'download'; received: number }
  | { kind: 'done'; glb: ArrayBuffer; triangles: number; seconds: number; adapter: string }
  | { kind: 'error'; message: string };
