import type { SysState } from '../../systems/types';

/** The system sections every Airbus has (see the module lists in a320/sim.ts and a380/sim.ts). */
export type AirbusSys = Required<Pick<SysState, 'elec' | 'apu' | 'adirs' | 'engStart' | 'air' | 'spoilers' | 'autobrake' | 'extLights' | 'ecam' | 'map'>>;

/** The Airbus system sections of a state (the family code runs only for an Airbus). */
export const abSys = <T extends { sys: SysState }>(s: T) => s.sys as AirbusSys;
