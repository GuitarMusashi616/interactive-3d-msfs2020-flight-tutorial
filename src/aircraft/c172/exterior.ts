import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';
import { piston } from './systems';

export const C172_EXTERIOR: ExteriorConfig = {
  hidden: (name, _root, material) => /frost|^fx_|collision|prop1_blurred|PROP_SIDE_BLUR|WHEEL_BLURRED/i.test(name) || /PROP_BLUR|WHEEL_BLURRED/.test(material),
  anims: (s) => {
    const compression = s.flight.onGround ? 0.55 : 0;
    return {
      l_gear: compression,
      r_gear: compression,
      c_gear: compression,
      l_flap_percent_key: s.flaps / 30,
      r_flap_percent_key: s.flaps / 30,
      elevator_percent_key: 0.5 + s.input.pitch / 80,
      l_aileron_percent_key: 0.5 - s.input.roll / 80,
      r_aileron_percent_key: 0.5 + s.input.roll / 80,
      rudder_percent_key: 0.5 + s.input.yaw / 130,
      trimtab_elevator_key: 0.5,
      c_wheel_key: 0.5 + s.input.yaw / 130,
    };
  },
  spin: (s) => ({
    prop_anim: piston(s).rpm / 480,
    l_tire_key: wheelRps(s, 0.18),
    r_tire_key: wheelRps(s, 0.18),
    c_tire_key: wheelRps(s, 0.14),
  }),
  isGear: () => false,
  gearClipSeconds: 0.3,
  lights: {
    LIGHT_ASOBO_Landing: 'landing',
    LIGHT_ASOBO_Taxi: 'taxi',
    LIGHT_ASOBO_NavigationGreen: 'nav_green',
    LIGHT_ASOBO_NavigationRed: 'nav_red',
    LIGHT_ASOBO_NavigationWhite: 'nav_white',
    LIGHT_ASOBO_StrobeWing: 'strobe',
    LIGHT_ASOBO_BeaconTop: 'beacon',
  },
};
