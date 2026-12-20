/**
 * Cockpit sound, synthesized with the Web Audio API: no recordings (nothing from the sim's sound
 * packs is used). Continuous voices (engines, APU, wind, ground roll, avionics fans) follow the
 * simulator every frame; one-shots (switch clicks, chimes, the A320 "cavalry charge", gear and flap
 * motors, touchdown) are triggered by the AudioDriver when the simulator state changes.
 * Voice callouts use the browser's speech synthesis. The one recording is the captain's welcome and
 * safety briefing (public/audio/crew-briefing.wav, made for this trainer with a text-to-speech voice),
 * played through a cabin-PA filter when the crew briefing / PA button is pressed.
 *
 * Browsers only start audio after a user gesture, so the context is created on the first click/key.
 */
import type { AircraftId } from '../config';
import { PROFILES } from '../aircraft';
import { DEFAULT_SOUND, type SoundSettings } from '../config';

type Bus = 'engines' | 'cockpit' | 'alerts' | 'ui';

export type ClickKind = 'button' | 'switch' | 'knob' | 'lever' | 'key';
export type ChimeKind = 'single' | 'cchord' | 'cavalry' | 'apdisc' | 'caution' | 'altalert' | 'seatbelt';
export type UiKind = 'ok' | 'wrong' | 'complete' | 'start' | 'info';

/** Per-frame inputs for the continuous sounds (taken from the simulator by the driver). */
export interface AudioFrame {
  aircraft: AircraftId;
  n1: [number, number];
  n2: [number, number];
  apuN: number;
  ias: number;
  gs: number;
  onGround: boolean;
  powered: boolean;
  gearDown: boolean;
  speedbrake: boolean;
  /** Igniters clicking (engine start in progress). */
  igniting: [boolean, boolean];
  /** Camera is outside the aircraft: louder engines, no cockpit fans. */
  outside: boolean;
}

interface EngineVoice {
  roar: GainNode;
  roarFilter: BiquadFilterNode;
  whine: OscillatorNode;
  whine2: OscillatorNode;
  whineGain: GainNode;
  fan: OscillatorNode;
  fanGain: GainNode;
}

