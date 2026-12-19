/** The TBM 930 exterior model: hidden parts, clips that follow the simulator, the propeller and lights. */
import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';

export const TBM_EXTERIOR: ExteriorConfig = {
  // Frost overlays, effect emitters, the fast-turning propeller variants (the still blades spin instead).
  hidden: (name, _root, mat) =>
    /FROST|frost|^fx_|DRONE_COLLISION|^prop1_(slow|blurred)|WHEEL_BLURRED/.test(name) || mat === 'FROST' || mat === 'FROST_BLAST' || mat === 'PROP_SLOW' || mat === 'PROP_BLUR' || mat === 'Collision',
  anims: (s) => {
    // Gear clips: 0 retracted, 0.5 extended, 1 strut fully compressed.
    const gear = s.gear === 'DOWN' ? (s.flight.onGround ? 0.8 : 0.5) : 0;
    // Blades: feathered with the power lever in the start gate (stopped or idling), fine pitch in the power range.
    const feathered = s.levers[0] < 3;
    return {
      l_gear: gear,
      r_gear: gear,
      c_gear: gear,
      l_flap_percent_key: s.flaps / 34,
      r_flap_percent_key: s.flaps / 34,
      elevator_percent_key: 0.5 + s.input.pitch / 80,
      l_aileron_percent_key: 0.5 - s.input.roll / 80,
      r_aileron_percent_key: 0.5 + s.input.roll / 80,
      rudder_percent_key: 0.5 + s.input.yaw / 130,
      trimtab_elevator_key: 0.5,
      trimtab_rudder_key: 0.5,
      trimtab_aileron_key: 0.5,
      c_wheel: 0.5 + s.input.yaw / 130,
      prop1_blades: feathered ? 1 : 0.2,
    };
  },
  // Doors and de-ice boots keep their modelled pose.
  ignore: /^door_|^boot_deice/,
  spin: (s) => {
    const wheel = wheelRps(s, 0.24);
    return {
      // The propeller turns at np rpm; shown slower than life so it doesn't strobe at 60 fps.
      prop_anim: (s.sys.turboprop?.np ?? 0) / 60 / 8,
      l_tire_anim: wheel,
      r_tire_anim: wheel,
      c_tire_anim: wheel * 1.3,
    };
  },
  isGear: (n) => /^[lrc]_gear$/.test(n),
  gearClipSeconds: 6,
  lights: {
    LIGHT_ASOBO_NavigationRed: 'nav_red',
    LIGHT_ASOBO_NavigationGreen: 'nav_green',
    LIGHT_ASOBO_TBM930_StrobeTailStatic: 'nav_white',
    LIGHT_ASOBO_StrobeWing: 'strobe',
    LIGHT_ASOBO_StrobeTail: 'strobe',
    LIGHT_ASOBO_Landing: 'landing',
    LIGHT_ASOBO_Taxi: 'taxi',
  },
};
