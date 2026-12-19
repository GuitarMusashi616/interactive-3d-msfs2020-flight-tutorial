/**
 * The A310's own displays: the EADI (its PFD), the left ECAM CRT (warnings and memo; the engine
 * parameters are on electromechanical gauges), and the small LCDs: the FCU windows, the engine gauge
 * counters, the thrust rating panel, the fuel quantity indicator and the IRS display. A simplified look,
 * driven by the trainer simulation — not a replica. The right ECAM inspection pages are in inspection.ts.
 * Both MCDUs use the A310 front end in mcdu.ts.
 * Square displays are drawn in a 768 × 768 virtual space and scaled to the canvas.
 */
import { currentRoute } from '../../sim/navdb';
import { ilsGeometry, type SimState } from '../../sim/sim';
import { leverOf } from '../../sim/state';
import { mcduOf } from '../airbus/mcdu';
import { a320SpeedTarget, a320Vspeeds, ab, autoBrakeName, CL, FLX, IDLE, REV, takeoffBrakeSet, TOGA } from '../airbus/sim';
import { abSys } from '../airbus/sys';
import { trpLimit } from './systems';

type G = CanvasRenderingContext2D;
const FONT = '"Roboto Mono", "DejaVu Sans Mono", Consolas, "Courier New", monospace';
const C = { G: '#2bff3a', C: '#22d8ff', M: '#ff4cff', W: '#ffffff', Y: '#ffef3a', A: '#ffa31a', R: '#ff3030', D: '#8a939e', GR: '#2a3038' };
/** LCD / LED segments of the glareshield and pedestal windows. */
const LCD = { bg: '#0a0806', on: '#ffb15a' };
const rad = (d: number) => (d * Math.PI) / 180;
const KG = 0.45359237;
const V = 768;

