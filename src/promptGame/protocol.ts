export type GenerationMessage =
  | { kind: 'progress'; progress: number; text: string }
  | { kind: 'generating' }
  | { kind: 'result'; output: string }
  | { kind: 'error'; message: string };

export const runGenreLabels = { topDown: 'Top-down', platformer: 'Side-view platformer' };
export type RunGenre = keyof typeof runGenreLabels;
export type GenerationRequest = { prompt: string; genre: RunGenre };
