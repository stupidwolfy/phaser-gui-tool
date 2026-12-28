// Both Play and the exported HTML use this session. Each renderer owns its
// input and teardown through a sandboxed document with a single active frame.
export function mountMixed(host, status, documents, route, initial, phaser) {
  let frame;
  let token;
  let index;
  let stage;
  let values;
  const ids = route.labels.map(([id]) => id);
  const touchHud = host.querySelector('.three-game-hud');
  const coarsePointer = matchMedia('(pointer: coarse)');
  const pointers = new Map();

  const scriptJSON = (value) => JSON.stringify(value).replaceAll('<', '\\u003c');
  function showStatus() {
    status.textContent = [stage.name, ...route.labels.map(([id, label]) => `${label} ${values[id]}`)].join(' · ');
  }

  function enter(next) {
    pointers.clear();
    frame?.remove();
    index = next;
    stage = route.visits[index];
    touchHud.hidden = true;
    token = Array.from(crypto.getRandomValues(new Uint32Array(4))).join('-');
    const source = documents[stage.documentIndex];
    const boot = `<script>
      window.mixedRun = { values: Object.fromEntries(${scriptJSON(Object.entries(values))}), send: (kind, value) =>
        parent.postMessage({ token: ${scriptJSON(token)}, kind, value }, '*') };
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
  }

  function sendInput(type, key) {
    frame.contentWindow.postMessage({ token, type, key }, '*');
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

  window.addEventListener('message', (event) => {
    if (event.source !== frame?.contentWindow || event.data?.token !== token) return;
    const { kind, value } = event.data;
    if (stage.dimension !== '3d' && kind === 'variables' && value && ids.every((id) => Number.isFinite(value[id]))) {
      values = Object.fromEntries(ids.map((id) => [id, value[id]]));
      // As in v1, test the committed snapshot after a shared variable change.
      if (index + 1 < route.visits.length && values[stage.watchId] >= stage.goal) enter(index + 1);
      else showStatus();
    } else if (stage.dimension === '3d' && kind === 'pickups' && Number.isInteger(value)) {
      if (value >= stage.pickupGoal) {
        const next = values[stage.changeId] + stage.delta;
        if (!Number.isFinite(next)) {
          status.textContent = 'The shared variable change is outside the numeric range. Restart to try again.';
          return;
        }
        values[stage.changeId] = next;
        enter(index + 1);
      } else touchHud.hidden = false;
    }
  });

  const restart = () => {
    values = Object.fromEntries(initial);
    enter(0);
  };
  restart();
  return restart;
}
