import { useEffect } from 'react';
import { isAirbus, useConfig } from '../config';
import { onControl, useTrainer } from '../store';
import { getSimState, power, type SimState } from '../sim/sim';
import { registry } from '../scene/registry';
import { audio, type ClickKind } from './engine';

/** Mean of an engine value per side: [left engines, right engines]. */
function side(s: SimState, k: 'n1' | 'n2'): [number, number] {
  const half = s.eng.length / 2;
  const mean = (from: number) => s.eng.slice(from, from + half).reduce((t, e) => t + e[k], 0) / half;
  return [mean(0), mean(half)];
}

/** Which sound a cockpit control makes when operated. */
function clickKind(id: string, kind: 'click' | 'rclick' | 'wheel'): ClickKind | null {
  if (id.startsWith('cdu.')) return 'key';
  if (id === 'yoke' || id === 'sidestick') return null;
  if (kind === 'wheel') return 'knob';
  if (/^(throttle_[lr]|flaps_lever|gear_lever|speedbrake|parking_brake)$/.test(id)) return 'lever';
  if (/^(lights\.|landing_lights|strobe_lights|elec\.battery|elec\.avionics|adirs\.|eng\.mode|eng\.master|trim_switch|efis\.nd_)/.test(id)) return 'switch';
  return 'button';
}

/** Horizontal position of a control for stereo: overhead / pedestal centre, side panels left. */
function panOf(id: string): number {
  // Engine masters: 1 left, 2 right; on the A380 1-2 left and 3-4 right.
  const m = /^eng\.master(\d)$/.exec(id);
  if (m) return Number(m[1]) <= getSimState().eng.length / 2 ? -0.15 : 0.15;
  if (/^(throttle_l|eng\.run_l|eng\.start_l|eng\.ign_l|ice\.pitot_l)$/.test(id)) return -0.15;
  if (/^(throttle_r|eng\.run_r|eng\.start_r|eng\.ign_r|ice\.pitot_r)$/.test(id)) return 0.15;
  if (id.startsWith('efis.') || id === 'parking_brake' && getSimState().aircraft === 'cj4') return -0.3;
  return 0;
}

const RA_CALLS_A320 = [2500, 1000, 500, 400, 300, 200, 100, 50, 40, 30, 20, 10];
const RA_CALLS_CJ4 = [1000, 500, 100, 50, 40, 30, 20, 10];
const WORDS: Record<number, string> = {
  2500: 'twenty five hundred',
  1000: 'one thousand',
  500: 'five hundred',
  400: 'four hundred',
  300: 'three hundred',
  200: 'two hundred',
  100: 'one hundred',
  50: 'fifty',
  40: 'forty',
  30: 'thirty',
  20: 'twenty',
  10: 'ten',
};