function text(g: G, t: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'left', weight = 600) {
  g.font = `${weight} ${size}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(t, x, y);
}

function line(g: G, pts: [number, number][], color: string, w = 2) {
  g.strokeStyle = color;
  g.lineWidth = w;
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.stroke();
}

function square(g: G, W: number, H: number) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.scale(W / V, H / V);
}

const blink = (s: SimState, hz = 1) => Math.floor(s.t * hz * 2) % 2 === 0;
const usesInHg = () => /^[KC]/.test(currentRoute().origin.ident);

// ───────────────────────────── FMA ─────────────────────────────

/** The A310 flight mode annunciator: autothrottle | pitch | roll, armed modes below, AP / FD status. */
export function fmaA310(s: SimState) {
  const g = s.fgc;
  const f = s.flight;
  const lv = Math.max(...s.levers);
  const fd = g.fd || g.ap;
  let ats = '';
  if (g.athr === 'ACTIVE') {
    const climbing = (g.vert === 'FLC' && g.altSel > f.alt + 100) || g.vert === 'TO';
    const desc = (g.vert === 'FLC' && g.altSel < f.alt - 100) || g.vert === 'VPTH';
    ats = abSys(s).ecam.retarded ? 'RETARD' : climbing ? 'THR' : desc ? 'THR IDLE' : lv < CL ? 'THR LIM' : 'SPD';
  } else if (g.athr === 'ARMED') ats = f.onGround && lv >= FLX ? 'THR' : '';
  let pitch = '';
  if (fd) {
    if (g.vert === 'TO') pitch = 'TO';
    else if (g.vert === 'FLC') pitch = g.vertManaged ? (g.altSel >= f.alt ? 'PROFILE CLB' : 'PROFILE DES') : g.altSel >= f.alt ? 'LVL/CH CLB' : 'LVL/CH DES';
    else if (g.vert === 'ALTS') pitch = 'ALT*';
    else if (g.vert === 'ALT') pitch = g.vnav ? 'PROFILE ALT' : 'ALT';
    else if (g.vert === 'VPTH') pitch = 'PROFILE DES';
    else if (g.vert === 'VS') pitch = `V/S ${g.vsTarget >= 0 ? '+' : ''}${g.vsTarget}`;
    else if (g.vert === 'GS') pitch = g.gsCapAt >= 0 ? 'G/S*' : 'G/S';
  }
  const pitchArmed = fd ? [g.vertArmed.includes('ALTS') ? 'ALT' : '', g.vertArmed.includes('GS') ? 'G/S' : ''].filter(Boolean).join(' ') : '';
  let roll = '';
  if (fd) roll = g.lat === 'TO' ? 'TO' : g.lat === 'NAV' ? 'NAV' : g.lat === 'HDG' ? 'HDG SEL' : g.lat === 'LOC' ? (g.appr ? (g.locCapAt >= 0 ? 'LAND*' : 'LAND') : 'LOC') : '';
  const rollArmed = fd ? (g.latArmed === 'LOC' && g.appr ? 'LAND' : (g.latArmed ?? '')) : '';
  const status = g.ap ? 'CMD' : g.fd ? 'FD' : '';
  return { ats, pitch, pitchArmed, roll, rollArmed, status, athrOn: g.athr !== 'OFF' };
}

// ───────────────────────────── EADI ─────────────────────────────

export function drawEadi(g: G, W: number, H: number, s: SimState) {
  square(g, W, H);
  const f = s.flight;
  const aligned = ab.irsAligned(s);
  const v = a320Vspeeds(s);

  // FMA (top): ATS | pitch | roll, then the AP / FD status at the right.
  const m = fmaA310(s);
  const cols = [120, 300, 500, 680];
  for (const x of [210, 400, 600]) line(g, [[x, 10], [x, 86]], C.D, 2);
  text(g, m.ats, cols[0], 30, C.G, 24, 'center');
  text(g, m.pitch, cols[1], 30, C.G, 24, 'center');
  text(g, m.pitchArmed, cols[1], 64, C.C, 22, 'center');
  text(g, m.roll, cols[2], 30, C.G, 24, 'center');
  text(g, m.rollArmed, cols[2], 64, C.C, 22, 'center');
  text(g, m.status, cols[3], 30, C.W, 24, 'center');
  if (m.athrOn) text(g, 'A/THR', cols[3], 64, s.fgc.athr === 'ACTIVE' ? C.W : C.C, 20, 'center');

  // Attitude sphere.
  const ax = 400,
    ay = 380,
    PX = 8;
  if (!aligned) {
    text(g, 'ATT', ax, ay, C.R, 44, 'center');
  } else {
    g.save();
    g.beginPath();
    g.moveTo(230, 150);
    g.lineTo(570, 150);
    g.lineTo(610, 200);
    g.lineTo(610, 560);
    g.lineTo(570, 610);
    g.lineTo(230, 610);
    g.lineTo(190, 560);
    g.lineTo(190, 200);
    g.closePath();
    g.clip();
    g.translate(ax, ay);
    g.rotate(rad(-f.roll));
    const off = f.pitch * PX;
    g.fillStyle = '#1f7fe0';
    g.fillRect(-700, -1000 + off, 1400, 1000);
    g.fillStyle = '#8a5527';
    g.fillRect(-700, off, 1400, 1000);
    line(g, [[-700, off], [700, off]], C.W, 3);
    for (let p = -30; p <= 30; p += 2.5) {
      if (p === 0) continue;
      const y = off - p * PX;
      const w = p % 10 === 0 ? 70 : p % 5 === 0 ? 40 : 16;
      line(g, [[-w, y], [w, y]], C.W, 2);
      if (p % 10 === 0) {
        text(g, String(Math.abs(p)), -w - 22, y, C.W, 18, 'center');
        text(g, String(Math.abs(p)), w + 22, y, C.W, 18, 'center');
      }
    }
    g.restore();
    // Roll scale (white ticks, yellow pointer).
    g.save();
    g.translate(ax, ay);
    for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
      const r1 = 200,
        r2 = a % 30 === 0 ? 222 : 212;
      line(g, [[r1 * Math.sin(rad(a)), -r1 * Math.cos(rad(a))], [r2 * Math.sin(rad(a)), -r2 * Math.cos(rad(a))]], C.W, 3);
    }
    g.rotate(rad(-f.roll));
    g.fillStyle = C.W;
    g.beginPath();
    g.moveTo(0, -198);
    g.lineTo(-11, -178);
    g.lineTo(11, -178);
    g.closePath();
    g.fill();
    g.restore();
    // Flight director command bars (magenta on the A310's EADI).
    if (s.fgc.fd && !f.onGround) {
      const dx = Math.max(-90, Math.min(90, -f.roll * 2));
      line(g, [[ax + dx, ay - 120], [ax + dx, ay + 120]], C.M, 4);
      line(g, [[ax - 120, ay - 6], [ax + 120, ay - 6]], C.M, 4);
    }
    // Aircraft symbol.
    g.fillStyle = '#000';
    g.strokeStyle = C.Y;
    g.lineWidth = 5;
    for (const sx of [-1, 1]) {
      g.beginPath();
      g.moveTo(ax + sx * 160, ay);
      g.lineTo(ax + sx * 80, ay);
      g.lineTo(ax + sx * 80, ay + 24);
      g.stroke();
    }
    g.fillRect(ax - 7, ay - 7, 14, 14);
    g.strokeRect(ax - 7, ay - 7, 14, 14);
  }

  // Speed scale (left).
  const tx = 40,
    tw = 120,
    top = 150,
    bot = 610,
    KPX = 4.4;
  g.save();
  g.fillStyle = C.GR;
  g.fillRect(tx, top, tw, bot - top);
  g.beginPath();
  g.rect(tx, top, tw, bot - top);
  g.clip();
  const ias = Math.max(30, f.ias);
  for (let sp = Math.floor((ias - 60) / 10) * 10; sp <= ias + 60; sp += 10) {
    if (sp < 30) continue;
    const y = ay - (sp - ias) * KPX;
    line(g, [[tx + tw - 16, y], [tx + tw, y]], C.W, 2);
    if (sp % 20 === 0) text(g, String(sp).padStart(3, '0'), tx + tw - 22, y, C.W, 22, 'right');
  }
  if ((f.onGround || f.agl < 400) && v.toSet) {
    text(g, 'V1', tx + 6, ay - (v.v1 - ias) * KPX, C.C, 18);
    text(g, 'VR', tx + 6, ay - (v.vr - ias) * KPX, C.C, 18);
  }
  if (!f.onGround && s.flaps > 0) {
    // VLS (amber strip).
    g.fillStyle = C.A;
    const yv = ay - (v.vls - ias) * KPX;
    if (yv < bot) g.fillRect(tx + tw - 5, yv, 5, bot - yv);
  }
  const tgt = a320SpeedTarget(s);
  const managed = s.fgc.spdManaged;
  const yt = ay - (tgt - ias) * KPX;
  g.fillStyle = managed ? C.M : C.C;
  g.beginPath();
  g.moveTo(tx + tw, yt);
  g.lineTo(tx + tw + 16, yt - 11);
  g.lineTo(tx + tw + 16, yt + 11);
  g.closePath();
  if (yt > top && yt < bot) g.fill();
  g.restore();
  if (yt <= top) text(g, String(Math.round(tgt)), tx + tw / 2, top - 18, managed ? C.M : C.C, 20, 'center');
  if (yt >= bot) text(g, String(Math.round(tgt)), tx + tw / 2, bot + 18, managed ? C.M : C.C, 20, 'center');
  line(g, [[tx - 6, ay], [tx + tw + 8, ay]], C.Y, 4);
  g.fillStyle = '#000';
  g.fillRect(tx + 4, ay - 20, 70, 40);
  text(g, String(Math.round(f.ias)).padStart(3, ' '), tx + 70, ay + 1, C.W, 26, 'right');

  // Right edge: altitude and vertical speed. (In the aircraft they are on the electromechanical
  // altimeter and VSI beside the EADI; this trainer shows them here as well.)
  const rx = 640;
  g.strokeStyle = C.D;
  g.lineWidth = 2;
  g.strokeRect(rx, ay - 70, 116, 140);
  text(g, 'ALT', rx + 58, ay - 50, C.D, 18, 'center');
  text(g, String(Math.round(f.alt / 20) * 20), rx + 108, ay - 18, C.W, 26, 'right');
  text(g, 'V/S', rx + 58, ay + 16, C.D, 18, 'center');
  text(g, `${f.vs >= 0 ? '+' : '-'}${String(Math.round(Math.abs(f.vs) / 50) * 50)}`, rx + 108, ay + 46, C.W, 22, 'right');
  text(g, String(s.fgc.altSel), rx + 58, ay - 96, s.fgc.vnav ? C.M : C.C, 22, 'center');
  const baro = s.fgc.baroStd ? 'STD' : usesInHg() ? s.fgc.baro.toFixed(2) : String(Math.round(s.fgc.baro * 33.8639));
  text(g, baro, rx + 58, ay + 96, C.C, 20, 'center');

  // Radio altitude and decision height.
  const dh = mcduOf(s.fms).dh;
  if (!f.onGround && f.agl < 2500) {
    const step = f.agl > 50 ? 10 : 1;
    text(g, String(Math.round(f.agl / step) * step), ax, 584, dh != null && f.agl < dh ? C.A : C.W, 30, 'center');
    if (dh != null) text(g, `DH ${dh}`, 600, 130, C.C, 18, 'right');
  }

  // ILS deviation (localizer at the bottom, glideslope at the right of the sphere).
  if (s.fgc.ls) {
    const il = ilsGeometry(s);
    const ok = il && il.freqOk && il.d < 30;
    for (const d of [-2, -1, 1, 2]) {
      g.strokeStyle = C.W;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(ax + d * 55, 640, 6, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(624, ay + d * 55, 6, 0, Math.PI * 2);
      g.stroke();
    }
    if (ok) {
      const dx = Math.max(-2.4, Math.min(2.4, -il.locDev)) * 55;
      const dy = Math.max(-2.4, Math.min(2.4, -il.gsDev)) * 55;
      g.fillStyle = C.M;
      for (const [px, py] of [[ax + dx, 640], [624, ay + dy]] as const) {
        g.beginPath();
        g.moveTo(px, py - 12);
        g.lineTo(px + 9, py);
        g.lineTo(px, py + 12);
        g.lineTo(px - 9, py);
        g.closePath();
        g.fill();
      }
      text(g, `${il.rw.ils!.ident}  ${s.fms.nav1}`, 40, 690, C.W, 20);
      text(g, `${il.d.toFixed(1)} NM`, 40, 716, C.W, 20);
    }
  }
  // Ground speed and the parking brake.
  text(g, `GS ${Math.round(f.gs)}`, 40, 126, C.W, 18);
  if (f.onGround && s.parkBrake) text(g, 'PARK BRK', 728, 740, C.A, 18, 'right');
}

// ───────────────────────────── left ECAM: warnings and memo ─────────────────────────────

export function drawEcamWarn(g: G, W: number, H: number, s: SimState) {
  square(g, W, H);
  const f = s.flight;
  const a = abSys(s);
  const lines: [string, string][] = [];
  // A failed T.O CONFIG test leaves its warning until CLR.
  if (a.ecam.masterCaution) lines.push(['T.O CONFIG', C.A]);
  const tq = f.onGround && s.eng.every((e) => e.running) && mcduOf(s.fms).phase !== 'DONE';
  if (tq) {
    const t = trpLimit(s);
    lines.push(['T.O MEMO', C.W]);
    lines.push([`AUTO BRK ${takeoffBrakeSet(s) ? 'MAX' : '.....MAX'}`, takeoffBrakeSet(s) ? C.G : C.C]);
    lines.push([`SIGNS ${s.lights.seatbelt ? 'ON' : '.....ON'}`, s.lights.seatbelt ? C.G : C.C]);
    lines.push([`SPLRS ${a.spoilers.arm ? 'ARM' : '.....ARM'}`, a.spoilers.arm ? C.G : C.C]);
    lines.push([`SLATS/FLAPS ${s.flaps >= 1 && s.flaps <= 3 ? 'T.O' : '.....T.O'}`, s.flaps >= 1 && s.flaps <= 3 ? C.G : C.C]);
    lines.push([`TRP ${t.mode === 'FLX' ? `FLX TO ${t.flex || '--'}` : t.mode === 'TO' ? 'TO' : '.....TO'}`, t.mode === 'TO' || t.mode === 'FLX' ? C.G : C.C]);
  } else if (!f.onGround && f.agl < 2000 && s.gear === 'DOWN') {
    lines.push(['LDG MEMO', C.W]);
    lines.push(['LDG GEAR DN', C.G]);
    lines.push([`SIGNS ${s.lights.seatbelt ? 'ON' : '.....ON'}`, s.lights.seatbelt ? C.G : C.C]);
    lines.push([`SPLRS ${a.spoilers.arm ? 'ARM' : '.....ARM'}`, a.spoilers.arm ? C.G : C.C]);
    lines.push([`SLATS/FLAPS ${s.flaps === 4 ? '30/40' : '.....30/40'}`, s.flaps === 4 ? C.G : C.C]);
  }
  // Engine start.
  const valve = a.engStart.valve ?? [];
  s.eng.forEach((e, i) => {
    if (valve[i]) lines.push([`ENG ${i + 1} START VALVE OPEN`, C.G]);
    else if (e.starting) lines.push([`ENG ${i + 1} START`, C.G]);
  });
  const memo: [string, string][] = [];
  if (a.apu.avail) memo.push(['APU AVAIL', C.G]);
  if (a.apu.bleed && a.apu.avail) memo.push(['APU BLEED', C.G]);
  if (s.lights.seatbelt) memo.push(['SEAT BELTS', C.G]);
  if (s.parkBrake && f.onGround) memo.push(['PARK BRK', C.G]);
  if (a.engStart.mode === 2) memo.push(['START SEL', C.G]);
  if (s.speedbrake) memo.push(['SPEED BRK', f.onGround ? C.A : C.G]);
  if (a.spoilers.arm && !tq) memo.push(['GND SPLRS ARMED', C.G]);
  if (a.adirs.align > 0 && a.adirs.align < 1) memo.push([`IRS IN ALIGN ${Math.ceil((1 - a.adirs.align) * 7)}`, C.G]);
  if (a.autobrake.setting && !f.onGround) memo.push([`AUTO BRK ${autoBrakeName(s)}`, C.G]);
  if (s.eng.some((e) => leverOf(s, s.eng.indexOf(e)) === REV) && f.onGround) memo.push(['REV', C.G]);
  if (s.eng.some((e) => e.running) && s.eng.some((e) => !e.running) && !s.eng.some((e) => e.starting) && f.onGround)
    memo.push(['ENG RUNNING ' + s.eng.map((e, i) => (e.running ? String(i + 1) : '')).join(''), C.G]);
  if (!lines.length && f.onGround) {
    text(g, 'MEMO', 384, 55, C.G, 30, 'center');
    line(g, [[345, 76], [423, 76]], C.G);
    if (a.elec.extOn) memo.unshift(['EXT PWR', C.G]);
    if (s.lights.nav) memo.push(['NAV LT', C.G]);
    if (s.sys.cabin?.noSmoking) memo.push(['NO SMOKING', C.G]);
    memo.forEach(([t, c], i) => text(g, t, 48, 118 + i * 38, c, 27));
    memo.length = 0;
  }
  lines.forEach(([t, c], i) => text(g, t, 40, 60 + i * 40, c, 26));
  memo.forEach(([t, c], i) => text(g, t, 420, 60 + i * 40, c, 24));
  // Status line at the bottom: total fuel and gross weight.
  line(g, [[20, 640], [V - 20, 640]], C.W, 2);
  text(g, 'FOB', 40, 680, C.W, 22);
  text(g, `${Math.round((f.fuelLb * KG) / 100) * 100} KG`, 340, 680, C.G, 24, 'right');
  const top = Math.max(...s.levers);
  const thr = top >= TOGA ? 'TO/GA' : top >= FLX ? 'FLX/MCT' : top > IDLE ? 'CL' : top < IDLE ? 'REV' : 'IDLE';
  text(g, 'THR LVR', 420, 680, C.W, 22);
  text(g, thr, 728, 680, C.G, 24, 'right');
  if (a.ecam.retarded && blink(s, 2)) text(g, 'RETARD', 384, 600, C.W, 30, 'center');
}

// ───────────────────────────── small LCDs ─────────────────────────────

function lcd(g: G, W: number, H: number) {
  g.fillStyle = LCD.bg;
  g.fillRect(0, 0, W, H);
}

/** Text centred in the cell (x0..x1, y0..y1) of a W × H canvas, given as fractions; size as a fraction of the cell height. */
function cell(g: G, W: number, H: number, t: string, x0: number, x1: number, y0: number, y1: number, size = 0.62, color = LCD.on) {
  const h = (y1 - y0) * H;
  g.font = `700 ${Math.round(h * size)}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(t, ((x0 + x1) / 2) * W, ((y0 + y1) / 2) * H);
}

