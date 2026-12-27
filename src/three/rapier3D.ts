import type Rapier from '@dimforge/rapier3d-compat';
import license from '../../node_modules/@dimforge/rapier3d-compat/LICENSE?raw';

export async function rapierSource() {
  const { default: source } = await import('../../node_modules/@dimforge/rapier3d-compat/dist/rapier.mjs?raw');
  return `/*!\n${license}\n*/\n${source.replace(/\/\/# sourceMappingURL=.*$/m, '')}`;
}

let engine: Promise<typeof Rapier> | undefined;
export function loadRapier() {
  engine ??= (async () => {
    const url = URL.createObjectURL(new Blob([await rapierSource()], { type: 'text/javascript' }));
    try {
      const { default: rapier } = await import(/* @vite-ignore */ url);
      await rapier.init();
      return rapier as typeof Rapier;
    } finally {
      URL.revokeObjectURL(url);
    }
  })().catch((error: unknown) => {
    engine = undefined;
    throw error;
  });
  return engine;
}
