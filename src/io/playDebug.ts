// Only primitive values and indexes cross the opaque iframe boundary.
// Scene, variable and rule labels always come from the editor's own project.
export const RULE_LIMIT = 128;
export const VALUE_LIMIT = 64;
export const TEXT_LIMIT = 256;
export const outcomes = ['Condition not met', 'Cooldown active', 'Actions started'] as const;

export interface DebugRun {
  session: string;
  parentOrigin: string;
}

export interface PlaySample {
  scene: number;
  values: (number | string | null)[];
  history: number[][];
}

export function readSample(event: MessageEvent, sender: Window | null, session: string,
  sceneCounts: number[], variableCount: number): PlaySample | null {
  if (!sender || event.source !== sender || event.origin !== 'null') return null;
  const data = event.data;
  if (data?.kind !== 'play-diagnostics' || data.session !== session) return null;
  const { scene, values, history } = data;
  if (!Number.isInteger(scene) || scene < 0 || scene >= sceneCounts.length) return null;
  if (!Array.isArray(values) || values.length !== Math.min(variableCount, VALUE_LIMIT) ||
      !Array.isArray(history) || history.length !== Math.min(sceneCounts[scene], RULE_LIMIT)) return null;
  for (const value of values) {
    if (value !== null && !Number.isFinite(value) &&
        !(typeof value === 'string' && value.length <= TEXT_LIMIT)) return null;
  }
  for (const row of history) {
    if (!Array.isArray(row) || row.length > 3) return null;
    for (const code of row) {
      if (!Number.isInteger(code) || code < 0 || code >= outcomes.length) return null;
    }
  }
  return { scene, values, history };
}

/** One sampler per scene lifetime. A hot overlap only updates a short local
 * history. Never post from a physics callback or run a condition for display. */
export function diagnosticLines(name: string, run: DebugRun, scene: number,
  keys: string[], count: number): string[] {
  return [
    `const ${name} = (() => {`,
    `  const keys = ${JSON.stringify(keys.slice(0, VALUE_LIMIT))};`,
    `  const history = ${JSON.stringify(Array.from({ length: Math.min(count, RULE_LIMIT) }, () => []))};`,
    '  const timer = window.setInterval(() => {',
    '    const values = keys.map(key => {',
    '      const value = this.registry.get(key);',
    `      if (typeof value === "string") return value.length <= ${TEXT_LIMIT} ? value : value.slice(0, ${TEXT_LIMIT - 1}) + "…";`,
    '      return window.Number.isFinite(value) ? value : null;',
    '    });',
    `    window.parent.postMessage({ kind: "play-diagnostics", session: ${JSON.stringify(run.session)}, scene: ${scene}, values, history }, ${JSON.stringify(run.parentOrigin)});`,
    '  }, 160);',
    '  this.events.once("shutdown", () => window.clearInterval(timer));',
    '  return (index, code) => {',
    '    const row = history[index];',
    '    if (row[row.length - 1] === code) return;',
    '    if (row.length === 3) row.shift();',
    '    row.push(code);',
    '  };',
    '})();',
  ];
}
