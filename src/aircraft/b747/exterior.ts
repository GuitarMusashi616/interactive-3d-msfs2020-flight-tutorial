import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';

export const B747_EXTERIOR: ExteriorConfig = {
  hidden: name => /frost|^FX_|collision|turbine.*(slow|blur)/i.test(name),
  anims(s) {
    const gear = Number(s.gear === 'DOWN');
    const flap = s.flaps / 30;
    const roll = s.input.roll / 80;
    const brake = Number(s.speedbrake || s.sys.spoilers?.up);
    return {
      c_gear: gear, b_gear: gear, l_gear: gear, r_gear: gear,
      c_wheel: 0.5 + s.input.yaw / 130, l_wheel: 0.5, r_wheel: 0.5,
      l_flap_percent_key: flap, r_flap_percent_key: flap,
      l_slats: Number(s.flaps > 0), r_slats: Number(s.flaps > 0),
      l_aileron_percent_key: 0.5 - roll, r_aileron_percent_key: 0.5 + roll,
      elevator_percent_key: 0.5 + s.input.pitch / 80,
      rudder_percent_key: 0.5 + s.input.yaw / 130,
      l_spoiler_key: Math.max(brake, roll * 2), r_spoiler_key: Math.max(brake, -roll * 2),
      spoiler_ground_l: brake, spoiler_ground_r: brake,
      spoiler_ground_1_l: brake, spoiler_ground_1_r: brake,
      spoiler_ground_2_l: brake, spoiler_ground_2_r: brake,
      ...Object.fromEntries(s.eng.map((_, i) => [`thrust_rev_${i + 1}`, Number(s.sys.eicas?.reverse[i])])),
    };
  },
  spin(s) {
    const wheels = wheelRps(s, 0.65);
    return {
      c_tire_key: wheels * 1.3, b_tire_key: wheels, l_tire_key: wheels, r_tire_key: wheels,
      ...Object.fromEntries(s.eng.map((e, i) => [`N1_${i + 1}_anim`, e.n1 * 0.045])),
    };
  },
  isGear: clip => /^[cblr]_gear$/.test(clip),
  gearClipSeconds: 12,
  lights: {
    LIGHT_ASOBO_NavigationRed: 'nav_red', LIGHT_ASOBO_NavigationGreen: 'nav_green',
    LIGHT_ASOBO_NavigationTail: 'nav_white',
    LIGHT_ASOBO_StrobeLeft: 'strobe', LIGHT_ASOBO_StrobeRight: 'strobe', LIGHT_ASOBO_StrobeTail: 'strobe',
    LIGHT_ASOBO_BeaconTop: 'beacon', LIGHT_ASOBO_BeaconBelly: 'beacon',
    LIGHT_ASOBO_LandingOuterLeft: 'landing', LIGHT_ASOBO_LandingOuterRight: 'landing',
    LIGHT_ASOBO_LandingInnerLeft: 'landing', LIGHT_ASOBO_LandingInnerRight: 'landing',
    LIGHT_ASOBO_LogoLightLeft: 'logo', LIGHT_ASOBO_LogoLightRight: 'logo',
    LIGHT_ASOBO_Wing_Left: 'wing', LIGHT_ASOBO_Wing_Right: 'wing',
    LIGHT_ASOBO_TaxiNoseLeft: 'taxi', LIGHT_ASOBO_TaxiNoseRight: 'taxi',
  },
};