const NOTE = (n: string) => {
  const m = /^([A-G])(#?)(\d)$/.exec(n)!;
  const semis = { C: -9, D: -7, E: -5, F: -4, G: -2, A: 0, B: 2 }[m[1] as 'C'] + (m[2] ? 1 : 0) + (Number(m[3]) - 4) * 12;
  return 440 * 2 ** (semis / 12);
};

class AudioEngine {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private buses = {} as Record<Bus, GainNode>;
  private white: AudioBuffer | null = null;
  private brown: AudioBuffer | null = null;
  private settings: SoundSettings = { ...DEFAULT_SOUND };
  private eng: EngineVoice[] = [];
  private apu: { gain: GainNode; osc: OscillatorNode } | null = null;
  private wind: { gain: GainNode; filter: BiquadFilterNode } | null = null;
  private roll: { gain: GainNode } | null = null;
  private fans: { gain: GainNode } | null = null;
  private nextJoint = 0;
  private nextIgniter = 0;

  /** Create / resume the audio context (call from a user gesture). */
  resume() {
    if (typeof window === 'undefined') return;
    if (!this.ctx) this.init();
    if (this.ctx && this.ctx.state === 'suspended') void this.ctx.resume();
  }

  /** Pause everything (tab hidden); resume() continues. */
  suspend() {
    if (this.ctx?.state === 'running') void this.ctx.suspend();
  }

  get running() {
    return this.ctx?.state === 'running';
  }

  configure(s: SoundSettings) {
    this.settings = { ...s };
    if (!this.ctx || !this.master) return;
    const t = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(s.enabled ? s.master : 0, t, 0.05);
    this.buses.engines.gain.setTargetAtTime(s.engines, t, 0.05);
    this.buses.cockpit.gain.setTargetAtTime(s.cockpit, t, 0.05);
    this.buses.alerts.gain.setTargetAtTime(s.alerts, t, 0.05);
    this.buses.ui.gain.setTargetAtTime(s.ui, t, 0.05);
    if (!s.enabled || !s.callouts) window.speechSynthesis?.cancel();
  }

  private init() {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx({ latencyHint: 'interactive' });
    this.ctx = ctx;
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 4;
    comp.connect(ctx.destination);
    this.master = ctx.createGain();
    this.master.connect(comp);
    for (const b of ['engines', 'cockpit', 'alerts', 'ui'] as Bus[]) {
      const g = ctx.createGain();
      g.connect(this.master);
      this.buses[b] = g;
    }
    this.white = this.noiseBuffer('white');
    this.brown = this.noiseBuffer('brown');
    this.buildContinuous();
    this.configure(this.settings);
  }

  private noiseBuffer(kind: 'white' | 'brown'): AudioBuffer {
    const ctx = this.ctx!;
    const len = ctx.sampleRate * 3;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) {
      const w = Math.random() * 2 - 1;
      if (kind === 'white') d[i] = w;
      else {
        last = (last + 0.02 * w) / 1.02;
        d[i] = last * 3.5;
      }
    }
    return buf;
  }

  private loopNoise(kind: 'white' | 'brown'): AudioBufferSourceNode {
    const src = this.ctx!.createBufferSource();
    src.buffer = kind === 'white' ? this.white : this.brown;
    src.loop = true;
    // Different start offsets so stacked noises do not phase together.
    src.start(0, Math.random() * 2.5);
    return src;
  }

  private buildContinuous() {
    const ctx = this.ctx!;
    for (let i = 0; i < 2; i++) {
      const pan = ctx.createStereoPanner();
      pan.pan.value = i === 0 ? -0.55 : 0.55;
      pan.connect(this.buses.engines);
      // Exhaust / fan roar: filtered noise.
      const roarFilter = ctx.createBiquadFilter();
      roarFilter.type = 'lowpass';
      roarFilter.frequency.value = 200;
      roarFilter.Q.value = 0.4;
      const roar = ctx.createGain();
      roar.gain.value = 0;
      this.loopNoise('brown').connect(roarFilter);
      const hiss = ctx.createBiquadFilter();
      hiss.type = 'bandpass';
      hiss.frequency.value = 2500;
      hiss.Q.value = 0.6;
      const hissGain = ctx.createGain();
      hissGain.gain.value = 0.25;
      this.loopNoise('white').connect(hiss).connect(hissGain).connect(roarFilter);
      roarFilter.connect(roar).connect(pan);
      // Turbine whine: two partials (a sine and a quieter triangle a fifth above).
      const whineGain = ctx.createGain();
      whineGain.gain.value = 0;
      const whine = ctx.createOscillator();
      whine.type = 'sine';
      const whine2 = ctx.createOscillator();
      whine2.type = 'triangle';
      const w2g = ctx.createGain();
      w2g.gain.value = 0.35;
      whine.connect(whineGain);
      whine2.connect(w2g).connect(whineGain);
      whineGain.connect(pan);
      whine.start();
      whine2.start();
      // Fan buzz (blade passing / "buzz-saw" at high power).
      const fan = ctx.createOscillator();
      fan.type = 'sawtooth';
      const fanLp = ctx.createBiquadFilter();
      fanLp.type = 'lowpass';
      fanLp.frequency.value = 700;
      const fanGain = ctx.createGain();
      fanGain.gain.value = 0;
      fan.connect(fanLp).connect(fanGain).connect(pan);
      fan.start();
      this.eng.push({ roar, roarFilter, whine, whine2, whineGain, fan, fanGain });
    }
    // APU: whine plus a little rumble, behind the cockpit.
    {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const osc = ctx.createOscillator();
      osc.type = 'sine';
      const og = ctx.createGain();
      og.gain.value = 0.25;
      osc.connect(og).connect(gain);
      const lp = ctx.createBiquadFilter();
      lp.type = 'bandpass';
      lp.frequency.value = 500;
      lp.Q.value = 0.8;
      this.loopNoise('white').connect(lp).connect(gain);
      gain.connect(this.buses.engines);
      osc.start();
      this.apu = { gain, osc };
    }
    // Airflow over the windshield.
    {
      const filter = ctx.createBiquadFilter();
      filter.type = 'bandpass';
      filter.Q.value = 0.5;
      filter.frequency.value = 600;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      this.loopNoise('white').connect(filter).connect(gain).connect(this.buses.engines);
      this.wind = { gain, filter };
    }
    // Tyre / runway rumble.
    {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = 160;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      this.loopNoise('brown').connect(lp).connect(gain).connect(this.buses.cockpit);
      this.roll = { gain };
    }
    // Avionics cooling fans and a faint mains hum while powered.
    {
      const gain = ctx.createGain();
      gain.gain.value = 0;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 900;
      bp.Q.value = 0.7;
      const ng = ctx.createGain();
      ng.gain.value = 0.5;
      this.loopNoise('white').connect(bp).connect(ng).connect(gain);
      const hum = ctx.createOscillator();
      hum.frequency.value = 400;
      const hg = ctx.createGain();
      hg.gain.value = 0.06;
      hum.connect(hg).connect(gain);
      hum.start();
      gain.connect(this.buses.cockpit);
      this.fans = { gain };
    }
  }

  /** Follow the simulator (called every animation frame). */
  update(f: AudioFrame) {
    const ctx = this.ctx;
    if (!ctx || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    const k = 0.12; // smoothing time constant (s)
    const { fanHz, fanGain, whineHz: whine, apuGain, propellerTone } = PROFILES[f.aircraft].audio;
    const out = f.outside ? 1.6 : 1;
    for (let i = 0; i < 2; i++) {
      const v = this.eng[i];
      const n1 = Math.max(0, f.n1[i]) / 100;
      const n2 = Math.max(0, f.n2[i]) / 100;
      v.roarFilter.frequency.setTargetAtTime(140 + n1 * 1900, t, k);
      v.roar.gain.setTargetAtTime(n2 > 0.02 ? (0.03 + n1 ** 2 * 0.55) * out : 0, t, k);
      const whineHz = 180 + n2 * whine;
      v.whine.frequency.setTargetAtTime(whineHz, t, k);
      v.whine2.frequency.setTargetAtTime(whineHz * 1.51, t, k);
      v.whineGain.gain.setTargetAtTime(!propellerTone && n2 > 0.02 ? (0.012 + n2 ** 1.5 * 0.035) * out : 0, t, k);
      const rotor = propellerTone ? n2 : n1;
      const tone = propellerTone ? (n2 > 0.1 ? (0.2 + n1 * 0.8) * fanGain : 0) : (n1 > 0.15 ? n1 ** 3 * fanGain : 0);
      v.fan.frequency.setTargetAtTime(Math.max(5, rotor * fanHz), t, k);
      v.fanGain.gain.setTargetAtTime(tone * out, t, k);
    }
    if (this.apu) {
      const a = Math.max(0, f.apuN) / 100;
      this.apu.osc.frequency.setTargetAtTime(150 + a * 1150, t, k);
      this.apu.gain.gain.setTargetAtTime(a * apuGain * (f.outside ? 2 : 1), t, k);
    }
    if (this.wind) {
      const ias = Math.max(0, f.ias);
      const drag = !f.onGround && f.gearDown ? 1.3 : 1;
      const buffet = !f.onGround && f.speedbrake ? 1.35 : 1;
      this.wind.filter.frequency.setTargetAtTime(250 + ias * 5, t, k);
      this.wind.gain.gain.setTargetAtTime(Math.min(0.4, (ias / 260) ** 2 * 0.3 * drag * buffet), t, k);
    }
    if (this.roll) {
      const r = f.onGround ? Math.min(1, f.gs / 70) : 0;
      this.roll.gain.gain.setTargetAtTime(r * 0.35, t, 0.08);
      // Runway / taxiway joints: a thump every ~20 m.
      if (f.onGround && f.gs > 4) {
        const interval = 20 / (f.gs * 0.5144);
        if (t >= this.nextJoint) {
          this.thump(0.05 + r * 0.12, 70 + Math.random() * 20);
          this.nextJoint = t + interval * (0.8 + Math.random() * 0.4);
        }
      } else this.nextJoint = t;
    }
    if (this.fans) this.fans.gain.gain.setTargetAtTime(f.powered && !f.outside ? 0.05 : 0, t, 0.3);
    // Igniters snapping during a start (~1.5 per second).
    if ((f.igniting[0] || f.igniting[1]) && t >= this.nextIgniter) {
      this.noiseBurst('cockpit', 0.012, 4200, 0.08, f.igniting[0] && !f.igniting[1] ? -0.5 : f.igniting[1] && !f.igniting[0] ? 0.5 : 0);
      this.nextIgniter = t + 0.6 + Math.random() * 0.15;
    }
  }

  // ───────────────────────────── building blocks ─────────────────────────────

  private noiseBurst(bus: Bus, dur: number, freq: number, gain: number, pan = 0, type: BiquadFilterType = 'bandpass', at?: number) {
    const ctx = this.ctx;
    if (!ctx || !this.white) return;
    const t = at ?? ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.white;
    const f = ctx.createBiquadFilter();
    f.type = type;
    f.frequency.value = freq;
    f.Q.value = type === 'bandpass' ? 1.2 : 0.7;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + 0.001);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    const p = ctx.createStereoPanner();
    p.pan.value = pan;
    src.connect(f).connect(g).connect(p).connect(this.buses[bus]);
    src.start(t, Math.random() * 2);
    src.stop(t + dur + 0.02);
  }

  private tone(bus: Bus, freq: number, dur: number, gain: number, opts: { type?: OscillatorType; at?: number; attack?: number; endFreq?: number; lowpass?: number; pan?: number } = {}) {
    const ctx = this.ctx;
    if (!ctx) return;
    const t = opts.at ?? ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = opts.type ?? 'sine';
    o.frequency.setValueAtTime(freq, t);
    if (opts.endFreq) o.frequency.exponentialRampToValueAtTime(opts.endFreq, t + dur);
    const g = ctx.createGain();
    const a = opts.attack ?? 0.005;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(gain, t + a);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    let node: AudioNode = o;
    if (opts.lowpass) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.value = opts.lowpass;
      node = node.connect(lp);
    }
    const p = ctx.createStereoPanner();
    p.pan.value = opts.pan ?? 0;
    node.connect(g).connect(p).connect(this.buses[bus]);
    o.start(t);
    o.stop(t + dur + 0.05);
  }

  /** Bell-like chime: a few inharmonic partials with exponential decay. */
  private bell(bus: Bus, freq: number, dur: number, gain: number, at?: number, lowpass?: number) {
    const parts: [number, number][] = [
      [1, 1],
      [2, 0.35],
      [2.76, 0.12],
      [5.4, 0.05],
    ];
    for (const [m, g] of parts) this.tone(bus, freq * m, dur / (m > 1 ? 1.6 : 1), gain * g, { at, attack: 0.004, lowpass });
  }

  private thump(gain: number, freq = 70) {
    this.tone('cockpit', freq, 0.12, gain, { endFreq: freq * 0.6 });
  }

  // ───────────────────────────── one-shots ─────────────────────────────

  click(kind: ClickKind, pan = 0) {
    if (!this.running) return;
    const t = this.ctx!.currentTime;
    switch (kind) {
      case 'button':
        this.noiseBurst('cockpit', 0.018, 3200, 0.35, pan);
        this.tone('cockpit', 1300, 0.03, 0.05, { pan });
        this.noiseBurst('cockpit', 0.015, 2600, 0.22, pan, 'bandpass', t + 0.075);
        break;
      case 'switch':
        this.noiseBurst('cockpit', 0.03, 2400, 0.5, pan);
        this.tone('cockpit', 820, 0.045, 0.12, { pan, type: 'triangle' });
        break;
      case 'knob':
        this.noiseBurst('cockpit', 0.008, 5200, 0.16, pan, 'highpass');
        break;
      case 'key':
        this.noiseBurst('cockpit', 0.014, 1900, 0.22, pan);
        break;
      case 'lever':
        this.tone('cockpit', 140, 0.11, 0.3, { endFreq: 80, pan });
        this.noiseBurst('cockpit', 0.07, 700, 0.3, pan, 'lowpass');
        break;
    }
  }

  chime(kind: ChimeKind) {
    if (!this.running) return;
    const t = this.ctx!.currentTime;
    switch (kind) {
      case 'single': // Airbus single chime (caution)
        this.bell('alerts', 1080, 1.4, 0.22);
        break;
      case 'caution': // CJ4 caution tone
        this.bell('alerts', 760, 1.1, 0.2);
        break;
      case 'cchord': // Airbus altitude alert C-chord
        for (const n of ['C5', 'E5', 'G5', 'C6']) this.tone('alerts', NOTE(n), 1.5, 0.06, { attack: 0.03 });
        break;
      case 'altalert': // CJ4 altitude alerter
        this.tone('alerts', 1000, 0.9, 0.09, { attack: 0.02 });
        break;
      case 'seatbelt': // cabin "bing-bong"
        this.bell('alerts', NOTE('E5'), 1.4, 0.12, t, 2500);
        this.bell('alerts', NOTE('C5'), 1.8, 0.12, t + 0.45, 2500);
        break;
      case 'apdisc': {
        // Warbling disconnect tone.
        for (let i = 0; i < 8; i++) this.tone('alerts', i % 2 ? 560 : 720, 0.16, 0.08, { at: t + i * 0.17, type: 'square', lowpass: 1800, attack: 0.01 });
        break;
      }
      case 'cavalry': {
        // A bugle "charge" phrase, synthesized brass (sawtooth + low-pass).
        const seq: [string, number, number][] = [
          ['G4', 0, 0.13],
          ['C5', 0.15, 0.13],
          ['E5', 0.3, 0.13],
          ['G5', 0.45, 0.28],
          ['E5', 0.78, 0.12],
          ['G5', 0.93, 0.45],
        ];
        for (const [n, at, d] of seq) {
          this.tone('alerts', NOTE(n), d + 0.08, 0.09, { at: t + at, type: 'sawtooth', lowpass: 2600, attack: 0.02 });
          this.tone('alerts', NOTE(n) * 2, d + 0.06, 0.025, { at: t + at, type: 'sine', attack: 0.02 });
        }
        break;
      }
    }
  }

  /** Main gear / nose gear hydraulics running (gear travel ~6 s), with the lock clunks. */
  gear(down: boolean) {
    if (!this.running) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    this.thump(0.25, 60);
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(110, t);
    o.frequency.linearRampToValueAtTime(down ? 95 : 135, t + 5.5);
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 380;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.07, t + 0.4);
    g.gain.setValueAtTime(0.07, t + 5.2);
    g.gain.linearRampToValueAtTime(0, t + 6);
    o.connect(lp).connect(g).connect(this.buses.cockpit);
    o.start(t);
    o.stop(t + 6.1);
    // Gear doors / lock thuds at the end of the travel.
    this.tone('cockpit', 55, 0.25, 0.3, { at: t + 5.8, endFreq: 38 });
    if (down) this.noiseBurst('cockpit', 0.2, 300, 0.25, 0, 'lowpass', t + 5.8);
  }

  /** Flap drive motor (a few seconds per selection). */
  flaps() {
    if (!this.running) return;
    const ctx = this.ctx!;
    const t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sawtooth';
    o.frequency.value = 92;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 420;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(0.045, t + 0.3);
    g.gain.setValueAtTime(0.045, t + 2.6);
    g.gain.linearRampToValueAtTime(0, t + 3.1);
    o.connect(lp).connect(g).connect(this.buses.cockpit);
    o.start(t);
    o.stop(t + 3.2);
  }

  /** Main wheels meeting the runway: thud + tyre chirp, louder for firmer landings. */
  touchdown(sinkFpm: number) {
    if (!this.running) return;
    const k = Math.max(0.35, Math.min(1.2, Math.abs(sinkFpm) / 350));
    this.tone('cockpit', 62, 0.35, 0.5 * k, { endFreq: 34 });
    this.noiseBurst('cockpit', 0.25, 260, 0.45 * k, 0, 'lowpass');
    this.noiseBurst('cockpit', 0.14, 1600, 0.18 * k, -0.3);
    this.noiseBurst('cockpit', 0.14, 1500, 0.18 * k, 0.3, 'bandpass', this.ctx!.currentTime + 0.05);
  }

  ui(kind: UiKind) {
    if (!this.running) return;
    const t = this.ctx!.currentTime;
    switch (kind) {
      case 'ok':
        this.tone('ui', NOTE('E6'), 0.12, 0.07, { at: t });
        this.tone('ui', NOTE('A6'), 0.22, 0.07, { at: t + 0.07 });
        break;
      case 'wrong':
        this.tone('ui', 240, 0.16, 0.07, { type: 'triangle', at: t });
        this.tone('ui', 190, 0.24, 0.07, { type: 'triangle', at: t + 0.12 });
        break;
      case 'info':
        this.tone('ui', NOTE('A5'), 0.12, 0.04);
        break;
      case 'complete':
        ['C5', 'E5', 'G5', 'C6'].forEach((n, i) => this.tone('ui', NOTE(n), 0.5, 0.07, { at: t + i * 0.11 }));
        break;
      case 'start':
        ['G4', 'D5', 'G5'].forEach((n) => this.tone('ui', NOTE(n), 0.9, 0.04, { attack: 0.04 }));
        break;
    }
  }

  /** Synthetic voice (radio-altitude callouts, "minimums", "retard"). */
  speak(text: string, opts: { interrupt?: boolean; rate?: number } = {}) {
    const s = this.settings;
    const synth = typeof window !== 'undefined' ? window.speechSynthesis : undefined;
    if (!synth || !s.enabled || !s.callouts || !this.running) return;
    if (opts.interrupt) synth.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const voices = synth.getVoices();
    u.voice = voices.find((v) => /en[-_]US/i.test(v.lang) && /male|david|guy|daniel|alex/i.test(v.name)) ?? voices.find((v) => /^en/i.test(v.lang)) ?? null;
    u.rate = opts.rate ?? 1.15;
    u.pitch = 0.85;
    u.volume = Math.max(0, Math.min(1, s.master * s.alerts * 1.3));
    synth.speak(u);
  }

  private pa: { src: AudioBufferSourceNode; gain: GainNode } | null = null;
  private paBuffer: Promise<AudioBuffer | null> | null = null;

  /** The briefing recording, fetched and decoded once. */
  private briefing(): Promise<AudioBuffer | null> {
    this.paBuffer ??= fetch(`${import.meta.env.BASE_URL}audio/crew-briefing.wav`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => this.ctx!.decodeAudioData(b))
      .catch(() => ((this.paBuffer = null), null));
    return this.paBuffer;
  }

  /** The PA announcement is playing. */
  get paPlaying() {
    return !!this.pa;
  }

  /**
   * The captain's PA: cabin chime, then the welcome and safety briefing, through a loudspeaker filter
   * (300–3400 Hz band, a little drive) with a short cabin echo. `louder` when heard from the cabin.
   */
  async paBriefing(louder = false) {
    this.resume();
    if (!this.ctx || this.pa) return;
    this.chime('seatbelt');
    const buf = await this.briefing();
    if (!buf || !this.ctx || this.pa) return;
    const ctx = this.ctx;
    const t = ctx.currentTime + 1.6;
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 320;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 3400;
    const peak = ctx.createBiquadFilter();
    peak.type = 'peaking';
    peak.frequency.value = 1800;
    peak.gain.value = 5;
    const drive = ctx.createWaveShaper();
    const curve = new Float32Array(1024);
    for (let i = 0; i < curve.length; i++) {
      const x = (i / (curve.length - 1)) * 2 - 1;
      curve[i] = Math.tanh(2.2 * x) / Math.tanh(2.2);
    }
    drive.curve = curve;
    const gain = ctx.createGain();
    gain.gain.value = louder ? 0.75 : 0.45;
    // Cabin echo: the same announcement from loudspeakers further away.
    const delay = ctx.createDelay(0.5);
    delay.delayTime.value = 0.09;
    const echo = ctx.createGain();
    echo.gain.value = 0.28;
    src.connect(hp).connect(lp).connect(peak).connect(drive).connect(gain);
    gain.connect(this.buses.alerts);
    gain.connect(delay).connect(echo).connect(this.buses.alerts);
    src.start(t);
    this.pa = { src, gain };
    src.onended = () => {
      if (this.pa?.src === src) this.pa = null;
      gain.disconnect();
      echo.disconnect();
    };
  }

  /** Stop the PA announcement. */
  stopPa() {
    if (!this.pa || !this.ctx) return;
    const { src, gain } = this.pa;
    gain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.08);
    src.stop(this.ctx.currentTime + 0.4);
    this.pa = null;
  }

  /** Menu "Test" button. */
  test() {
    this.resume();
    setTimeout(() => {
      this.click('switch');
      this.chime('single');
      setTimeout(() => this.speak('Sound check. One hundred. Minimums.'), 600);
    }, 60);
  }
}

export const audio = new AudioEngine();
