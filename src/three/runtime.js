// Shared by the editor and the offline HTML. Keep imports relative to this
// module out of the runtime so the exported copy can load entirely from blobs.
import * as THREE from 'three';

export const gameFov = 55;
const toRadians = THREE.MathUtils.degToRad;
const heldKeys = {
  ArrowLeft: 'left', a: 'left',
  ArrowRight: 'right', d: 'right',
  ArrowUp: 'up', w: 'up',
  ArrowDown: 'down', s: 'down',
};

export function createStage(host, editable = false) {
  let renderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    throw new Error('The 3D view needs WebGL 2. Enable graphics acceleration or try another browser.');
  }
  const canvas = renderer.domElement;
  canvas.className = 'three-canvas';
  canvas.setAttribute('aria-label', editable ? '3D scene viewport' : '3D game viewport');
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  host.append(canvas);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color('#101a2b');
  scene.add(new THREE.HemisphereLight('#d8edff', '#77728b', 1.65));
  const grid = editable ? new THREE.GridHelper(32, 32, '#466482', '#23344c') : null;
  if (grid) {
    grid.position.y = 0.012;
    scene.add(grid);
  }
  const camera = new THREE.PerspectiveCamera(gameFov, 1, 0.05, 700);
  const objects = new Map();
  const content = new THREE.Group();
  const resources = [];
  scene.add(content);

  function clear() {
    content.clear();
    objects.clear();
    for (const resource of resources.splice(0)) resource.dispose();
  }

  function setNodes(nodes, models) {
    clear();
    let hasShadowLight = false;
    for (const node of nodes) {
      let object;
      if (node.kind === 'camera') {
        object = new THREE.PerspectiveCamera(gameFov, 1.4, 0.3, 5);
        if (editable) {
          const helper = new THREE.CameraHelper(object);
          content.add(helper);
          resources.push(helper);
        } else {
          camera.position.fromArray(node.position);
          camera.rotation.set(...node.rotation.map(toRadians));
        }
      } else if (node.kind === 'light') {
        object = new THREE.DirectionalLight(node.color, node.intensity);
        object.castShadow = !hasShadowLight;
        hasShadowLight = true;
        object.shadow.camera.left = -18;
        object.shadow.camera.right = 18;
        object.shadow.camera.top = 18;
        object.shadow.camera.bottom = -18;
        object.shadow.camera.far = 70;
        object.shadow.mapSize.set(1024, 1024);
        object.shadow.bias = -0.00035;
        object.shadow.normalBias = 0.025;
        resources.push(object.shadow);
        const direction = new THREE.Vector3(0, -1, -1)
          .applyEuler(new THREE.Euler(...node.rotation.map(toRadians)));
        object.target.position.fromArray(node.position).add(direction);
        content.add(object.target);
        if (editable) {
          const marker = new THREE.Mesh(
            new THREE.SphereGeometry(0.2, 12, 8),
            new THREE.MeshBasicMaterial({ color: node.color }),
          );
          object.add(marker);
          resources.push(marker.geometry, marker.material);
        }
      } else if (node.kind === 'model') {
        const model = models?.get(node.assetId);
        if (!model) continue;
        object = new THREE.Group();
        const instance = model.scene.clone();
        instance.traverse((child) => {
          if (child.isMesh) {
            child.castShadow = true;
            child.receiveShadow = true;
          }
        });
        object.add(instance);
      } else {
        const geometry = node.kind === 'sphere'
          ? new THREE.SphereGeometry(0.5, 24, 16)
          : new THREE.BoxGeometry(1, 1, 1);
        const material = new THREE.MeshStandardMaterial({
          color: node.color,
          roughness: node.role === 'collectible' ? 0.35 : 0.78,
          emissive: node.role === 'collectible' ? node.color : '#000000',
          emissiveIntensity: 0.19,
        });
        object = new THREE.Mesh(geometry, material);
        object.castShadow = node.kind !== 'ground';
        object.receiveShadow = true;
        resources.push(geometry, material);
      }
      object.position.fromArray(node.position);
      object.rotation.set(...node.rotation.map(toRadians));
      object.scale.fromArray(node.scale);
      object.userData.nodeId = node.id;
      content.add(object);
      objects.set(node.id, object);
    }
    scene.updateMatrixWorld(true);
  }

  function render() {
    renderer.render(scene, camera);
  }

  function resize() {
    const { clientWidth: width, clientHeight: height } = host;
    if (!width || !height) return;
    renderer.setSize(width, height, false);
    camera.aspect = width / height;
    // Keep the arena's horizontal framing on a narrow portrait display.
    camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(
      Math.tan(toRadians(gameFov) / 2) / Math.min(camera.aspect, 1),
    ));
    camera.updateProjectionMatrix();
    render();
  }

  const observer = new ResizeObserver(resize);
  observer.observe(host);
  const dispose = () => {
    observer.disconnect();
    clear();
    grid?.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
    canvas.remove();
  };
  return { canvas, scene, camera, objects, setNodes, render, dispose };
}

