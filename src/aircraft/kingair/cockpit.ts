/** The King Air cockpit model: G3X screens and their touch fields, lamps, levers and switch clips. */
import { cabinClips } from '../../systems/cabin';
import * as THREE from 'three';
import { screenMaterial, type ScreenId } from '../../displays/displays';
import { between, knob, remapUvs, uvFrame, type CockpitConfig } from '../../scene/cockpitConfig';
import type { SimState } from '../../sim/sim';
import { KA_SCREENS } from './displays';
import { TOUCH_ZONES, VH, VW } from './layout';

/** Canvas size of each screen (the G3X screens are 1280 × 800 panels). */
const KA_SIZE: Partial<Record<ScreenId, [number, number]>> = {
  pfd1: [1024, 640],
  pfd2: [1024, 640],
  mfd1: [1024, 640],
  stby: [512, 350],
};

const touchMaterial = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, depthWrite: false });
touchMaterial.name = 'G3X_TOUCH_HITBOX';

const SCREEN_MESH = { mfd: 'AS1000_MFD_Screen', pfd1: 'AS1000_PFD_Screen' } as const;

/**
 * Invisible boxes over the G3X touch fields and buttons (layout.ts), lifted a few mm off the glass
 * towards the pilot, so the flight plan pane, the map buttons and the PFD's CDI button can be clicked.
 */
function addTouchBoxes(root: THREE.Object3D): string[] {
  const names = TOUCH_ZONES.map((z) => z.name);
  if (root.getObjectByName(names[0])) return names;
  root.updateMatrixWorld(true);
  for (const [screenKey, meshName] of Object.entries(SCREEN_MESH)) {
    const screen = root.getObjectByName(meshName) as THREE.Mesh | undefined;
    if (!screen?.isMesh) continue;
    remapUvs(screen);
    const f = uvFrame(screen.geometry);
    if (!f) continue;
    let normal = new THREE.Vector3().crossVectors(f.eu, f.ev).normalize();
    if (normal.clone().transformDirection(screen.matrixWorld).z > 0) normal = normal.negate();
    const lift = normal.multiplyScalar(0.003);
    const at = (u: number, v: number) => f.o.clone().addScaledVector(f.eu, u).addScaledVector(f.ev, v).add(lift);
    for (const z of TOUCH_ZONES.filter((t) => t.screen === screenKey)) {
      const [u0, u1, v0, v1] = [z.x0 / VW, z.x1 / VW, z.y0 / VH, z.y1 / VH];
      const geo = new THREE.BufferGeometry().setFromPoints([at(u0, v0), at(u1, v0), at(u1, v1), at(u0, v1)]);
      geo.setIndex([0, 1, 2, 0, 2, 3, 0, 2, 1, 0, 3, 2]);
      geo.computeVertexNormals();
      const box = new THREE.Mesh(geo, touchMaterial);
      box.name = z.name;
      // The engine strip box is only for pointing at the gauges: behind the others.
      box.renderOrder = 2;
      screen.add(box);
    }
  }
  return names.filter((n) => root.getObjectByName(n));
}

/** Two-position switches: the clip's end is the up (ON) position. */
const sw = (on: boolean) => (on ? 1 : 0);
/** Three-position switches (start, autofeather): their clips run the other way, from up (0) to down (1). */
const sw3 = (pos: 'up' | 'centre' | 'down') => (pos === 'up' ? 0 : pos === 'down' ? 1 : 0.5);
/** IGNITION AND ENGINE START: ON up, OFF centre, STARTER ONLY down. */
const starterAnim = (v: number) => sw3(v === 1 ? 'up' : v === 2 ? 'down' : 'centre');
/** Propeller lever: FEATHER at the bottom, the governor range above it. */
const propAnim = (rpm: number) => (rpm === 0 ? 0 : 0.45 + ((rpm - 1500) / 200) * 0.55);

