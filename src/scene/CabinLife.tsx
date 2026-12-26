import { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { create } from 'zustand';
import * as THREE from 'three';
import { useConfig } from '../config';
import { registry } from './registry';

const useInside = create<boolean>(() => false);
type Part = [number, number, number, number, number, number, string, number?];
const navy = '#203558',
  gold = '#ffc568',
  dark = '#262337';
const skin = ['#bb7750', '#edb58b', '#874c35', '#e4a47a', '#693c30'];
const shirts = ['#287b81', '#ae5042', '#405986', '#e9b04e', '#67465f', '#b6cad4', '#55674b'];

function person(seed: number, crew = false) {
  const face = skin[seed % skin.length],
    shirt = crew ? navy : shirts[seed % shirts.length];
  const hair = ['#372825', '#241d21', '#78452b', '#d5a363', '#565256', '#271d18'][seed % 6];
  const y = crew ? 1.58 : 1.09;
  const parts: Part[] = [
    [0, y - 0.36, 0, 0.191, 0.31, 0.115, shirt],
    [0, y - 0.145, 0, 0.065, 0.094, 0.065, face],
    [0, y, 0, 0.108, 0.144, 0.114, face],
    [0, y + 0.076, -0.021, 0.117, 0.093, 0.117, hair],
    [0, y - 0.006, -0.068, 0.111, 0.132, 0.074, hair],
    [0, y - 0.026, 0.108, 0.018, 0.024, 0.018, face],
    [0, y - 0.065, 0.101, 0.029, 0.006, 0.006, '#86443c'],
    [0, y - 0.59, 0, 0.176, 0.096, 0.124, dark],
  ];
  if (crew)
    parts.push(
      [0, y - 0.18, 0, 0.103, 0.036, 0.107, '#db354a'],
      [0.049, y - 0.244, 0.107, 0.03, 0.084, 0.017, '#db354a'],
      [-0.1, y - 0.29, 0.102, 0.043, 0.014, 0.009, gold],
    );
  if (seed % 3 === 1) parts.push([0, y + 0.08, -0.136, 0.077, 0.077, 0.077, hair]);
  for (const s of [-1, 1]) {
    parts.push(
      [s * 0.042, y + 0.008, 0.106, 0.009, 0.012, 0.008, dark],
      [s * 0.105, y - 0.015, 0, 0.019, 0.033, 0.023, face],
      [s * 0.182, y - 0.35, 0, 0.056, 0.166, 0.062, shirt],
      [s * 0.175, y - 0.49, 0.114, 0.047, 0.048, 0.15, shirt],
      [s * 0.171, y - 0.49, 0.25, 0.044, 0.032, 0.058, face],
      [s * 0.09, crew ? 0.55 : 0.46, crew ? 0 : 0.15, 0.084, crew ? 0.5 : 0.078, crew ? 0.089 : 0.22, dark],
      [s * 0.09, 0.061, crew ? 0.045 : 0.37, 0.079, 0.059, 0.133, '#242734'],
    );
    if (!crew) parts.push([s * 0.09, 0.26, 0.32, 0.07, 0.214, 0.074, dark]);
  }
  return parts;
}

// One draw call for the cabin's occupants. Row coordinates follow the model's armrests and seat backs.
function Figures({ parts }: { parts: Part[] }) {
  const ref = useRef<THREE.InstancedMesh>(null!);
  useEffect(() => {
    const mesh = ref.current,
      obj = new THREE.Object3D();
    parts.forEach(([x, y, z, w, h, d, color, angle = 0], i) => {
      obj.position.set(x, y, z);
      obj.scale.set(w, h, d);
      obj.rotation.y = angle;
      obj.updateMatrix();
      mesh.setMatrixAt(i, obj.matrix);
      mesh.setColorAt(i, new THREE.Color(color));
    });
    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    mesh.computeBoundingSphere();
  }, [parts]);
  return (
    <instancedMesh ref={ref} args={[undefined, undefined, parts.length]}>
      <sphereGeometry args={[1, 12, 9]} />
      <meshStandardMaterial roughness={0.78} />
    </instancedMesh>
  );
}

export function Occupants({ wide }: { wide: boolean }) {
  const group = useRef<THREE.Group>(null!);
  const parts = useMemo(() => {
    const rows = wide
      ? [
          13.56, 12.74, 11.93, 11.12, 10.3, 9.48, 8.65, 7.83, 7.04, 6.21, 5.41, 4.59, 1.57, 0.75, -0.07, -0.87, -1.69,
          -2.51, -3.34, -4.16, -4.95, -5.78, -6.59, -7.4,
        ]
      : [
          7.19, 6.39, 5.6, 4.81, 4.01, 3.23, 2.45, 1.66, 0.93, -0.01, -1.19, -1.89, -2.59, -3.28, -3.97, -4.67, -5.37,
          -6.05, -6.75, -7.43, -8.13, -8.83, -9.52, -10.19, -10.88, -11.59, -12.3,
        ];
    const out: Part[] = [];
    function place(x: number, z: number, seed: number, crew = false, angle = 0) {
      for (const [a, b, c, w, h, d, color] of person(seed, crew)) {
        out.push([
          x + a * Math.cos(angle) + c * Math.sin(angle),
          b + (wide ? 1.03 : -0.045),
          z + c * Math.cos(angle) - a * Math.sin(angle),
          w,
          h,
          d,
          color,
          angle,
        ]);
      }
    }
    rows.forEach((z, i) => {
      for (const side of [-1, 1]) {
        (wide ? [0.27, 0.8, 1.83, 2.36, 2.89] : [0.52, 1, 1.48]).forEach((x, j) => {
          const seed = i * 37 + j * 17 + side * 5 + 19;
          if (seed % 8 < 5) place(side * x, z + (wide ? 0.26 : 0.14), seed);
        });
      }
    });
    place(wide ? 1.31 : 0, wide ? 16 : 8.65, 1, true);
    place(wide ? -1.33 : 0, wide ? 2.8 : -0.78, 2, true, Math.PI);
    return out;
  }, [wide]);
  useFrame(() => {
    group.current.visible = !!registry.cabinRoot?.visible;
    if (registry.inCabin !== useInside.getState()) useInside.setState(registry.inCabin);
  });
  useEffect(
    () => () => {
      useInside.setState(false);
    },
    [],
  );
  return (
    <group ref={group}>
      <Figures parts={parts} />
    </group>
  );
}

function Box({ at, size, color }: { at: THREE.Vector3Tuple; size: THREE.Vector3Tuple; color: string }) {
  return (
    <mesh position={at}>
      <boxGeometry args={size} />
      <meshStandardMaterial color={color} />
    </mesh>
  );
}

type Door = 'closed' | 'open' | 'inside' | 'flushing';
function Lavatory({ state, act }: { state: Door; act: () => void }) {
  const door = useRef<THREE.Group>(null!),
    water = useRef<THREE.Group>(null!);
  const inside = state === 'inside' || state === 'flushing';
  useFrame(({ camera }, dt) => {
    door.current.position.x = THREE.MathUtils.damp(door.current.position.x, state === 'closed' ? 0 : -1.16, 7, dt);
    camera.position.z = THREE.MathUtils.damp(camera.position.z, inside ? 1.04 : 3.35, 6, dt);
    camera.position.y = inside ? 1.43 : 1.08;
    camera.lookAt(0, inside ? 0.52 : 1, 0);
    water.current.rotation.y += state === 'flushing' ? dt * 12 : 0;
    water.current.scale.setScalar(state === 'flushing' ? 0.68 + 0.25 * Math.cos(performance.now() * 0.009) : 1);
  });
  return (
    <>
      <Box at={[0, 1, -0.49]} size={[1.5, 2.2, 0.08]} color="#dae3ea" />
      <Box at={[0, 0, 0.31]} size={[1.5, 0.05, 1.55]} color="#576578" />
      {[-1, 1].map((s) => (
        <Box key={s} at={[s * 0.68, 1, 0.29]} size={[0.08, 2.2, 1.5]} color="#b7c8d5" />
      ))}
      <Box at={[0, 0.28, -0.06]} size={[0.41, 0.52, 0.52]} color="white" />
      <mesh position={[0, 0.53, 0]} rotation-x={Math.PI / 2} scale={[1, 1.25, 1]}>
        <torusGeometry args={[0.216, 0.045, 12, 48]} />
        <meshStandardMaterial color="white" />
      </mesh>
      <group ref={water} position={[0, 0.51, 0]}>
        <mesh scale={[0.2, 0.018, 0.24]}>
          <sphereGeometry />
          <meshStandardMaterial color="#399ac5" />
        </mesh>
        <mesh rotation-x={Math.PI / 2} position-y={0.018}>
          <torusGeometry args={[0.128, 0.009, 8, 32, 4.6]} />
          <meshBasicMaterial color="#acf4ff" />
        </mesh>
      </group>
      <group onClick={inside ? act : undefined}>
        <Box at={[0, 0.94, -0.43]} size={[0.22, 0.14, 0.045]} color={navy} />
        <mesh position={[0, 0.94, -0.395]} scale={[0.05, 0.05, 0.018]}>
          <sphereGeometry />
          <meshStandardMaterial color="#50e5c3" />
        </mesh>
      </group>
      <group ref={door} onClick={state === 'closed' ? act : undefined}>
        <Box at={[0, 1, 1.09]} size={[1.32, 2.1, 0.06]} color="#d0dae4" />
        <Box at={[0, 1.47, 1.13]} size={[0.43, 0.16, 0.02]} color={navy} />
        <Box at={[0, 1.47, 1.15]} size={[0.24, 0.04, 0.02]} color="#3fdab2" />
        <Box at={[0.45, 1, 1.15]} size={[0.055, 0.32, 0.07]} color="#53677d" />
      </group>
    </>
  );
}

type Meal = 'offer' | 'served' | 'eaten';
function Service({ meal, act }: { meal: Meal; act: () => void }) {
  const attendant = useMemo(() => person(1, true), []);
  const tray = useRef<THREE.Group>(null!);
  useFrame(({ camera }, dt) => {
    camera.position.set(0, 1.55, 1.62);
    camera.lookAt(0, meal === 'offer' ? 1.33 : 1.02, 0.27);
    tray.current.position.z = THREE.MathUtils.damp(tray.current.position.z, meal === 'offer' ? 0.35 : 0.92, 5, dt);
  });
  return (
    <>
      <Figures parts={attendant} />
      <group ref={tray} position={[0, 1.13, 0.35]} onClick={act}>
        <Box at={[0, 0, 0]} size={[0.52, 0.025, 0.34]} color={navy} />
        <Box at={[-0.06, 0.02, 0]} size={[0.31, 0.015, 0.26]} color="white" />
        {meal !== 'eaten' && (
          <>
            {[-1, 1].map((s) => (
              <mesh key={s} position={[-0.06, 0.069 + s * 0.031, 0]} scale={[0.138, 0.031, 0.106]}>
                <sphereGeometry />
                <meshStandardMaterial color="#efac53" />
              </mesh>
            ))}
            <Box at={[-0.06, 0.068, 0]} size={[0.26, 0.024, 0.2]} color="#689445" />
            <Box at={[-0.06, 0.082, 0]} size={[0.25, 0.012, 0.19]} color="#ffca43" />
            <mesh position={[0.17, 0.085, -0.035]}>
              <cylinderGeometry args={[0.054, 0.04, 0.15, 24]} />
              <meshStandardMaterial color="white" />
            </mesh>
            <mesh position={[0.17, 0.161, -0.035]}>
              <cylinderGeometry args={[0.048, 0.048, 0.003, 24]} />
              <meshStandardMaterial color="#ef902c" />
            </mesh>
          </>
        )}
      </group>
    </>
  );
}

export function CabinMenu() {
  const inside = useInside();
  const menu = useConfig((s) => s.menuOpen);
  return inside && !menu ? <Interactions /> : null;
}

function Interactions() {
  const [view, setView] = useState<'lav' | 'food' | null>(null);
  const [door, setDoor] = useState<Door>('closed');
  const [meal, setMeal] = useState<Meal>('offer');
  useEffect(() => {
    if (door !== 'flushing') return;
    const timer = window.setTimeout(() => setDoor('inside'), 2000);
    return () => clearTimeout(timer);
  }, [door]);
  function bathroom() {
    if (door === 'closed') setDoor('open');
    if (door === 'open') setDoor('inside');
    if (door === 'inside') setDoor('flushing');
  }
  function serve() {
    setMeal(meal === 'offer' ? 'served' : meal === 'served' ? 'eaten' : 'offer');
  }
  if (!view)
    return (
      <div className="cabin-actions">
        <button onClick={() => setView('lav')}>Lavatory</button>
        <button onClick={() => setView('food')}>Call attendant</button>
      </div>
    );
  const lav = view === 'lav';
  return (
    <div className="cabin-detail" role="dialog" aria-label={lav ? 'Lavatory' : 'Meal service'}>
      <strong>
        {lav
          ? 'Lavatory'
          : meal === 'offer'
            ? 'Would you like a sandwich and juice?'
            : meal === 'served'
              ? 'Enjoy your meal!'
              : 'All finished'}
      </strong>
      <div style={{ position: 'relative', minHeight: 0 }}>
        <Canvas camera={{ position: [0, 1.08, 3.35], fov: 54, near: 0.01 }} dpr={[1, 1.5]}>
          <color attach="background" args={['#869eb3']} />
          <hemisphereLight intensity={2.2} />
          <directionalLight position={[3, 4, 4]} intensity={2} />
          {lav ? <Lavatory state={door} act={bathroom} /> : <Service meal={meal} act={serve} />}
        </Canvas>
      </div>
      <div className="cabin-buttons">
        <button disabled={lav && door === 'flushing'} onClick={lav ? bathroom : serve}>
          {lav
            ? { closed: 'Open door', open: 'Enter', inside: 'Flush', flushing: 'Flushing…' }[door]
            : { offer: 'Take tray', served: 'Eat & drink', eaten: 'Another meal' }[meal]}
        </button>
        {lav && door === 'open' && <button onClick={() => setDoor('closed')}>Close door</button>}
        <button
          onClick={() => {
            setDoor('closed');
            setView(null);
          }}
        >
          {lav && door !== 'closed' ? 'Exit & close door' : 'Back to cabin'}
        </button>
      </div>
    </div>
  );
}
