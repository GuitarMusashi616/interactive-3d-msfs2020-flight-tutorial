/** The A380 exterior model: hidden parts, clips that follow the simulator, spinning parts and lights. */
import { leverOf } from '../../sim/state';
import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';
import { abSys } from '../airbus/sys';

/** A380 flap / slat travel (fraction of the clip) per lever position 0, 1, 2, 3, FULL. */
const A380_FLAP = [0, 0.24, 0.52, 0.79, 1];
const A380_SLAT = [0, 0.87, 0.87, 1, 1];

export const A380_EXTERIOR: ExteriorConfig = {
  hidden: (name, _root, mat) => /FROST|Frost|^GSE_|_BLUR|_blur|^rat_blur/.test(name) || mat === 'FROST',
  anims: (s) => {
    // Main gear clips: 0 retracted, 0.5 down and locked, then the strut compression (weight on wheels).
    const down = s.gear === 'DOWN';
    const main = down ? (s.flight.onGround ? 0.78 : 0.5) : 0;
    const f = Math.max(0, Math.min(4, Math.round(s.flaps)));
    const speedbrake = abSys(s).spoilers.up ? 1 : s.speedbrake ? 0.5 : 0;
    const rev = (i: number) => (leverOf(s, i) < 1 && s.flight.onGround ? 1 : 0);
    const out: Record<string, number> = {
      c_gear: down ? 1 : 0,
      c_gear_comp: down && s.flight.onGround ? 0.5 : 0,
      c_gear_door1: down ? 1 : 0,
      l_w_gear: main,
      r_w_gear: main,
      l_b_gear: main,
      r_b_gear: main,
      c_wheel: 0.5 + s.input.yaw / 150,
      l_flap_percent_key: A380_FLAP[f],
      r_flap_percent_key: A380_FLAP[f],
      l_slat_percent_key: A380_SLAT[f],
      r_slat_percent_key: A380_SLAT[f],
      upper_rudder_percent_key: 0.5 + s.input.yaw / 130,
      lower_rudder_percent_key: 0.5 + s.input.yaw / 130,
      thrust_rev_1: rev(1),
      thrust_rev_2: rev(2),
    };
    for (let i = 1; i <= 3; i++) {
      out[`l_aileron${i}_percent_key`] = 0.5 + s.input.roll / 80;
      out[`r_aileron${i}_percent_key`] = 0.5 - s.input.roll / 80;
    }
    for (let i = 1; i <= 8; i++) {
      // Speed brakes use the middle spoilers; all eight extend as ground spoilers.
      const v = abSys(s).spoilers.up ? 1 : i >= 3 && i <= 6 ? speedbrake : 0;
      out[`l_spoiler${i}_key`] = v;
      out[`r_spoiler${i}_key`] = v;
    }
    return out;
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.68);
    const out: Record<string, number> = {
      c_tire_anim_LH: wheelRps(s, 0.6),
      c_tire_anim_RH: wheelRps(s, 0.6),
    };
    for (const k of ['l_tire_key', 'b_tire_key', 'll_tire_key', 'lr_tire_key', 'rl_tire_key', 'rr_tire_key']) out[k] = wheel;
    s.eng.forEach((e, i) => (out[`N1_${i + 1}_anim`] = e.n1 * 0.035));
    return out;
  },
  isGear: (n) => /^(c_gear|c_gear_door1|[lr]_[wb]_gear)$/.test(n),
  gearClipSeconds: 12,
  lights: {
    LIGHT_ASOBO_NavigationRed: 'nav_red',
    LIGHT_ASOBO_NavigationGreen: 'nav_green',
    LIGHT_ASOBO_NavigationTail: 'nav_white',
    LIGHT_ASOBO_BeaconTop: 'beacon',
    LIGHT_ASOBO_BeaconBelly: 'beacon',
    LIGHT_ASOBO_StrobeWingLeftOuter: 'strobe',
    LIGHT_ASOBO_StrobeWingRightOuter: 'strobe',
    LIGHT_ASOBO_StrobeTail: 'strobe',
    LIGHT_ASOBO_LAND_1_LH: 'landing',
    LIGHT_ASOBO_LAND_1_RH: 'landing',
    LIGHT_ASOBO_LAND_2_LH: 'landing',
    LIGHT_ASOBO_LAND_2_RH: 'landing',
    LIGHT_ASOBO_TAKEOFF_1: 'taxi',
    LIGHT_ASOBO_TURNOFF_LH: 'taxi',
    LIGHT_ASOBO_TURNOFF_RH: 'taxi',
  },
  // Wing / tail flex, wobble and the elevators move bones of skins that are baked static here.
  ignore: /flex|WOBBLE|elevator|trimtab|outflow|RAT|rat_|bws|SSP_ANGLE|ANIM_DOOR|door_cargo|gear_tilt|blg_inner_door|body_gear_door|wing_gear_door/,
};