export const KA_COCKPIT: CockpitConfig = {
  hidden: () => false,
  yokes: ['YOKE_LEFT_VISIBILITY', 'YOKE_RIGHT_VISIBILITY'],
  dynamicNodes: ['YOKE_LEFT_VISIBILITY', 'YOKE_RIGHT_VISIBILITY'],
  hitboxNodes: new Set(),
  screen: (mesh) => {
    const id = KA_SCREENS[mesh.name];
    if (!id) return undefined;
    remapUvs(mesh);
    return screenMaterial(id, 'kingair', KA_SIZE[id]);
  },
  lamps: {
    LANDING_GEAR_Light_Left: (s) => s.gear === 'DOWN',
    LANDING_GEAR_Light_Center: (s) => s.gear === 'DOWN',
    LANDING_GEAR_Light_Right: (s) => s.gear === 'DOWN',
  },
  anims: (s: SimState) => {
    const t = s.sys.turboprop!;
    return {
      HANDLING_YOKE_Lever_StickLR: 0.5 + s.input.roll / 80,
      HANDLING_YOKE_Lever_StickForeAft: 0.5 + s.input.pitch / 80,
      HANDLING_RudderPedals: 0.5 + s.input.yaw / 130,
      HANDLING_Lever_Flaps: s.flaps === 0 ? 0 : s.flaps === 14 ? 0.5 : 1,
      HANDLING_Needle_Flaps: s.flaps / 35,
      HANDLING_Wheel_ElevatorTrim: s.trim === 'TO' ? 0.55 : 0.5,
      ENGINE_Lever_Throttle_1: between([0, 0.28, 0.7, 0.85, 1], s.levers[0]),
      ENGINE_Lever_Throttle_2: between([0, 0.28, 0.7, 0.85, 1], s.levers[1]),
      ENGINE_Lever_Propeller_1: propAnim(t.prop[0]),
      ENGINE_Lever_Propeller_2: propAnim(t.prop[1]),
      FUEL_Lever_Mixture_1: t.cond[0] / 2,
      FUEL_Lever_Mixture_2: t.cond[1] / 2,
      ENGINE_Switch_Starter_1: starterAnim(t.starter[0]),
      ENGINE_Switch_Starter_2: starterAnim(t.starter[1]),
      ENGINE_Switch_Ignition_1: sw(t.autoIgn[0]),
      ENGINE_Switch_Ignition_2: sw(t.autoIgn[1]),
      // ARM up, OFF centre, TEST down.
      ENGINE_Switch_AutoFeather: sw3(t.autofeather ? 'up' : t.autofeatherTest ? 'down' : 'centre'),
      ELECTRICAL_Switch_Alternator_1: sw(t.gen[0]),
      ELECTRICAL_Switch_Alternator_2: sw(t.gen[1]),
      ELECTRICAL_Switch_Battery_Master_1: sw(s.sys.power?.battery !== 'OFF'),
      ELECTRICAL_Switch_Avionics_Master: sw(!!s.sys.power?.avionics),
      LANDING_GEAR_Lever_Gear: s.gear === 'DOWN' ? 1 : 0,
      LANDING_GEAR_Switch_ParkingBrake: s.parkBrake ? 1 : 0,
      LIGHTING_Switch_Light_Beacon_1: sw(s.lights.beacon),
      LIGHTING_Switch_Light_NAV_1: sw(s.lights.nav),
      LIGHTING_Switch_Light_Strobe_1: sw(s.lights.strobe),
      LIGHTING_Switch_Light_Landing_1: sw(s.lights.landing),
      LIGHTING_Switch_Light_Landing_2: sw(s.lights.landing),
      LIGHTING_Switch_Light_Taxi_1: sw(s.lights.taxi),
      LIGHTING_Switch_Light_Logo: sw(s.lights.logo),
      LIGHTING_Switch_Light_Wing_1: sw(s.lights.wing),
      SAFETY_Switch_FastenSeatBelt: sw(s.lights.seatbelt),
      ...cabinClips(s, {
        sel: { LIGHTING_Switch_Light_Emergency: 'emerExit', LIGHTING_Switch_Light_Cabin_1: 'cabin' },
        dim: { LIGHTING_Knob_Panel_1: 'integ', LIGHTING_Knob_Panel_2: 'integ', LIGHTING_Knob_SidePanel: 'integ', LIGHTING_Knob_Cockpit_1: 'flood', LIGHTING_Knob_Cockpit_2: 'flood', LIGHTING_Knob_Glareshield: 'flood', LIGHTING_Knob_Pedestal: 'flood' },
        brt: { LIGHTING_Knob_Avionics_1: 'pfd1', LIGHTING_Knob_Avionics_2: 'pfd2' },
      }),
      DEICE_Switch_Pitot_1: sw(s.pitot[0]),
      DEICE_Switch_Pitot_2: sw(s.pitot[1]),
      AUTOPILOT_Knob_Heading: knob(s.fgc.hdgBug, 1),
      AUTOPILOT_Knob_Altitude: knob(s.fgc.altSel, 100),
      AUTOPILOT_Knob_Airspeed: knob(s.fgc.spd, 1),
      AUTOPILOT_Knob_Course_1: knob(s.fgc.crs1, 1),
      AUTOPILOT_Knob_Baro: knob(Math.round(s.fgc.baro * 100), 1),
      AUTOPILOT_Knob_VerticalSpeed: knob(s.fgc.vsTarget, 100),
      PFD_Knob_Baro_1: knob(Math.round(s.fgc.baro * 100), 1),
      INSTRUMENT_Needle_Fuel_Quantity_1: Math.min(1, s.flight.fuelLb / 2 / 1800),
      INSTRUMENT_Needle_Fuel_Quantity_2: Math.min(1, s.flight.fuelLb / 2 / 1800),
    };
  },
  instant: new Set(['AUTOPILOT_Knob_Heading', 'AUTOPILOT_Knob_Altitude', 'AUTOPILOT_Knob_Airspeed', 'AUTOPILOT_Knob_Course_1', 'AUTOPILOT_Knob_Baro', 'AUTOPILOT_Knob_VerticalSpeed', 'PFD_Knob_Baro_1']),
  addParts: addTouchBoxes,
};
