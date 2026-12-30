import { useLayoutEffect, useRef, useState } from 'react';
import { sharedVariableIds, type MixedProject } from './model';
import { comparisons, stageName, variableName } from './Route';
import { initialTrace, recordRouteEvent, type RouteEvent } from './routeTrace';
const outcomes = {
  'first-match': 'First match',
  fallback: 'Fallback',
  next: 'Next in order',
  'explicit-end': 'Explicit ending',
  'last-stage': 'End of route',
};

export function MixedPlay({ html, session, project, showDebug }: {
  html: string;
  session: string;
  project: MixedProject;
  showDebug: boolean;
}) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [state, setState] = useState(initialTrace);
  useLayoutEffect(() => {
    const onMessage = ({ source, data }: MessageEvent) => {
      if (source !== frame.current?.contentWindow || data?.mixedRouteDebug !== session) return;
      const event = data.event as RouteEvent;
      if (event?.kind === 'reset' || event?.kind === 'visit' || event?.kind === 'decision')
        setState(current => recordRouteEvent(current, event));
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [session]);

  return <>
    <iframe ref={frame} title="Mixed game" sandbox="allow-scripts" srcDoc={html} />
    {showDebug && <aside className="mixed-debugger" aria-label="Route debugger" tabIndex={0}>
      <h2>Route debugger</h2>
      <p>Current stage {stageName(project, state.index)} ({project.stages.length} stages)</p>
      {!state.history.length && <p>No route decisions yet.</p>}
      <ol aria-label="Recent decisions">
        {state.history.map(decision => {
          const stage = project.stages[decision.source];
          return <li key={decision.source}>
            <h3>{stageName(project, decision.source)}</h3>
            <p><strong>{outcomes[decision.reason]}</strong>
              {decision.destination !== null && <> → {stageName(project, decision.destination)}</>}
            </p>
            {decision.trigger === 'threshold' && stage.dimension === '2d' &&
              <p>Exit threshold met · {variableName(project, stage.watchId)} ≥ {stage.goal}</p>}
            {decision.trigger === 'pickups' && stage.dimension === '3d' &&
              <p>Pickup goal met · {stage.pickupGoal} · After pickup and completion changes</p>}
            {decision.trigger === 'arrival' && <p>On arrival · This scene stays playable</p>}
            <p>Committed values · {sharedVariableIds(project)
              .map(id => `${variableName(project, id)} ${decision.values[id]}`).join(' · ')}</p>
            {stage.flow?.kind === 'choose' && <ol aria-label="Choices in priority order">
              {stage.flow.branches.map((choice, n) => {
                const result = decision.evaluated?.[n];
                const target = project.stages.findIndex(s => s.id === choice.target);
                return <li key={choice.id}>
                  {variableName(project, choice.variableId)} {comparisons[choice.op]} {choice.value}
                  {' → '}{stageName(project, target)}
                  {' · '}<strong>{result === undefined ? 'Not evaluated' : result ? 'True' : 'False'}</strong>
                </li>;
              })}
            </ol>}
          </li>;
        })}
      </ol>
    </aside>}
  </>;
}
