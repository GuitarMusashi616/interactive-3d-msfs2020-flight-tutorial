/** The A320 exterior model: hidden parts, clips that follow the simulator, spinning parts and lights. */
import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';
import { abSys } from '../airbus/sys';

/** A320 flap / slat surface angles per lever position 0, 1, 2, 3, FULL (1 = slats only on the ground… shown as 1+F). */
const AB_FLAP = [0, 10, 15, 20, 40];
const AB_SLAT = [0, 18, 22, 22, 27];

export const A320_EXTERIOR: ExteriorConfig = {
  // Also hidden: the skinned outboard slats (+ their decals) and main-gear hydraulic lines, whose
  // skeletons pose them metres away from the wing / gear in three.js.
  hidden: (name, _root, mat) =>
    /Frost|FROST|^GSE_|^GPU_BODY|GPU_CONNECTED|_(Fast|Slow)$|Slat_Outboard_SKINNED|Decal_Slat_Outboard|^MLG_Lines_/.test(name) || mat === 'FROST' || mat === 'Fast' || mat === 'Slow' || mat === 'GSE_CHOCKS_CONES' || mat === 'GPU_GSE',
  anims: (s) => {
    // Gear clips: 0 retracted, 0.5 extended, 1 strut fully compressed (weight on wheels ≈ 0.85).
    const gear = s.gear === 'DOWN' ? (s.flight.onGround ? 0.85 : 0.5) : 0;
    const f = Math.max(0, Math.min(4, Math.round(s.flaps)));
    const spoiler = abSys(s).spoilers.up ? 1 : s.speedbrake ? 0.5 : 0;
    const out: Record<string, number> = {
      Gear_0: gear,
      Gear_1: gear,
      Gear_2: gear,
      Gear_0_Doors: s.gear === 'DOWN' ? 1 : 0,
      Gear_1_Doors: s.gear === 'DOWN' ? 1 : 0,
      Gear_2_Doors: s.gear === 'DOWN' ? 1 : 0,
      // Wing flex: 0.5 = unloaded; drooping a little on the ground, lifting a little in flight.
      WingFlex_Left: s.flight.onGround ? 0.46 : 0.56,
      WingFlex_Right: s.flight.onGround ? 0.46 : 0.56,
      Gear_0_Steer: 0.5 + s.input.yaw / 150,
      Flaps: AB_FLAP[f] / 40,
      Slats: AB_SLAT[f] / 27,
      Aileron_Left: 0.5 - s.input.roll / 80,
      Aileron_Right: 0.5 + s.input.roll / 80,
      Elevator_Left: 0.5 + s.input.pitch / 80,
      Elevator_Right: 0.5 + s.input.pitch / 80,
      Rudder: 0.5 + s.input.yaw / 130,
      THS: 0.5,
      ENG1_REV: s.levers[0] < 1 && s.flight.onGround ? 1 : 0,
      ENG2_REV: s.levers[1] < 1 && s.flight.onGround ? 1 : 0,
      Landing_Light_Left: abSys(s).extLights.land > 0 ? 1 : 0,
      Landing_Light_Right: abSys(s).extLights.land > 0 ? 1 : 0,
    };
    for (let i = 1; i <= 5; i++) {
      // Speed brakes use spoilers 2–4; all five extend as ground spoilers.
      const v = abSys(s).spoilers.up ? 1 : i >= 2 && i <= 4 ? spoiler : 0;
      out[`Spoiler_${i}L`] = v;
      out[`Spoiler_${i}R`] = v;
    }
    return out;
  },
  spin: (s) => {
    const wheel = wheelRps(s, 0.57);
    return {
      ENG1_N1: s.eng[0].n1 * 0.05,
      ENG2_N1: s.eng[1].n1 * 0.05,
      ENG1_N2: s.eng[0].n2 * 0.08,
      ENG2_N2: s.eng[1].n2 * 0.08,
      Gear_0_Wheels: wheelRps(s, 0.38),
      Gear_1_Wheels: wheel,
      Gear_2_Wheels: wheel,
    };
  },
  isGear: (n) => /^Gear_\d(_Doors)?$/.test(n),
  gearClipSeconds: 12, // half the clip (≈ 6 s) is the extension, the rest the strut compression
  lights: {
    LIGHT_NAV_LEFT_1: 'nav_red',
    LIGHT_NAV_RIGHT_1: 'nav_green',
    LIGHTS_TAIL_POSITION_LEFT: 'nav_white',
    LIGHTS_BEACON_TOP: 'beacon',
    LIGHTS_BEACON_BOTTOM: 'beacon',
    LIGHT_STROBE_LEFT_OUT: 'strobe',
    LIGHT_STROBE_RIGHT_OUT: 'strobe',
    LIGHT_TAIL_STROBE: 'strobe',
    LIGHT_LANDING_Left: 'landing',
    LIGHT_LANDING_Right: 'landing',
    LIGHT_TAXI_FRONT: 'taxi',
    LIGHT_LANDING_FRONT: 'taxi',
  },
};
