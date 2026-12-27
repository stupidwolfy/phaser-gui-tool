import type { Project } from '../core/schema';
import type { Project3D } from '../three/model';

export type Dimension = '2d' | '3d';
export type EditorConnection = { onBack: () => void } & (
  | { dimension: '2d'; project: Project; onChange: (project: Project) => void }
  | { dimension: '3d'; project: Project3D; onChange: (project: Project3D) => void }
);

declare global {
  interface Window {
    connectMixedEditor?: (child: Window, dimension: Dimension) => EditorConnection | undefined;
  }
}

export function connectEditor() {
  const dimension = new URLSearchParams(location.search).get('mixed-editor');
  if (window.parent === window || (dimension !== '2d' && dimension !== '3d')) return;
  try { return window.parent.connectMixedEditor?.(window, dimension); }
  catch { return undefined; }
}
