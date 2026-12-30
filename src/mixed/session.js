// Resolve the first match against one committed snapshot.
export function nextVisit(visits, index, values, report) {
  const flow = visits[index].flow;
  const resolve = (destination, reason, evaluated) => {
    report?.({ destination, reason, evaluated });
    return destination;
  };
  if (!flow) return index + 1 < visits.length ? resolve(index + 1, 'next') : resolve(null, 'last-stage');
  if (flow.kind === 'end') return resolve(null, 'explicit-end');
  const evaluated = report ? [] : undefined;
  const match = flow.branches.find(({ variableId, op, value }) => {
    const current = values[variableId];
    const matches = Number.isFinite(current) &&
      (op === 'gte' ? current >= value : op === 'lt' ? current < value : op === 'eq' && current === value);
    evaluated?.push(matches);
    return matches;
  });
  const id = match ? match.target : flow.fallback;
  const target = visits.findIndex(visit => visit.id === id);
  if (target <= index) throw new Error('Choose a later destination for this stage.');
  return resolve(target, match ? 'first-match' : 'fallback', evaluated);
}

// Both Play and the exported HTML use this session. Each renderer owns its
// input and teardown through a sandboxed document with a single active frame.
export function mountMixed(host, status, documents, route, initial, phaser, debug) {
  let frame;
  let token;
  let index;
  let stage;
  let values;
  let attempt;
  let collected;
  let failed;
  const ids = route.labels.map(([id]) => id);
  const touchHud = host.querySelector('.three-game-hud');
  const coarsePointer = matchMedia('(pointer: coarse)');
  const pointers = new Map();

  const scriptJSON = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');
  function showStatus() {
    status.textContent = [stage.name, ...route.labels.map(([id, label]) => `${label} ${values[id]}`)].join(' · ');
  }

  const ending = document.createElement('h2');
  function isPlayableEnding() {
    return stage.dimension === '2d' &&
      (stage.flow?.kind === 'end' || (!stage.flow && index === route.visits.length - 1));
  }

  function reportDecision(trigger) {
    return decision => debug({ kind: 'decision', source: index, trigger, values: { ...values }, ...decision });
  }

  function advance() {
    const report = debug && !isPlayableEnding() ? reportDecision(stage.dimension === '3d' ? 'pickups' : 'threshold') : undefined;
    const next = nextVisit(route.visits, index, values, report);
    if (next !== null) return enter(next);
    showStatus();
    // Final 2D scenes stay playable. Retire a completed 3D renderer so a
    // world restart cannot award the final delta twice.
    if (stage.dimension === '3d') {
      const previous = frame;
      frame = null;
      token = null;
      pointers.clear();
      touchHud.hidden = true;
      previous.remove();
      ending.textContent = stage.name + ' complete';
      host.append(ending);
    }
  }

  function enter(next) {
    ending.remove();
    pointers.clear();
    frame?.remove();
    index = next;
    stage = route.visits[index];
    attempt = 0;
    collected = 0;
    failed = false;
    touchHud.hidden = true;
    token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    const source = documents[stage.documentIndex];
    const boot = `<script>
      // mountGame reports zero exactly once on startup and each local Restart.
      // Tag it here so replayed zero messages cannot reset the parent's counter.
      window.mixedRun = (() => {
        let run = 0;
        return { values: Object.fromEntries(${scriptJSON(Object.entries(values))}), send(kind, value) {
          if (kind === 'pickups' && value === 0) run++;
          parent.postMessage({ token: ${scriptJSON(token)}, kind, value, run }, '*');
        } };
      })();
      // A held key from the previous realm must get a fresh press here.
      window.addEventListener('keydown', (event) => {
        if (event.repeat) { event.preventDefault(); event.stopImmediatePropagation(); }
      }, true);
      window.addEventListener('message', (event) => {
        if (event.source !== parent || event.data?.token !== ${scriptJSON(token)}) return;
        const { type, key } = event.data;
        if (type === 'blur') window.dispatchEvent(new Event('blur'));
        if (type === 'keydown' || type === 'keyup') window.dispatchEvent(new KeyboardEvent(type, { key }));
      });
    </script>`;
    const child = document.createElement('iframe');
    child.title = stage.name;
    child.setAttribute('sandbox', 'allow-scripts');
    child.addEventListener('load', () => {
      // Initial about:blank focus can be lost when the sandboxed game loads.
      if (frame === child && !coarsePointer.matches) child.focus();
    }, { once: true });
    const html = stage.dimension === '2d' ? source.replace('src="__MIXED_PHASER__"', `src="${phaser}"`) : source;
    child.srcdoc = html.replace('<head>', () => '<head>' + boot);
    frame = child;
    host.append(child);
    if (!coarsePointer.matches) child.focus();
    showStatus();
    if (debug) {
      debug({ kind: 'visit', index });
      // A terminal 2D scene has no exit goal and stays playable on arrival.
      if (isPlayableEnding()) nextVisit(route.visits, index, values, reportDecision('arrival'));
    }
  }

  function sendInput(type, key) {
    frame?.contentWindow?.postMessage({ token, type, key }, '*');
  }

  // A native touch remains targeted at its starting button until release.
  // Keep those buttons in the session document across scene changes.
  for (const button of touchHud.querySelectorAll('button')) {
    button.addEventListener('touchstart', (event) => {
      event.preventDefault();
      const key = button.dataset.key;
      const alreadyHeld = [...pointers.values()].includes(key);
      for (const touch of event.changedTouches) pointers.set(touch.identifier, key);
      if (!alreadyHeld) sendInput('keydown', key);
    }, { passive: false });
    for (const type of ['touchend', 'touchcancel']) {
      button.addEventListener(type, (event) => {
        const key = button.dataset.key;
        const wasHeld = [...pointers.values()].includes(key);
        for (const touch of event.changedTouches) pointers.delete(touch.identifier);
        if (wasHeld && ![...pointers.values()].includes(key)) sendInput('keyup', key);
      });
    }
  }

  // A local file can keep keyboard focus in this document even when its
  // sandboxed child is the active element. Relay only keys that land here.
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(type, (event) => {
      if (stage.dimension !== '3d' || event.altKey || event.ctrlKey || event.metaKey ||
          !/^(Arrow(Up|Down|Left|Right)|[wasd])$/i.test(event.key)) return;
      event.preventDefault();
      if (!event.repeat) sendInput(type, event.key);
    });
  }
  window.addEventListener('blur', () => {
    pointers.clear();
    if (stage.dimension === '3d') sendInput('blur');
  });

  function change(id, action, amount) {
    const next = action === 'set' ? amount : values[id] + amount;
    if (!Number.isFinite(next)) {
      failed = true;
      status.textContent = 'The shared variable change is outside the numeric range. Restart game to try again.';
      return false;
    }
    values[id] = next;
    return true;
  }

  window.addEventListener('message', (event) => {
    if (!frame || event.source !== frame.contentWindow || event.data?.token !== token) return;
    const { kind, value } = event.data;
    if (stage.dimension !== '3d' && kind === 'variables' && value && ids.every((id) => Number.isFinite(value[id]))) {
      values = Object.fromEntries(ids.map((id) => [id, value[id]]));
      // As in v1, test the committed snapshot after a shared variable change.
      if (values[stage.watchId] >= stage.goal) advance();
      else showStatus();
    } else if (stage.dimension === '3d' && kind === 'pickups' && !failed) {
      const { run } = event.data;
      if (!Number.isSafeInteger(run) || run < 1 || run < attempt ||
          !Number.isSafeInteger(value) || value < 0 || value > stage.pickupCount) return;
      if (run > attempt) {
        attempt = run;
        collected = 0;
        touchHud.hidden = false;
      }
      if (value <= collected) return;

      // Reports are cumulative. Evaluate each unseen pickup against the result
      // of the preceding one, stopping at the visit goal even on a jump.
      const rule = stage.pickupRule;
      while (collected < value && collected < stage.pickupGoal) {
        collected++;
        if (rule && (!rule.check || values[rule.check.variableId] >= rule.check.minimum)) {
          if (!change(rule.variableId, rule.action, rule.amount)) return;
        }
      }
      if (collected === stage.pickupGoal) {
        if (change(stage.changeId, 'add', stage.delta)) advance();
      } else showStatus();
    }
  });

  const restart = () => {
    values = Object.fromEntries(initial);
    debug?.({ kind: 'reset' });
    enter(0);
  };
  restart();
  return restart;
}