/**
 * The FCU windows and the two EFIS-panel windows share one texture atlas in the model ($FCU). The
 * cockpit maps the atlas region u 0–0.8, v 0–0.2 onto this canvas; the windows are at these places.
 */
const FCU_BOX = { u: 0.8, v: 0.2 };
const FCU_WIN = {
  efisL: [0, 0.25, 0, 0.097],
  spd: [0.25, 0.5, 0, 0.097],
  alt: [0.501, 0.782, 0, 0.082],
  hdg: [0, 0.25, 0.097, 0.194],
  vs: [0.25, 0.5, 0.097, 0.194],
  efisR: [0.5, 0.75, 0.097, 0.195],
} as const;

export function drawFcuA310(g: G, W: number, H: number, s: SimState) {
  lcd(g, W, H);
  const put = (w: keyof typeof FCU_WIN, t: string, size = 0.62) => {
    const [u0, u1, v0, v1] = FCU_WIN[w];
    cell(g, W, H, t, u0 / FCU_BOX.u, u1 / FCU_BOX.u, v0 / FCU_BOX.v, v1 / FCU_BOX.v, size);
  };
  const fg = s.fgc;
  put('spd', fg.spdManaged ? '---' : String(fg.spd).padStart(3, '0'));
  put('hdg', String(fg.hdgBug % 360 || 360).padStart(3, '0'));
  put('alt', String(fg.altSel).padStart(5, '0'));
  put('vs', fg.vert === 'VS' ? `${fg.vsTarget >= 0 ? '+' : '-'}${String(Math.abs(fg.vsTarget)).padStart(4, '0')}` : '-----');
  const dh = mcduOf(s.fms).dh;
  const dhText = dh != null ? `DH ${dh}` : 'DH ---';
  put('efisL', dhText, 0.5);
  put('efisR', dhText, 0.5);
}

