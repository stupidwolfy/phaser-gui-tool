import { useRef, useState } from 'react';
import type { ValidationIssue } from '../core/schema';
import { useIsMobile } from './useMediaQuery';
import { useEditorStore } from '../core/store';
import { helpTopicForIssue } from './helpContent';

/** Shared, navigable result surface for Save, Play and every export. */
export function IssueSummary({ inPlayBar = false }: { inPlayBar?: boolean }) {
  const mobile = useIsMobile();
  const running = useEditorStore((state) => state.playGameRunning);
  const setRunning = useEditorStore((state) => state.setPlayGameRunning);
  const [expanded, setExpanded] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const issues = useEditorStore((state) => state.validationIssues);
  const focus = useEditorStore((state) => state.focusValidationIssue);
  const clear = useEditorStore((state) => state.showValidationIssues);
  const openHelp = useEditorStore((state) => state.openHelp);
  // Blocking validation prevents Play from opening, so errors keep the
  // full editor report. Only a running mobile game uses the disclosure.
  if (!issues.length || inPlayBar !== (mobile && running)) return null;
  const errors = issues.filter((issue) => issue.severity === 'error').length;
  const count = errors ? `${errors} error${errors === 1 ? '' : 's'}` : `${issues.length} warning${issues.length === 1 ? '' : 's'}`;
  const dismiss = () => {
    if (!inPlayBar) return clear([]);
    setExpanded(false);
    trigger.current?.focus();
  };
  const inspect = (issue: ValidationIssue) => {
    if (!inPlayBar) return focus(issue);
    // Name warnings carry only a field path. Resolve it against the same
    // document Play validated before returning to the editor.
    const scene = useEditorStore.getState().project.scenes.find(
      (_, index) => issue.fieldPath === `scenes.${index}.name`,
    );
    setRunning(false);
    focus(scene ? { ...issue, sceneId: scene.id } : issue);
  };
  const report = (
    <aside className="issues" aria-label="Validation issues">
      <div className="issues__header">
        <strong>{count}</strong>
        <button className="btn" onClick={dismiss} aria-label="Dismiss validation issues">×</button>
      </div>
      {inPlayBar && <p className="hint">Select a warning to stop Play and inspect it.</p>}
      <ul>
        {issues.map((issue, index) => (
          <li key={`${issue.code}:${issue.fieldPath}:${index}`}>
            <button onClick={() => inspect(issue)}>
              <span aria-hidden="true">{issue.severity === 'error' ? '●' : '▲'}</span>{' '}
              {issue.message} <code>{issue.code}</code>
            </button>
            <button
              className="icon-btn issues__help"
              onClick={() => openHelp(helpTopicForIssue(issue))}
              aria-label={`Help for ${issue.code}`}
              title="What does this mean?"
            >
              ?
            </button>
          </li>
        ))}
      </ul>
    </aside>
  );

  if (!inPlayBar) return report;
  return (
    <div className="play__warnings" onKeyDown={(event) => {
      if (expanded && event.key === 'Escape') {
        event.stopPropagation();
        dismiss();
      }
    }}>
      <button
        ref={trigger}
        type="button"
        className="btn"
        aria-expanded={expanded}
        aria-label={count}
        title={count}
        onClick={() => setExpanded(!expanded)}
      >
        <span aria-hidden="true">▲ {issues.length}</span>
      </button>
      {expanded && report}
    </div>
  );
}
