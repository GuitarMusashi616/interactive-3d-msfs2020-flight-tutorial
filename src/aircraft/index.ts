/** The trainable aircraft: their profiles (static facts and traits), by id. */
import type { AircraftId } from './ids';
import type { AircraftProfile } from './types';
import { CJ4_PROFILE } from './cj4/profile';
import { A320_PROFILE } from './a320/profile';
import { A380_PROFILE } from './a380/profile';
import { A310_PROFILE } from './a310/profile';
import { KINGAIR_PROFILE } from './kingair/profile';
import { TBM930_PROFILE } from './tbm930/profile';

import { B747_PROFILE } from './b747/profile';
import { C172_PROFILE } from './c172/profile';

export { AIRCRAFT_IDS, type AircraftId } from './ids';
export type { AircraftProfile } from './types';

export const PROFILES: Record<AircraftId, AircraftProfile> = { cj4: CJ4_PROFILE, a320: A320_PROFILE, a380: A380_PROFILE, a310: A310_PROFILE, kingair: KINGAIR_PROFILE, tbm930: TBM930_PROFILE, b747: B747_PROFILE, c172: C172_PROFILE };

/** The profile of the aircraft a state belongs to. */
export const profileOf = (s: { aircraft: AircraftId }): AircraftProfile => PROFILES[s.aircraft];

/** "CLB", or "CRU +40 %" between two detents. */
export function leverLabel(s: { aircraft: AircraftId }, v: number): string {
  const names = PROFILES[s.aircraft].detents;
  const i = Math.floor(v + 0.001);
  const part = Math.round((v - i) * 100);
  return part > 0 ? `${names[i]} +${part} %` : names[i];
}


