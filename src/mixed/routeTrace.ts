export type Decision = {
  kind: 'decision';
  source: number;
  destination: number | null;
  reason: 'first-match' | 'fallback' | 'next' | 'explicit-end' | 'last-stage';
  trigger: 'threshold' | 'pickups' | 'arrival';
  evaluated?: boolean[];
  values: Record<string, number>;
};
export type RouteEvent = Decision | { kind: 'reset' } | { kind: 'visit'; index: number };

const HISTORY_LIMIT = 20;
export const initialTrace = { index: 0, history: [] as Decision[] };

export function recordRouteEvent(state: typeof initialTrace, event: RouteEvent): typeof initialTrace {
  if (event.kind === 'reset') return initialTrace;
  if (event.kind === 'visit') return { ...state, index: event.index };
  return { ...state, history: [event, ...state.history.slice(0, HISTORY_LIMIT - 1)] };
}
