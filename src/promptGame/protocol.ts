export type GenerationMessage =
  | { kind: 'progress'; progress: number; text: string }
  | { kind: 'generating' }
  | { kind: 'result'; output: string }
  | { kind: 'error'; message: string };
