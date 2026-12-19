/** The King Air exterior model: hidden parts, clips that follow the simulator, propellers and lights. */
import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';

export const KA_EXTERIOR: ExteriorConfig = {
  // Frost overlays, the blurred / slow propeller and wheel variants (the still blades turn instead),
  // ground service pipes. The spinner (`ENGINE_Propeller_Blurred_N_Cone`, a still part despite its name)
  // stays: without it the propeller has no nose.
  hidden: (name, _atRoot, mat) =>
    (/FROST|^FX_|DRONE_COLLISION|^GROUND_|_Blurred|_Slow_|Propeller_Still_\d$/.test(name) && !/^ENGINE_Propeller_Blurred_\d_Cone$/.test(name)) ||
    mat === 'FROST' || mat === 'prop_blur' || mat === 'wheel_blur',
  anims: (s) => {
    const gear = s.gear === 'DOWN' ? 1 : 0;
    return {
      GEAR_Left: gear,
      GEAR_Right: gear,
      GEAR_Center: gear,
      HANDLING_Flaps_L: s.flaps / 35,
      HANDLING_Flaps_R: s.flaps / 35,
      HANDLING_Elevator: 0.5 + s.input.pitch / 80,
      HANDLING_Aileron_L: 0.5 - s.input.roll / 80,
      HANDLING_Aileron_R: 0.5 + s.input.roll / 80,
      HANDLING_Rudder: 0.5 + s.input.yaw / 130,
      HANDLING_AileronTrim: 0.5,
      HANDLING_ElevatorTrim: 0.5,
      HANDLING_RudderTrim: 0.5,
      GEAR_Steering: 0.5 + s.input.yaw / 130,
    };
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.3);
    const t = s.sys.turboprop;
    // The real props turn at up to 28 rev/s: shown slowed down, as a film camera would.
    return {
      ENGINE_Propeller_1: (t?.rpm[0] ?? 0) * 0.004,
      ENGINE_Propeller_2: (t?.rpm[1] ?? 0) * 0.004,
      GEAR_Left_Tire: wheel,
      GEAR_Right_Tire: wheel,
      GEAR_Center_Tire: wheel * 1.3,
    };
  },
  isGear: (n) => n.startsWith('GEAR_') && !n.endsWith('_Tire') && n !== 'GEAR_Steering',
  gearClipSeconds: 6,
  // Wipers and propeller blade clips are left alone.
  ignore: /^HANDLING_Wipers|_Blades$/,
  lights: {
    LIGHT_ASOBO_NavigationRed: 'nav_red',
    LIGHT_ASOBO_NavigationGreen: 'nav_green',
    LIGHT_ASOBO_NavigationTail: 'nav_white',
    LIGHT_ASOBO_BeaconTop: 'beacon',
    LIGHT_ASOBO_BeaconBelly: 'beacon',
    LIGHT_ASOBO_StrobeLeft: 'strobe',
    LIGHT_ASOBO_StrobeRight: 'strobe',
    LIGHT_ASOBO_LandingLeft: 'landing',
    LIGHT_ASOBO_LandingRight: 'landing',
    LIGHT_ASOBO_Taxi: 'taxi',
  },
};
