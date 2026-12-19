/** The CJ4 exterior model: hidden parts, clips that follow the simulator, spinning parts and lights. */
import { wheelRps, type ExteriorConfig } from '../../scene/exteriorConfig';

export const CJ4_EXTERIOR: ExteriorConfig = {
  // The wands of the (removed) ground marshaller are root-level *_ARM nodes; the gear has its own *_ARM02.
  hidden: (name, atRoot) => /FROST|^FX_|DRONE_COLLISION|^GROUND_|_Turbine_(Slow|Blurred)_/.test(name) || (atRoot && /^[LR]_ARM\d/.test(name)),
  anims: (s) => {
    const gear = s.gear === 'DOWN' ? 1 : 0;
    const spoiler = s.speedbrake ? 1 : 0;
    return {
      GEAR_Left: gear,
      GEAR_Right: gear,
      GEAR_Center: gear,
      HANDLING_Flaps_L: s.flaps / 35,
      HANDLING_Flaps_R: s.flaps / 35,
      HANDLING_Spoilers_l: spoiler,
      HANDLING_Spoilers_r: spoiler,
      HANDLING_Spoilers_Ground: spoiler,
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
    const wheel = wheelRps(s, 0.275);
    return {
      ENGINE_Turbine_1: s.eng[0].n1 * 0.06,
      ENGINE_Turbine_2: s.eng[1].n1 * 0.06,
      GEAR_Left_Tire: wheel,
      GEAR_Right_Tire: wheel,
      GEAR_Center_Tire: wheel * 1.4,
    };
  },
  isGear: (n) => n.startsWith('GEAR_') && !n.endsWith('_Tire') && n !== 'GEAR_Steering',
  gearClipSeconds: 6,
  lights: {
    LIGHT_ASOBO_NavigationLeft_POS: 'nav_red',
    LIGHT_ASOBO_NavigationRight_POS: 'nav_green',
    LIGHT_ASOBO_NavigationTail_POS: 'nav_white',
    LIGHT_ASOBO_BeaconTop_POS: 'beacon',
    LIGHT_ASOBO_StrobeLeft_POS: 'strobe',
    LIGHT_ASOBO_StrobeRight_POS: 'strobe',
    LIGHT_ASOBO_LandingLeft_POS: 'landing',
    LIGHT_ASOBO_LandingRight_POS: 'landing',
    LIGHT_ASOBO_TaxiLeft_POS: 'taxi',
    LIGHT_ASOBO_TaxiRight_POS: 'taxi',
  },
};
