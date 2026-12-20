import { useEffect } from 'react';
import { useConfig } from '../config';
import { profileOf } from '../aircraft';
import { onControl, useTrainer } from '../store';
import { getSimState, power, type SimState } from '../sim/sim';
import { registry } from '../scene/registry';
import { audio, type ClickKind } from './engine';

/** The engines of each side: [left, right]. A single engine (on the centreline) is both. */
function sides<T>(list: T[]): [T[], T[]] {
  const n = list.length;
  return [list.slice(0, Math.ceil(n / 2)), list.slice(Math.floor(n / 2))];
}

/** Mean of an engine value per side: [left engines, right engines]. */
function side(s: SimState, k: 'n1' | 'n2'): [number, number] {
  const mean = (es: SimState['eng']) => es.reduce((t, e) => t + e[k], 0) / es.length;
  const [l, r] = sides(s.eng);
  return [mean(l), mean(r)];
}

/** Which sound a cockpit control makes when operated. */
function clickKind(id: string, kind: 'click' | 'rclick' | 'wheel'): ClickKind | null {
  if (id.startsWith('cdu.')) return 'key';
  if (id === 'yoke' || id === 'sidestick') return null;
  if (kind === 'wheel') return 'knob';
  if (/^(throttle_[lr]|throttle\.[1-4]|reverse\.[1-4]|flaps_lever|gear_lever|speedbrake|parking_brake)$/.test(id)) return 'lever';
  if (/^(lights\.|landing_lights|strobe_lights|elec\.battery|elec\.avionics|adirs\.|eng\.mode|eng\.master|trim_switch|efis\.nd_)/.test(id)) return 'switch';
  return 'button';
}

/** Horizontal position of a control for stereo: overhead / pedestal centre, side panels left. */
function panOf(id: string): number {
  // Engine masters: 1 left, 2 right; on the A380 1-2 left and 3-4 right.
  const m = /^(?:eng\.(?:master|fuel)|throttle\.|reverse\.)(\d)$/.exec(id);
  if (m) return Number(m[1]) <= getSimState().eng.length / 2 ? -0.15 : 0.15;
  if (/^(throttle_l|eng\.run_l|eng\.start_l|eng\.ign_l|ice\.pitot_l)$/.test(id)) return -0.15;
  if (/^(throttle_r|eng\.run_r|eng\.start_r|eng\.ign_r|ice\.pitot_r)$/.test(id)) return 0.15;
  if (id.startsWith('efis.')) return -0.3;
  if (id === 'parking_brake') return profileOf(getSimState()).audio.parkingBrakePan;
  return 0;
}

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
  const sounds = profileOf(s).audio;
  const ab = sounds.airbusAlerts;
  // A lesson load / preset / skip teleports the aircraft: no sounds for that jump.
  const jumped =
    prev.aircraft !== s.aircraft ||
    Math.abs(prev.flight.lat - s.flight.lat) > 0.01 ||
    Math.abs(prev.flight.lon - s.flight.lon) > 0.01 ||
    Math.abs(prev.flight.alt - s.flight.alt) > 600;
  // The PA / crew briefing button: plays the briefing, or stops it if it is playing.
  if (prev.sys.cabin && s.sys.cabin && s.sys.cabin.pa !== prev.sys.cabin.pa && prev.aircraft === s.aircraft) {
    if (audio.paPlaying) audio.stopPa();
    else if (power.lamps(s)) void audio.paBriefing(registry.inCabin);
  }
  if (jumped) return;

  if (prev.gear !== s.gear && power.lamps(s)) audio.gear(s.gear === 'DOWN');
  if (prev.flaps !== s.flaps && power.lamps(s)) audio.flaps();
  if (prev.fgc.ap && !s.fgc.ap) audio.chime(ab ? 'cavalry' : 'apdisc');
  if (!prev.sys.ecam?.masterCaution && s.sys.ecam?.masterCaution) audio.chime(ab ? 'single' : 'caution');
  if (prev.lights.seatbelt !== s.lights.seatbelt && power.lamps(s)) audio.chime('seatbelt');
  if (prev.sys.cabin && s.sys.cabin && prev.sys.cabin.noSmoking !== s.sys.cabin.noSmoking && power.lamps(s)) audio.chime('seatbelt');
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
    const dh = s.fms.mcdu?.dh ?? 200;
    let say: string | null = null;
    if (a > dh + 100 && b <= dh + 100) say = 'hundred above';
    if (a > dh && b <= dh) say = 'minimums';
    for (const h of sounds.raCalls) if (a > h && b <= h && !(say && Math.abs(h - dh) < 60)) say = WORDS[h];
    // A320: "RETARD" at 20 ft (thrust levers still above idle).
    if (ab && a > 20 && b <= 20 && s.levers.some((t) => t > profileOf(s).idleDetent)) say = 'retard';
    if (ab && a > 10 && b <= 10 && s.levers.some((t) => t > profileOf(s).idleDetent)) say = 'retard';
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
        apuN: s.sys.apu?.n ?? 0,
        ias: s.flight.ias,
        gs: s.flight.gs,
        onGround: s.flight.onGround,
        powered: lit,
        gearDown: s.gear === 'DOWN',
        speedbrake: s.speedbrake,
        igniting: sides(s.eng).map((es) => es.some((e) => e.starting && e.ign)) as [boolean, boolean],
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
