/**
 * Quick zoom on touch screens: one gesture (a two-finger tap, or the 🔍 button and then a tap) zooms
 * far in on a spot, so the small legends can be read and the right button tapped; the same gesture
 * goes straight back to the view from before. Pinching works too, but takes many strokes.
 */
import * as THREE from 'three';
import type CameraControlsImpl from 'camera-controls';
import { useTrainer, type CameraMode } from '../store';
import { useTouch } from '../mobile';

/** How far in a quick zoom goes (camera zoom factor). */
export const QUICK_ZOOM = 4;

let zoomInAtMs = 0;
/** A quick zoom-in has just started (the camera is still at 1× for a moment). */
export const zoomingIn = () => performance.now() - zoomInAtMs < 1500;

let before: { pos: THREE.Vector3; target: THREE.Vector3; mode: CameraMode; zoom: number } | null = null;

/** Zooms in on a point of the canvas (CSS px from its top left), turning the head toward it. */
export function zoomInAt(c: CameraControlsImpl, camera: THREE.PerspectiveCamera, x: number, y: number, w: number, h: number) {
  const pos = c.getPosition(new THREE.Vector3(), false);
  const target = c.getTarget(new THREE.Vector3(), false);
  before = { pos: pos.clone(), target, mode: useTrainer.getState().cameraMode, zoom: camera.zoom };
  const ray = new THREE.Raycaster();
  camera.updateMatrixWorld();
  ray.setFromCamera(new THREE.Vector2((x / w) * 2 - 1, -(y / h) * 2 + 1), camera);
  // First person from where the camera is, looking at the spot (from a close-up too).
  useTrainer.getState().setCameraMode('look');
  const look = pos.clone().add(ray.ray.direction.multiplyScalar(0.001));
  void c.setLookAt(pos.x, pos.y, pos.z, look.x, look.y, look.z, true);
  c.normalizeRotations();
  void c.zoomTo(QUICK_ZOOM, true);
  zoomInAtMs = performance.now();
  useTouch.setState({ zoomed: true, zoomPick: false });
}

/** Back to the view from before the quick zoom (or just zoom out if the camera has moved on since). */
export function zoomOut(c: CameraControlsImpl) {
  const b = before;
  before = null;
  useTouch.setState({ zoomed: false, zoomPick: false });
  void c.zoomTo(b?.zoom ?? 1, true);
  if (!b) return;
  const pos = c.getPosition(new THREE.Vector3(), false);
  // A new step framed something else meanwhile: stay there.
  if (pos.distanceTo(b.pos) > 0.02) return;
  useTrainer.getState().setCameraMode(b.mode);
  void c.setLookAt(b.pos.x, b.pos.y, b.pos.z, b.target.x, b.target.y, b.target.z, true);
  c.normalizeRotations();
}

/** The camera was zoomed back to 1× by something else (a step's framing, Seat): forget the old view. */
export function zoomReset() {
  before = null;
  if (useTouch.getState().zoomed) useTouch.setState({ zoomed: false });
}

let bound: CameraControlsImpl | null = null;
/** The touch rig hands over the camera controls, for the HUD's zoom button. */
export const bindQuickZoom = (c: CameraControlsImpl | null) => void (bound = c);

/** The HUD's 🔍 button: zoomed in → back out; else the next tap picks the spot (tap again to cancel). */
export function quickZoomButton() {
  const t = useTouch.getState();
  if (t.zoomed) {
    if (bound) zoomOut(bound);
    else useTouch.setState({ zoomed: false });
    return;
  }
  useTouch.setState({ zoomPick: !t.zoomPick });
  if (!t.zoomPick) useTrainer.setState({ feedback: { kind: 'info', text: 'Tap the spot to zoom in on. (Faster: tap it with two fingers.)', at: Date.now() } });
}