// Continuous movement along each horizontal axis, clamped at the first wall
// face crossed. Boxes enclose the transformed meshes in world space.
function allowedStep(box, walls, axis, distance) {
  if (!distance) return 0;
  const side = axis === 'x' ? 'z' : 'x';
  let step = distance;
  for (const wall of walls) {
    if (box.min[side] >= wall.max[side] || box.max[side] <= wall.min[side] ||
        box.min.y >= wall.max.y || box.max.y <= wall.min.y) continue;
    if (step > 0 && box.max[axis] <= wall.min[axis] + 1e-8) {
      step = Math.min(step, Math.max(0, wall.min[axis] - box.max[axis]));
    } else if (step < 0 && box.min[axis] >= wall.max[axis] - 1e-8) {
      step = Math.max(step, Math.min(0, wall.max[axis] - box.min[axis]));
    }
  }
  return step;
}

function physicsWorld(rapier, project, objects) {
  const world = new rapier.World({ x: 0, y: project.gravityY, z: 0 });
  const timestep = 1 / 60;
  world.timestep = timestep;
  const moving = [];
  let player;
  let elapsed = 0;
  try {
    for (const node of project.nodes) {
      if (!['ground', 'cube', 'sphere'].includes(node.kind) || node.role === 'collectible') continue;
      const controlled = node.role === 'player';
      const bodyType = controlled ? 'dynamic' : node.body?.type ?? (node.role === 'wall' ? 'fixed' : undefined);
      if (!bodyType) continue;
      const object = objects.get(node.id);
      // Read the authored pose even when restarting a previously simulated object.
      object.position.fromArray(node.position);
      object.rotation.set(...node.rotation.map(toRadians));
      const [x, y, z] = node.position;
      const description = bodyType === 'dynamic'
        ? rapier.RigidBodyDesc.dynamic().setCcdEnabled(true)
        : rapier.RigidBodyDesc.fixed();
      if (controlled) description.lockRotations();
      const body = world.createRigidBody(description.setTranslation(x, y, z).setRotation(object.quaternion));
      const half = node.scale.map((value) => value / 2);
      const shape = node.kind === 'sphere'
        ? rapier.ColliderDesc.ball(Math.max(...half))
        : rapier.ColliderDesc.cuboid(...half);
      world.createCollider(shape.setDensity(node.body?.density ?? 1)
        .setFriction(node.body?.friction ?? 0.6).setRestitution(node.body?.restitution ?? 0), body);
      if (bodyType === 'dynamic') moving.push({ object, body });
      if (controlled) player = body;
    }
  } catch (error) {
    world.free();
    throw error;
  }
  return {
    step(dt, movement) {
      elapsed += dt;
      while (elapsed >= timestep) {
        const velocity = player.linvel();
        if (movement.lengthSq() || Math.abs(velocity.x) + Math.abs(velocity.z) > 0.001) {
          player.setLinvel({ x: movement.x * 4.5, y: velocity.y, z: movement.z * 4.5 }, true);
        }
        world.step();
        elapsed -= timestep;
      }
      for (const { object, body } of moving) {
        const { x, y, z } = body.translation();
        const rotation = body.rotation();
        object.position.set(x, y, z);
        object.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w);
      }
    },
    dispose: () => world.free(),
  };
}