/**
 * Engine gauge counters ($ENG_P): one per gauge, N1 / EGT / N2 / FF from the top, engine 1 in the
 * left column (the cockpit stretches the cells' atlas region over the canvas).
 */
export function drawEngCounters(g: G, W: number, H: number, s: SimState) {
  lcd(g, W, H);
  s.eng.forEach((e, i) => {
    const x0 = i * 0.5;
    const on = e.n2 > 1;
    const ff = e.running ? 900 + (e.n1 - 19.5) * 75 : e.starting && e.n2 > 22 ? 300 : 0;
    const rows = [on ? e.n1.toFixed(1) : '0.0', String(Math.round(e.itt)), on ? e.n2.toFixed(1) : '0.0', String(Math.round(ff / 10) * 10)];
    rows.forEach((t, r) => cell(g, W, H, t, x0 + 0.02, x0 + 0.48, r * 0.25, r * 0.25 + 0.25, 0.72));
  });
}

/** Thrust rating panel: flexible temperature (top), the selected limit mode, its N1 limit (bottom). */
export function drawTrp(g: G, W: number, H: number, s: SimState) {
  lcd(g, W, H);
  const t = trpLimit(s);
  const rows = [0, 0.334, 0.666, 1];
  cell(g, W, H, t.flex ? `${t.flex}°` : '--°', 0, 0.76, rows[0], rows[1], 0.7);
  cell(g, W, H, t.mode === 'FLX' ? 'FLX TO' : t.mode === 'TO' ? 'TO/GA' : t.mode, 0, 1, rows[1], rows[2], 0.7);
  cell(g, W, H, t.n1.toFixed(1), 0, 1, rows[2], rows[3], 0.7);
}

