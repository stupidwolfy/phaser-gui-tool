import { useEffect, useRef, useState } from 'react';
import { BoxHelper, MathUtils, Object3D, Raycaster, Vector2 } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { TransformControls, type TransformControlsMode } from 'three/addons/controls/TransformControls.js';
import { transformLimits, type Node3D, type Vector3D } from './model';
import { createStage, mountGame } from './runtime.js';
import type { Project3D } from './model';
import type { LoadedModels } from './glb.js';
import { loadRapier } from './rapier3D';

type Transform = Pick<Node3D, 'position' | 'rotation' | 'scale'>;
export type GizmoMode = 'orbit' | TransformControlsMode;

interface ViewProps {
  nodes: Node3D[];
  models: LoadedModels;
  selected: string | null;
  mode: GizmoMode;
  onSelect: (id: string | null) => void;
  onTransform: (id: string, transform: Transform) => void;
}

function viewport(host: HTMLElement, callbacks: Pick<ViewProps, 'onSelect' | 'onTransform'>) {
  const stage = createStage(host, true);
  const { canvas, scene, camera, objects, setNodes, render, dispose } = stage;
  const gizmo = new TransformControls(camera, canvas);
  const helper = gizmo.getHelper();
  const orbit = new OrbitControls(camera, canvas);
  orbit.maxPolarAngle = Math.PI * 0.49;
  orbit.minDistance = 1;
  orbit.maxDistance = 180;
  gizmo.setSize(0.8);
  gizmo.setRotationSnap(MathUtils.degToRad(5));
  scene.add(helper);
  const outline = new BoxHelper(new Object3D(), '#ffcf68');
  scene.add(outline);

  function resetView() {
    camera.position.set(12, 12, 14);
    orbit.target.set(0, 0, 0);
    orbit.update();
    render();
  }
  resetView();

  orbit.addEventListener('change', render);
  gizmo.addEventListener('change', () => {
    if (gizmo.object && outline.visible) outline.update();
    render();
  });
  gizmo.addEventListener('dragging-changed', ({ value }) => { orbit.enabled = !value; });

  function bounded(values: number[], [min, max]: readonly [number, number]): Vector3D {
    return values.map((value) => MathUtils.clamp(Math.round(value * 1000) / 1000, min, max)) as Vector3D;
  }

  let cancelled = false;
  let click: { id: number; point: Vector2; usedGizmo: boolean } | null = null;
  gizmo.addEventListener('mouseUp', () => {
    const object = gizmo.object;
    if (cancelled || !object) return;
    // A history entry is committed once per completed drag.
    callbacks.onTransform(object.userData.nodeId, {
      position: bounded(object.position.toArray(), transformLimits.position),
      rotation: bounded([object.rotation.x, object.rotation.y, object.rotation.z].map(MathUtils.radToDeg), transformLimits.rotation),
      scale: bounded(object.scale.toArray(), transformLimits.scale),
    });
  });

  const ray = new Raycaster();
  const events = new AbortController();
  const options = { signal: events.signal };
  canvas.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) {
      click = null;
      return;
    }
    click = { id: event.pointerId, point: new Vector2(event.clientX, event.clientY), usedGizmo: gizmo.dragging };
  }, options);
  canvas.addEventListener('pointermove', (event) => {
    if (click?.id === event.pointerId && click.point.distanceTo(new Vector2(event.clientX, event.clientY)) > 5) click = null;
  }, options);
  canvas.addEventListener('pointerup', (event) => {
    if (!click || click.id !== event.pointerId) return;
    const { point, usedGizmo } = click;
    click = null;
    if (usedGizmo || point.distanceTo(new Vector2(event.clientX, event.clientY)) > 5) return;
    const rect = canvas.getBoundingClientRect();
    ray.setFromCamera(new Vector2(
      (event.clientX - rect.left) / rect.width * 2 - 1,
      -(event.clientY - rect.top) / rect.height * 2 + 1,
    ), camera);
    const roots = new Set(objects.values());
    let hit: Object3D | null = ray.intersectObjects([...roots], true)[0]?.object ?? null;
    while (hit && !roots.has(hit)) hit = hit.parent;
    callbacks.onSelect(hit?.userData.nodeId ?? null);
  }, options);
  canvas.addEventListener('pointercancel', () => {
    click = null;
    if (!gizmo.dragging) return;
    cancelled = true;
    gizmo.reset();
    gizmo.pointerUp(null);
    cancelled = false;
  }, options);

  let previousNodes: Node3D[] | undefined;
  let previousModels: LoadedModels | undefined;
  let previousSelection: string | null;
  let previousMode: GizmoMode;
  function update({ nodes, models, selected, mode }: ViewProps) {
    if (nodes === previousNodes && models === previousModels && selected === previousSelection && mode === previousMode) return;
    previousSelection = selected;
    previousMode = mode;
    gizmo.detach();
    if (nodes !== previousNodes || models !== previousModels) {
      setNodes(nodes, models);
      previousNodes = nodes;
      previousModels = models;
    }
    const object = selected ? objects.get(selected) : undefined;
    outline.visible = object !== undefined && !object.type.endsWith('Camera');
    if (object && outline.visible) outline.setFromObject(object);
    const usable = object && mode !== 'orbit' && (mode !== 'scale' ||
      (object.type !== 'DirectionalLight' && !object.type.endsWith('Camera')));
    gizmo.enabled = Boolean(usable);
    if (usable) {
      gizmo.setMode(mode);
      gizmo.attach(object);
    }
    render();
  }
  return {
    update,
    resetView,
    dispose: () => {
      events.abort();
      orbit.dispose();
      gizmo.dispose();
      outline.dispose();
      dispose();
    },
  };
}

export function EditViewport3D(props: ViewProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<ReturnType<typeof viewport> | null>(null);
  const current = useRef(props);
  const [error, setError] = useState('');
  useEffect(() => { current.current = props; view.current?.update(props); }, [props]);
  useEffect(() => {
    if (!host.current) return;
    try {
      const instance = viewport(host.current, {
        onSelect: (id) => current.current.onSelect(id),
        onTransform: (id, transform) => current.current.onTransform(id, transform),
      });
      view.current = instance;
      instance.update(current.current);
      return () => { view.current = null; instance.dispose(); };
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : 'Could not open the 3D viewport.');
    }
  }, []);
  return (
    <div className="three-view">
      <div className="three-surface" ref={host} />
      {error && <p className="three-view-error" role="alert">{error}</p>}
      <button type="button" className="btn three-fit" disabled={!!error} onClick={() => view.current?.resetView()}>
        Reset view
      </button>
    </div>
  );
}

export function PlayViewport3D({ project, models }: { project: Project3D; models: LoadedModels }) {
  const host = useRef<HTMLDivElement>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(project.gravityY !== undefined);
  useEffect(() => {
    let cancelled = false;
    let dispose: (() => void) | undefined;
    async function start() {
      try {
        const rapier = project.gravityY === undefined ? undefined : await loadRapier();
        if (cancelled || !host.current) return;
        dispose = mountGame(host.current, project, models, rapier);
      } catch (problem) {
        if (!cancelled) setError(problem instanceof Error ? problem.message : 'Could not start the 3D game.');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void start();
    return () => { cancelled = true; dispose?.(); };
  }, [project, models]);
  return (
    <div className="three-view three-play">
      <div className="three-surface" ref={host} />
      {loading && <p className="three-view-error" role="status">Loading physics…</p>}
      {error && <p className="three-view-error" role="alert">{error}</p>}
    </div>
  );
}