/** Detects events between two simulator states and plays the matching one-shots. */
function events(prev: SimState, s: SimState) {
  const ab = isAirbus(s.aircraft);
  // A lesson load / preset / skip teleports the aircraft: no sounds for that jump.
  const jumped =
    prev.aircraft !== s.aircraft ||
    Math.abs(prev.flight.lat - s.flight.lat) > 0.01 ||
    Math.abs(prev.flight.lon - s.flight.lon) > 0.01 ||
    Math.abs(prev.flight.alt - s.flight.alt) > 600;
  if (jumped) return;

  if (prev.gear !== s.gear && power.lamps(s)) audio.gear(s.gear === 'DOWN');
  if (prev.flaps !== s.flaps && power.lamps(s)) audio.flaps();
  if (prev.fgc.ap && !s.fgc.ap) audio.chime(ab ? 'cavalry' : 'apdisc');
  if (!prev.ab.masterCaution && s.ab.masterCaution) audio.chime(ab ? 'single' : 'caution');
  if (prev.lights.seatbelt !== s.lights.seatbelt && power.lamps(s)) audio.chime('seatbelt');
  if (!prev.flight.onGround && s.flight.onGround) audio.touchdown(prev.flight.vs);

  // Altitude alert: entering 750 ft of the selected altitude (climb or descent, not on the ground).
  if (!s.flight.onGround && !prev.flight.onGround && power.avionics(s)) {
    const before = Math.abs(prev.flight.alt - prev.fgc.altSel);
    const now = Math.abs(s.flight.alt - s.fgc.altSel);
    if (before > 750 && now <= 750 && prev.fgc.altSel === s.fgc.altSel) audio.chime(ab ? 'cchord' : 'altalert');
  }

  // Radio-altitude callouts while descending.
  if (!s.flight.onGround && s.flight.vs < -100 && power.avionics(s)) {
    const a = prev.flight.agl;
    const b = s.flight.agl;
    const dh = ab ? (s.fms.ab.dh ?? 200) : 200;
    let say: string | null = null;
    if (a > dh + 100 && b <= dh + 100) say = 'hundred above';
    if (a > dh && b <= dh) say = 'minimums';
    for (const h of ab ? RA_CALLS_A320 : RA_CALLS_CJ4) if (a > h && b <= h && !(say && Math.abs(h - dh) < 60)) say = WORDS[h];
    // A320: "RETARD" at 20 ft (thrust levers still above idle).
    if (ab && a > 20 && b <= 20 && s.throttle.some((t) => t > 1)) say = 'retard';
    if (ab && a > 10 && b <= 10 && s.throttle.some((t) => t > 1)) say = 'retard';
    if (say) audio.speak(say, { interrupt: true });
  }
}

/**
 * Drives the synthesized cockpit audio: starts the audio context on the first user gesture, feeds
 * the continuous voices every animation frame, and turns control presses, simulator events and
 * trainer feedback into one-shot sounds. Renders nothing.
 */
export function AudioDriver() {
  useEffect(() => {
    const unlock = () => audio.resume();
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('pointerup', unlock, true); // iOS only accepts the end of a touch
    window.addEventListener('keydown', unlock, true);
    const vis = () => (document.hidden ? audio.suspend() : audio.resume());
    document.addEventListener('visibilitychange', vis);

    audio.configure(useConfig.getState().sound);
    const unConfig = useConfig.subscribe((c, p) => {
      if (c.sound !== p.sound) audio.configure(c.sound);
    });

    const unControl = onControl((e) => {
      const k = clickKind(e.id, e.kind);
      if (k) audio.click(k, panOf(e.id));
    });

    const unTrainer = useTrainer.subscribe((t, p) => {
      if (t.feedback && t.feedback !== p.feedback && t.feedback.at !== p.feedback?.at) {
        if (t.feedback.kind === 'wrong') audio.ui('wrong');
        else if (t.feedback.kind === 'ok') audio.ui('ok');
      }
      if (t.completed && !p.completed) audio.ui('complete');
    });

    let raf = 0;
    let prev: SimState | null = null;
    const loop = () => {
      raf = requestAnimationFrame(loop);
      const s = getSimState();
      const lit = power.lamps(s);
      audio.update({
        aircraft: s.aircraft,
        // Two voices: left and right engines (the A380's two engines per side are averaged).
        n1: side(s, 'n1'),
        n2: side(s, 'n2'),
        apuN: isAirbus(s.aircraft) ? s.ab.apuN : 0,
        ias: s.flight.ias,
        gs: s.flight.gs,
        onGround: s.flight.onGround,
        powered: lit,
        gearDown: s.gear === 'DOWN',
        speedbrake: s.speedbrake,
        igniting: [s.eng.some((e, i) => i < s.eng.length / 2 && e.starting && e.ign), s.eng.some((e, i) => i >= s.eng.length / 2 && e.starting && e.ign)],
        outside: registry.outside,
      });
      if (prev && prev !== s) events(prev, s);
      prev = s;
    };
    raf = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('pointerup', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      document.removeEventListener('visibilitychange', vis);
      unConfig();
      unControl();
      unTrainer();
    };
  }, []);
  return null;
}