/** Fuel quantity indicator: left and right wing (top), total (bottom), in kg. */
export function drawFuelLcd(g: G, W: number, H: number, s: SimState) {
  lcd(g, W, H);
  if (s.sys.cabin?.ann === 2) {
    cell(g, W, H, '88888', 0, 1, 0, 0.5, 0.7);
    for (let i = 0; i < 4; i++) cell(g, W, H, '8888', i / 4, (i + 1) / 4, 0.5, 1, 0.7);
    return;
  }
  const kg = s.flight.fuelLb * KG;
  const side = String(Math.round(kg / 2 / 10) * 10);
  cell(g, W, H, side, 0, 0.25, 0.5, 1, 0.7);
  cell(g, W, H, side, 0.25, 0.5, 0.5, 1, 0.7);
  cell(g, W, H, String(Math.round(kg / 10) * 10), 0, 1, 0, 0.5, 0.7);
}

/** IRS display: twelve character cells showing the present position. */
export function drawIrs(g: G, W: number, H: number, s: SimState) {
  lcd(g, W, H);
  const a = abSys(s).adirs;
  if (!a.modes.some((m) => m > 0)) return;
  const f = s.flight;
  const deg = (v: number, n: number) => {
    const d = Math.floor(Math.abs(v));
    return String(d).padStart(n, '0') + ((Math.abs(v) - d) * 60).toFixed(0).padStart(2, '0');
  };
  const str = `${f.lat >= 0 ? 'N' : 'S'}${deg(f.lat, 2)} ${f.lon >= 0 ? 'E' : 'W'}${deg(f.lon, 3)}`.padEnd(12, ' ');
  for (let i = 0; i < 12; i++) cell(g, W, H, str[i], i / 12, (i + 1) / 12, 0, 1, 0.8, a.align >= 1 ? LCD.on : C.D);
}