export function mountGame(host, project, models, rapier, onScore) {
  const stage = createStage(host);
  stage.setNodes(project.nodes, models);
  const player = stage.objects.get(project.nodes.find((node) => node.role === 'player').id);
  const spawn = player.position.clone();
  const bounds = (object) => new THREE.Box3().setFromObject(object);
  const playerBox = bounds(player);
  const spawnBox = playerBox.clone();
  const walls = project.nodes.filter((node) => node.role === 'wall')
    .map((node) => bounds(stage.objects.get(node.id)));
  const pickups = project.nodes.filter((node) => node.role === 'collectible').map((node) => {
    const object = stage.objects.get(node.id);
    return { object, box: bounds(object) };
  });

  const hud = document.createElement('div');
  hud.className = 'three-game-hud';
  hud.innerHTML = `<div class="three-game-score">
    <strong role="status" aria-live="polite"></strong>
    <button type="button">Restart</button>
  </div>
  <div class="three-game-input">
    <span>WASD or arrow keys</span>
    <div class="three-game-pad" role="group" aria-label="Touch movement">
      <button type="button" data-direction="up" aria-label="Move up">↑</button>
      <button type="button" data-direction="left" aria-label="Move left">←</button>
      <button type="button" data-direction="down" aria-label="Move down">↓</button>
      <button type="button" data-direction="right" aria-label="Move right">→</button>
    </div>
  </div>`;
  host.append(hud);
  const score = hud.querySelector('strong');
  const pressed = new Set();
  const touches = new Map();
  const abort = new AbortController();
  const options = { signal: abort.signal };
  let collected = 0;
  let time = null;
  let frame;
  let physics;

  function updateScore() {
    const complete = pickups.length > 0 && collected === pickups.length;
    score.textContent = `Score ${collected} / ${pickups.length}${complete ? ' · All collected!' : ''}`;
    onScore?.(collected);
  }

  function releaseInputs() {
    pressed.clear();
    touches.clear();
  }

  function restart() {
    releaseInputs();
    if (rapier) {
      physics?.dispose();
      physics = physicsWorld(rapier, project, stage.objects);
      time = null;
    }
    player.position.copy(spawn);
    playerBox.copy(spawnBox);
    for (const { object } of pickups) object.visible = true;
    collected = 0;
    updateScore();
    stage.render();
  }

  hud.querySelector('.three-game-score button').addEventListener('click', restart, options);
  window.addEventListener('blur', releaseInputs, options);
  document.addEventListener('visibilitychange', releaseInputs, options);
  for (const eventName of ['keydown', 'keyup']) {
    window.addEventListener(eventName, (event) => {
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      const key = event.key.length === 1 ? event.key.toLowerCase() : event.key;
      if (!Object.hasOwn(heldKeys, key)) return;
      event.preventDefault();
      if (eventName === 'keydown') pressed.add(key);
      else pressed.delete(key);
    }, options);
  }
  for (const button of hud.querySelectorAll('[data-direction]')) {
    button.addEventListener('pointerdown', (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      touches.set(event.pointerId, button.dataset.direction);
    }, options);
    for (const eventName of ['lostpointercapture', 'pointerup', 'pointercancel']) {
      button.addEventListener(eventName, (event) => touches.delete(event.pointerId), options);
    }
  }

  const movement = new THREE.Vector3();
  function tick(now) {
    const dt = time === null ? 0 : Math.min((now - time) / 1000, 0.05);
    time = now;
    const directions = new Set([...touches.values(), ...Array.from(pressed, (key) => heldKeys[key])]);
    movement.set(Number(directions.has('right')) - Number(directions.has('left')), 0,
      Number(directions.has('down')) - Number(directions.has('up')));
    if (physics || movement.lengthSq()) {
      movement.normalize();
      if (physics) {
        physics.step(dt, movement);
        playerBox.setFromObject(player);
      } else {
        movement.multiplyScalar(dt * 4.5);
        for (const axis of ['x', 'z']) {
          const step = allowedStep(playerBox, walls, axis, movement[axis]);
          player.position[axis] += step;
          playerBox.min[axis] += step;
          playerBox.max[axis] += step;
        }
      }
      for (const { object, box } of pickups) {
        if (object.visible && playerBox.intersectsBox(box)) {
          object.visible = false;
          collected += 1;
          updateScore();
        }
      }
      stage.render();
    }
    frame = requestAnimationFrame(tick);
  }
  try {
    restart();
  } catch (error) {
    abort.abort();
    physics?.dispose();
    hud.remove();
    stage.dispose();
    throw error;
  }
  frame = requestAnimationFrame(tick);
  return () => {
    cancelAnimationFrame(frame);
    abort.abort();
    physics?.dispose();
    hud.remove();
    stage.dispose();
  };
}
