/** The A310 exterior model: hidden parts, clips that follow the simulator, spinning parts and lights. */
import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';
import { abSys } from '../airbus/sys';

/** Slat / flap angles per lever position 0, 15/0, 15/15, 15/20, 30/40. */
const SLAT = [0, 15, 15, 15, 30];
const FLAP = [0, 0, 15, 20, 40];

export const A310_EXTERIOR: ExteriorConfig = {
  // Frost overlays, the motion-blur variants of the fan and the wheels, and the collision hull.
  hidden: (name, _root, mat) => /FROST|Frost|_BLUR|_Blur/.test(name) || mat === 'FROST' || mat === 'A310_Tire_Blur' || mat === 'Collision',
  anims: (s) => {
    // Gear clips: 0 retracted, 0.5 extended, 1 strut fully compressed (weight on wheels ≈ 0.85).
    const gear = s.gear === 'DOWN' ? (s.flight.onGround ? 0.85 : 0.5) : 0;
    const f = Math.max(0, Math.min(4, Math.round(s.flaps)));
    const ab = abSys(s);
    const speedbrake = ab.spoilers.up ? 1 : s.speedbrake ? 0.5 : 0;
    const out: Record<string, number> = {
      GEAR_LEFT: gear,
      GEAR_RIGHT: gear,
      GEAR_CENTER: gear,
      MAINGEAR_DOORS: s.gear === 'DOWN' ? 1 : 0,
      FRONT_GEARDOOR_BIG: s.gear === 'DOWN' ? 1 : 0,
      GEAR_STEERING: 0.5 + s.input.yaw / 150,
      FLAPS: FLAP[f] / 40,
      SLATS: SLAT[f] / 30,
      AILERON_LEFT: 0.5 - s.input.roll / 80,
      AILERON_RIGHT: 0.5 + s.input.roll / 80,
      ELEVATOR: 0.5 + s.input.pitch / 80,
      RUDDER: 0.5 + s.input.yaw / 130,
      THS: 0.5,
      ENGINE0_REV: s.levers[0] < 1 && s.flight.onGround ? 1 : 0,
      Left_LandingLight: ab.extLights.land > 0 ? 1 : 0,
      Right_LandingLight: ab.extLights.land > 0 ? 1 : 0,
    };
    // Seven spoilers a side: 2–6 are the speed brakes in flight, all seven extend on the ground.
    for (let i = 1; i <= 7; i++) {
      const v = ab.spoilers.up ? 1 : i >= 2 && i <= 6 ? speedbrake : 0;
      out[`LEFT_SPOILER_${i}`] = v;
      out[`RIGHT_SPOILER_${i}`] = v;
    }
    return out;
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.62);
    return {
      N1_0: s.eng[0].n1 * 0.04,
      N1_1: s.eng[1].n1 * 0.04,
      GEAR_LEFT_TIRES: wheel,
      GEAR_RIGHT_TIRES: wheel,
      GEAR_CENTER_TIRES: wheelRps(s, 0.48),
    };
  },
  isGear: (n) => /^GEAR_(LEFT|RIGHT|CENTER)$|GEARDOOR|GEAR_DOORS/.test(n),
  gearClipSeconds: 12,
  // Doors, cargo doors and wipers stay as modelled (closed, parked).
  ignore: /^(DOOR_|FRONT_CARGO|REAR_CARGO|BULK_CARGO|WIPER_|APU_DOOR)/,
  lights: {
    LEFT_NAV: 'nav_red',
    RIGHT_NAV: 'nav_green',
    LEFT_NAV_WHITE: 'nav_white',
    RIGHT_NAV_WHITE: 'nav_white',
    TOP_BEACON: 'beacon',
    BOTTOM_BEACON: 'beacon',
    LEFT_FRONT_STROBE: 'strobe',
    RIGHT_FRONT_STROBE: 'strobe',
    Left_LandingLight: 'landing',
    Right_LandingLight: 'landing',
    FRONT_LEFT_LIGHT_EMISS: 'taxi',
    FRONT_RIGHT_LIGHT_EMISS: 'taxi',
  },
};
