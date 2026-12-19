/**
 * 2D drawing of the simulated Airbus displays (PFD, ND, E/WD, SD, ISIS, FCU and small LCDs) for the
 * A320 and the A380 (four engines on the E/WD and SD). A simplified look in the Airbus style, driven
 * by the trainer simulation — not a replica.
 * Square displays are drawn in a 768 × 768 virtual space and scaled to the canvas.
 */
import { bearingDeg, distanceNm, localEN, type Airport, navDataLabel } from '../../sim/navdb';
import { currentRoute } from '../../sim/route';
import { planLegs } from '../../fms/plan';
import { topOfDescent } from '../../fms/descent';
import { perfOf } from '../../fms/perf';
import { mcduOf } from './mcdu';
import { ilsGeometry, power, type SimState } from '../../sim/sim';
import { a320SpeedTarget, a320Vspeeds, ab, autoBrakeName, CL, FLX, IDLE, REV, takeoffBrakeSet, TOGA } from './sim';
import { abWeights } from './spec';
import { settingsOf } from '../../systems';
import { leverOf } from '../../sim/state';
import { abSys } from './sys';

type G = CanvasRenderingContext2D;
const FONT = '"Roboto Mono", "DejaVu Sans Mono", Consolas, "Courier New", monospace';
const C = { G: '#2bff3a', C: '#22d8ff', M: '#ff4cff', W: '#ffffff', Y: '#ffef3a', A: '#ffa31a', R: '#ff3030', D: '#8a939e', GR: '#30363f' };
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

/**
 * Clear and scale to the 768 × 768 drawing space. Portrait screens (the A380's) get the square
 * picture at the top at its true shape, with the spare space below it.
 */
function square(g: G, W: number, H: number) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  if (H > W * 1.15) g.scale(W / V, W / V);
  else g.scale(W / V, H / V);
}

const pad3 = (v: number) => String(Math.round(v) % 360 || 360).padStart(3, '0');
const flapLabel = (f: number) => ['0', '1', '2', '3', 'FULL'][f] ?? String(f);
const usesInHg = () => /^[KC]/.test(currentRoute().origin.ident);
const blink = (s: SimState, hz = 1) => Math.floor(s.t * hz * 2) % 2 === 0;

// ───────────────────────────── FMA ─────────────────────────────

export function fmaA320(s: SimState) {
  const g = s.fgc;
  const f = s.flight;
  const lv = Math.max(s.levers[0], s.levers[1]);
  const fd = g.fd || g.ap;
  // Column 1: thrust.
  let thr = '';
  let thrColor = C.G;
  let thrBox = false;
  if (lv === TOGA) [thr, thrColor, thrBox] = ['MAN TOGA', C.W, true];
  else if (lv >= FLX) [thr, thrColor, thrBox] = [f.onGround || g.vert === 'TO' ? `MAN FLX ${mcduOf(s.fms).flex ?? ''}` : 'MAN MCT', C.W, true];
  else if (g.athr === 'ACTIVE') {
    const climbing = (g.vert === 'FLC' && g.altSel > f.alt + 100) || g.vert === 'TO';
    const desc = (g.vert === 'FLC' && g.altSel < f.alt - 100) || g.vert === 'VPTH';
    // Levers below CL: they limit the thrust.
    thr = lv < CL && !desc ? 'THR LVR' : climbing ? 'THR CLB' : desc ? 'THR IDLE' : 'SPEED';
  }
  const lvrClb = !f.onGround && f.agl > 1300 && ((g.athr === 'ARMED' && lv > CL) || (g.athr === 'ACTIVE' && lv < CL));
  // Column 2: vertical.
  let vert = '';
  if (fd) {
    if (g.vert === 'TO') vert = 'SRS';
    else if (g.vert === 'FLC') vert = g.altSel >= f.alt ? (g.vertManaged ? 'CLB' : 'OP CLB') : g.vertManaged ? 'DES' : 'OP DES';
    else if (g.vert === 'ALTS') vert = 'ALT*';
    else if (g.vert === 'ALT') vert = s.fms.crzAlt && Math.abs(f.alt - s.fms.crzAlt) < 100 ? 'ALT CRZ' : 'ALT';
    else if (g.vert === 'VPTH') vert = 'DES';
    else if (g.vert === 'VS') vert = `V/S ${g.vsTarget >= 0 ? '+' : ''}${g.vsTarget}`;
    else if (g.vert === 'GS') vert = g.gsCapAt >= 0 ? 'G/S*' : 'G/S';
  }
  const vertArmed = fd
    ? [g.vertArmed.includes('ALTS') ? 'ALT' : '', g.vnav && g.vert === 'ALT' && g.vertArmed.includes('VPTH') ? 'DES' : '', g.vertArmed.includes('GS') ? 'G/S' : '']
        .filter(Boolean)
        .join(' ')
    : '';
  // Column 3: lateral.
  let lat = '';
  if (fd) lat = g.lat === 'TO' ? 'RWY' : g.lat === 'ROL' ? '' : g.lat === 'NAV' ? 'NAV' : g.lat === 'HDG' ? 'HDG' : g.lat === 'LOC' ? (g.locCapAt >= 0 ? 'LOC*' : 'LOC') : '';
  const latArmed = fd ? (g.latArmed ?? '') : '';
  const app = g.appr && fd ? 'CAT 1' : '';
  const ap = g.ap ? 'AP1' : '';
  const fds = g.fd ? '1 FD 2' : '';
  const athr = g.athr !== 'OFF' ? 'A/THR' : '';
  return { thr, thrColor, thrBox, lvrClb, vert, vertArmed, lat, latArmed, app, ap, fds, athr, athrActive: g.athr === 'ACTIVE' };
}

// ───────────────────────────── PFD ─────────────────────────────

export function drawAbPfd(g: G, W: number, H: number, s: SimState) {
  square(g, W, H);
  const f = s.flight;
  const aligned = ab.irsAligned(s);
  const v = a320Vspeeds(s);

  // FMA.
  const m = fmaA320(s);
  const colX = [0, 150, 300, 450, 590, V];
  for (let i = 1; i < 5; i++) line(g, [[colX[i], 8], [colX[i], 100]], C.D, 2);
  const cx = (i: number) => (colX[i] + colX[i + 1]) / 2;
  if (m.thr) {
    text(g, m.thr, cx(0), 30, m.thrColor, 22, 'center');
    if (m.thrBox) {
      g.strokeStyle = C.W;
      g.strokeRect(cx(0) - 70, 14, 140, 32);
    }
  }
  if (m.lvrClb && blink(s)) text(g, 'LVR CLB', cx(0), 72, C.W, 22, 'center');
  text(g, m.vert, cx(1), 30, C.G, 24, 'center');
  text(g, m.vertArmed, cx(1), 66, C.C, 22, 'center');
  text(g, m.lat, cx(2), 30, C.G, 24, 'center');
  text(g, m.latArmed, cx(2), 66, C.C, 22, 'center');
  text(g, m.app, cx(3), 30, C.W, 22, 'center');
  text(g, m.ap, cx(4), 24, C.W, 22, 'center');
  text(g, m.fds, cx(4), 52, C.W, 22, 'center');
  text(g, m.athr, cx(4), 80, m.athrActive ? C.W : C.C, 22, 'center');

  // Attitude.
  const ax = 384,
    ay = 330,
    PX = 8;
  if (!aligned) {
    text(g, 'ATT', ax, ay, C.R, 40, 'center');
  } else {
    g.save();
    g.beginPath();
    const widebody = s.aircraft === 'a380';
    if (widebody) g.roundRect(202, 140, 364, 380, 136);
    else g.rect(190, 130, 390, 400);
    g.clip();
    g.translate(ax, ay);
    g.rotate(rad(-f.roll));
    const off = f.pitch * PX;
    g.fillStyle = widebody ? '#205da9' : '#2b8cf2';
    g.fillRect(-600, -900 + off, 1200, 900);
    g.fillStyle = widebody ? '#55252b' : '#8b5a2b';
    g.fillRect(-600, off, 1200, 900);
    line(g, [[-600, off], [600, off]], C.W, 3);
    for (let p = -30; p <= 30; p += 2.5) {
      if (p === 0) continue;
      const y = off - p * PX;
      const w = p % 10 === 0 ? 60 : p % 5 === 0 ? 34 : 14;
      line(g, [[-w, y], [w, y]], C.W, 2);
      if (p % 10 === 0) {
        text(g, String(Math.abs(p)), -w - 22, y, C.W, 18, 'center');
        text(g, String(Math.abs(p)), w + 22, y, C.W, 18, 'center');
      }
    }
    g.restore();
    // Roll scale.
    g.save();
    g.translate(ax, ay);
    for (const a of [-45, -30, -20, -10, 0, 10, 20, 30, 45]) {
      const r1 = 180,
        r2 = a % 30 === 0 || a === 0 ? 200 : 192;
      line(g, [[r1 * Math.sin(rad(a)), -r1 * Math.cos(rad(a))], [r2 * Math.sin(rad(a)), -r2 * Math.cos(rad(a))]], C.W, 3);
    }
    g.fillStyle = C.Y;
    g.beginPath();
    g.moveTo(0, -180);
    g.lineTo(-10, -198);
    g.lineTo(10, -198);
    g.closePath();
    g.fill();
    g.rotate(rad(-f.roll));
    g.beginPath();
    g.moveTo(0, -176);
    g.lineTo(-12, -156);
    g.lineTo(12, -156);
    g.closePath();
    g.fill();
    g.restore();
    // FD bars (green).
    if (s.fgc.fd && !f.onGround) {
      const dxHdg = Math.max(-80, Math.min(80, -f.roll * 2));
      line(g, [[ax + dxHdg, ay - 110], [ax + dxHdg, ay + 110]], C.G, 4);
      line(g, [[ax - 110, ay - 6], [ax + 110, ay - 6]], C.G, 4);
    }
    // Aircraft symbol.
    g.fillStyle = '#000';
    g.strokeStyle = C.Y;
    g.lineWidth = 4;
    for (const sx of [-1, 1]) {
      g.beginPath();
      g.moveTo(ax + sx * 150, ay);
      g.lineTo(ax + sx * 70, ay);
      g.lineTo(ax + sx * 70, ay + 22);
      g.stroke();
    }
    g.fillRect(ax - 6, ay - 6, 12, 12);
    g.strokeRect(ax - 6, ay - 6, 12, 12);
  }

  // Speed tape.
  const tx = 40,
    tw = 110,
    top = 130,
    bot = 530,
    KPX = 4.6;
  g.save();
  g.fillStyle = C.GR;
  g.fillRect(tx, top, tw, bot - top);
  g.beginPath();
  g.rect(tx, top, tw, bot - top);
  g.clip();
  const ias = Math.max(30, f.ias);
  for (let sp = Math.floor((ias - 50) / 10) * 10; sp <= ias + 50; sp += 10) {
    if (sp < 30) continue;
    const y = ay - (sp - ias) * KPX;
    line(g, [[tx + tw - 16, y], [tx + tw, y]], C.W, 2);
    if (sp % 20 === 0) text(g, String(sp).padStart(3, '0'), tx + tw - 22, y, C.W, 22, 'right');
  }
  // Characteristic speeds.
  if (f.onGround || f.agl < 400) {
    if (v.toSet) text(g, '1', tx + tw - 6, ay - (v.v1 - ias) * KPX, C.C, 20, 'right');
  }
  if (!f.onGround) {
    const marks: [string, number][] = [];
    if (s.flaps === 1) marks.push(['S', v.s]);
    if (s.flaps >= 2) marks.push(['F', v.f]);
    if (s.flaps === 0) marks.push(['o', v.o]);
    for (const [l, sp] of marks) text(g, l, tx + tw - 6, ay - (sp - ias) * KPX, C.G, 20, 'right');
    // VLS (amber strip).
    g.fillStyle = C.A;
    const yv = ay - (v.vapp - 5 - ias) * KPX;
    if (s.flaps > 0 && yv < bot) g.fillRect(tx + tw - 4, yv, 4, bot - yv);
  }
  // Speed target.
  const tgt = a320SpeedTarget(s);
  const managed = s.fgc.spdManaged;
  const yt = ay - (tgt - ias) * KPX;
  g.fillStyle = managed ? C.M : C.C;
  g.beginPath();
  g.moveTo(tx + tw, yt);
  g.lineTo(tx + tw + 14, yt - 10);
  g.lineTo(tx + tw + 14, yt + 10);
  g.closePath();
  if (yt > top && yt < bot) g.fill();
  g.restore();
  if (yt <= top) text(g, String(Math.round(tgt)), tx + tw / 2, top - 16, managed ? C.M : C.C, 20, 'center');
  if (yt >= bot) text(g, String(Math.round(tgt)), tx + tw / 2, bot + 16, managed ? C.M : C.C, 20, 'center');
  // Speed reference line.
  line(g, [[tx - 6, ay], [tx + tw + 8, ay]], C.Y, 4);
  if (s.fgc.vert === 'TO' && mcduOf(s.fms).v2) text(g, String(v.v2), tx + tw / 2, bot + 16, C.C, 20, 'center');

  // Altitude tape.
  const lx = 600,
    lw = 100,
    APX = 0.4;
  g.save();
  g.fillStyle = C.GR;
  g.fillRect(lx, top, lw, bot - top);
  g.beginPath();
  g.rect(lx, top, lw, bot - top);
  g.clip();
  for (let a = Math.floor((f.alt - 600) / 100) * 100; a <= f.alt + 600; a += 100) {
    const y = ay - (a - f.alt) * APX;
    line(g, [[lx, y], [lx + (a % 500 === 0 ? 16 : 9), y]], C.W, 2);
    if (a % 500 === 0) text(g, String(Math.round(a / 100)).padStart(3, '0'), lx + lw - 8, y, C.W, 20, 'right');
  }
  const ys = ay - (s.fgc.altSel - f.alt) * APX;
  const altManaged = s.fgc.vnav;
  g.strokeStyle = altManaged ? C.M : C.C;
  g.lineWidth = 3;
  g.strokeRect(lx + 2, ys - 22, 26, 44);
  g.restore();
  if (ys < top) text(g, String(s.fgc.altSel), lx + lw / 2, top - 16, altManaged ? C.M : C.C, 20, 'center');
  if (ys > bot) text(g, String(s.fgc.altSel), lx + lw / 2, bot + 16, altManaged ? C.M : C.C, 20, 'center');
  g.fillStyle = '#000';
  g.fillRect(lx - 4, ay - 24, lw + 8, 48);
  g.strokeStyle = C.Y;
  g.lineWidth = 3;
  g.strokeRect(lx - 4, ay - 24, lw + 8, 48);
  text(g, String(Math.round(f.alt / 20) * 20).padStart(5, ' '), lx + lw - 2, ay + 1, C.G, 28, 'right');
  // Baro.
  const baro = s.fgc.baroStd ? 'STD' : usesInHg() ? `QNH ${s.fgc.baro.toFixed(2)}` : `QNH ${Math.round(s.fgc.baro * 33.8639)}`;
  text(g, baro, lx + lw / 2, bot + 50, C.C, 20, 'center');
  // VSI.
  const vx = 712;
  g.fillStyle = C.GR;
  g.beginPath();
  g.moveTo(vx, top + 40);
  g.lineTo(vx + 40, top + 80);
  g.lineTo(vx + 40, bot - 80);
  g.lineTo(vx, bot - 40);
  g.closePath();
  g.fill();
  const vsy = ay - Math.sign(f.vs) * Math.min(160, Math.sqrt(Math.abs(f.vs)) * 3.6);
  line(g, [[vx + 50, ay], [vx + 6, vsy]], Math.abs(f.vs) > 6000 ? C.A : C.G, 4);
  if (Math.abs(f.vs) > 200) text(g, String(Math.round(Math.abs(f.vs) / 100)), vx + 22, f.vs > 0 ? top + 24 : bot - 24, C.G, 18, 'center');

  // Radio altitude.
  if (!f.onGround && f.agl < 2500) text(g, String(Math.round(f.agl / (f.agl > 50 ? 10 : 1)) * (f.agl > 50 ? 10 : 1)), ax, 510, f.agl < (mcduOf(s.fms).dh ?? 0) ? C.A : C.G, 28, 'center');
  if (!f.onGround && mcduOf(s.fms).dh != null && f.agl < 2500) text(g, `DH${mcduOf(s.fms).dh}`, 560, 150, C.C, 18, 'right');

  // ILS deviation scales (LS pushbutton).
  if (s.fgc.ls) {
    const il = ilsGeometry(s);
    const ok = il && il.freqOk && il.d < 30;
    for (const d of [-2, -1, 1, 2]) {
      g.strokeStyle = C.W;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(ax + d * 50, 552, 6, 0, Math.PI * 2);
      g.stroke();
      g.beginPath();
      g.arc(578, ay + d * 50, 6, 0, Math.PI * 2);
      g.stroke();
    }
    if (ok) {
      const dx = Math.max(-2.4, Math.min(2.4, -il.locDev)) * 50;
      const dy = Math.max(-2.4, Math.min(2.4, -il.gsDev)) * 50;
      g.fillStyle = C.M;
      for (const [px, py] of [[ax + dx, 552], [578, ay + dy]] as const) {
        g.beginPath();
        g.moveTo(px, py - 12);
        g.lineTo(px + 9, py);
        g.lineTo(px, py + 12);
        g.lineTo(px - 9, py);
        g.closePath();
        g.fill();
      }
      text(g, il.rw.ils!.ident, 40, 600, C.M, 20);
      text(g, s.fms.nav1, 40, 624, C.M, 20);
      text(g, `${il.d.toFixed(1)}NM`, 40, 648, C.M, 20);
    }
  }

  // Heading tape.
  const portrait = s.aircraft === 'a380';
  const hy = portrait ? 711 : 600;
  g.save();
  g.fillStyle = C.GR;
  g.fillRect(190, hy, 390, 56);
  if (portrait) {
    g.strokeStyle = C.W;
    g.lineWidth = 2;
    g.strokeRect(190, hy, 390, 56);
    if (aligned) text(g, pad3(s.fgc.hdgBug), 578, hy - 13, C.C, 19, 'right');
  }
  g.beginPath();
  g.rect(190, hy, 390, 56);
  g.clip();
  if (aligned)
    for (let h = Math.floor((f.hdg - 25) / 5) * 5; h <= f.hdg + 25; h += 5) {
      const x = ax + (h - f.hdg) * 7.6;
      line(g, [[x, hy], [x, hy + (h % 10 === 0 ? 16 : 9)]], C.W, 2);
      if (h % 10 === 0) text(g, String(((h % 360) + 360) % 360 / 10), x, hy + 34, C.W, 20, 'center');
    }
  if (s.fgc.lat === 'HDG' || !s.fgc.ap) {
    const bx = ax + ((((s.fgc.hdgBug - f.hdg + 540) % 360) - 180) * 7.6);
    g.fillStyle = C.C;
    g.beginPath();
    g.moveTo(bx, hy + 2);
    g.lineTo(bx - 8, hy + 18);
    g.lineTo(bx + 8, hy + 18);
    g.closePath();
    g.fill();
  }
  g.restore();
  line(g, [[ax, hy - 12], [ax, hy + 20]], C.Y, 4);
  if (!aligned) text(g, 'HDG', ax, hy + 28, C.R, 30, 'center');
  if (s.fgc.ap && s.fgc.apDiscAt > s.t - 0.1) void 0;
  if (portrait && aligned) {
    line(g, [[ax, hy + 10], [ax + 9, hy + 20], [ax, hy + 30], [ax - 9, hy + 20], [ax, hy + 10]], C.G, 3);
  }
  if (!portrait && f.onGround && s.parkBrake) text(g, 'PARK BRK', 40, 740, C.A, 18);
}

// ───────────────────────────── ND ─────────────────────────────

export function drawAbNd(g: G, W: number, H: number, s: SimState, fo = false) {
  square(g, W, H);
  const f = s.flight;
  const mode = abSys(s).map.format;
  const range = abSys(s).map.range;
  const aligned = ab.irsAligned(s);
  const legs = planLegs(s.fms.act);
  const toIdx = Math.max(s.fms.activeLeg, legs.length > 1 ? 1 : 0);
  const to = legs[toIdx];
  // Header.
  text(g, `GS${String(Math.round(f.gs)).padStart(4, ' ')}`, 16, 24, C.W, 20);
  text(g, `TAS${String(Math.round(f.onGround ? 0 : f.ias * (1 + f.alt / 50000))).padStart(4, ' ')}`, 140, 24, C.W, 20);
  if (to && aligned) {
    text(g, to.ident, V - 16, 24, C.W, 22, 'right');
    text(g, `${pad3(bearingDeg(f, to))}°`, V - 16, 50, C.G, 20, 'right');
    text(g, `${distanceNm(f, to).toFixed(1)} NM`, V - 16, 76, C.G, 20, 'right');
  }
  // The mode names come from the map settings (the A310's EHSI: ROSE, ARC, MAP, PLAN; MAP is drawn as ARC).
  const modeName = (settingsOf(s, 'map')?.formats ?? ['LS', 'VOR', 'NAV', 'ARC', 'PLAN'])[mode] ?? '';
  if (!aligned) {
    text(g, 'MAP NOT AVAIL', 384, 384, C.R, 28, 'center');
    text(g, 'HDG', 384, 120, C.R, 30, 'center');
    return;
  }
  const arc = modeName === 'ARC' || modeName === 'MAP';
  const plan = modeName === 'PLAN';
  const ox = 384,
    oy = arc ? 640 : 400,
    rpx = arc ? 520 : 250;
  const north = plan ? 0 : f.hdg;
  const centre = plan ? (to ?? f) : f;
  const scale = rpx / (arc ? range : range / 2);
  const toXY = (p: { lat: number; lon: number }) => {
    const { e, n } = localEN(centre, p);
    const a = rad(north); // heading-up: a fix at bearing b is drawn at (b − heading)
    const ex = (e / 1852) * scale,
      ny = (n / 1852) * scale;
    return { x: ox + ex * Math.cos(a) - ny * Math.sin(a), y: oy - (ex * Math.sin(a) + ny * Math.cos(a)) };
  };
  g.save();
  g.beginPath();
  g.rect(0, 96, V, V - 150);
  g.clip();
  // Compass.
  g.strokeStyle = C.W;
  g.lineWidth = 2;
  g.beginPath();
  if (arc) g.arc(ox, oy, rpx, Math.PI * 1.17, Math.PI * 1.83);
  else g.arc(ox, oy, rpx, 0, Math.PI * 2);
  g.stroke();
  if (!plan) {
    for (let a = 0; a < 360; a += 5) {
      const rel = rad(a - f.hdg);
      if (arc && Math.abs(((a - f.hdg + 540) % 360) - 180) > 58) continue;
      const l = a % 10 === 0 ? 16 : 8;
      const x1 = ox + Math.sin(rel) * rpx,
        y1 = oy - Math.cos(rel) * rpx;
      const x2 = ox + Math.sin(rel) * (rpx - l),
        y2 = oy - Math.cos(rel) * (rpx - l);
      line(g, [[x1, y1], [x2, y2]], C.W, 2);
      if (a % (s.aircraft === 'a380' && arc ? 10 : 30) === 0) text(g, String(a / 10), ox + Math.sin(rel) * (rpx - 34), oy - Math.cos(rel) * (rpx - 34), C.W, 20, 'center');
    }
    // A380 ARC shows quarter-range intervals.
    const quarters = s.aircraft === 'a380' && arc;
    g.strokeStyle = C.W;
    g.setLineDash(quarters ? [12, 8] : [4, 10]);
    for (const part of quarters ? [0.25, 0.5, 0.75] : [0.5]) {
      const radius = rpx * part;
      g.beginPath();
      if (arc) g.arc(ox, oy, radius, Math.PI * 1.17, Math.PI * 1.83);
      else g.arc(ox, oy, radius, 0, Math.PI * 2);
      g.stroke();
      text(g, String((arc ? range : range / 2) * part), ox - radius * 0.76, oy - radius * 0.66, C.C, 18, 'center');
    }
    g.setLineDash([]);
  }
  // Airports of the route.
  const r = currentRoute();
  for (const a of [r.origin, r.dest] as Airport[]) {
    const p = toXY(a);
    g.strokeStyle = C.M;
    g.lineWidth = 2;
    g.strokeRect(p.x - 7, p.y - 7, 14, 14);
    text(g, a.ident, p.x + 12, p.y + 14, C.W, 18);
  }
  // Flight plan: green, active leg white, temporary yellow.
  const direct = s.fms.direct && s.fms.direct.ident === to?.ident ? s.fms.direct : null;
  const drawPlan = (ls: typeof legs, color: string, activeIdx: number | null, dashed = false) => {
    g.setLineDash(dashed ? [10, 8] : []);
    for (let i = 1; i < ls.length; i++) {
      const a = toXY(activeIdx === i && direct ? direct : ls[i - 1]),
        b = toXY(ls[i]);
      line(g, [[a.x, a.y], [b.x, b.y]], activeIdx === i ? C.W : color, 3);
    }
    g.setLineDash([]);
    for (const [i, l] of ls.entries()) {
      const p = toXY(l);
      const c = activeIdx === i ? C.W : color;
      g.strokeStyle = c;
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(p.x, p.y - 8);
      g.lineTo(p.x + 8, p.y);
      g.lineTo(p.x, p.y + 8);
      g.lineTo(p.x - 8, p.y);
      g.closePath();
      g.stroke();
      text(g, l.ident, p.x + 12, p.y - 12, c, 18);
      if (l.alt && !dashed) text(g, `${l.alt.kind === 'A' ? '+' : l.alt.kind === 'B' ? '-' : ''}${l.alt.ft}`, p.x + 12, p.y + 10, C.M, 15);
    }
  };
  if (s.fms.mod) drawPlan(planLegs(s.fms.mod), C.Y, null, true);
  drawPlan(legs, C.G, f.onGround ? null : toIdx);
  // Top of descent: the level-then-down arrow on the track, magenta with managed descent armed.
  const tod = topOfDescent(s.fms, f, legs);
  if (tod) {
    const p = toXY(tod);
    const c = s.fgc.vnav ? C.M : C.W;
    line(g, [[p.x - 22, p.y - 10], [p.x - 4, p.y - 10], [p.x + 7, p.y + 3]], c, 3);
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(p.x + 13, p.y + 10);
    g.lineTo(p.x + 1, p.y + 5);
    g.lineTo(p.x + 9, p.y - 2);
    g.closePath();
    g.fill();
    text(g, 'T/D', p.x + 16, p.y - 12, c, 16);
  }
  // ILS course in LS mode / approach.
  const il = ilsGeometry(s);
  if (il && (modeName === 'LS' || s.fgc.appr || s.fgc.ls)) {
    const thr = toXY(il.rw);
    const back = toXY({ lat: il.rw.lat - Math.cos(rad(il.course)) * 0.25, lon: il.rw.lon - (Math.sin(rad(il.course)) * 0.25) / Math.cos(rad(il.rw.lat)) });
    g.setLineDash([12, 8]);
    line(g, [[thr.x, thr.y], [back.x, back.y]], C.M, 2);
    g.setLineDash([]);
  }
  g.restore();
  // Own aircraft.
  const sym = plan ? toXY(f) : { x: ox, y: oy };
  g.save();
  g.translate(sym.x, sym.y);
  if (plan) g.rotate(rad(f.hdg));
  g.strokeStyle = C.Y;
  g.lineWidth = 4;
  line(g, [[0, -26], [0, 26]], C.Y, 4);
  line(g, [[-22, -6], [22, -6]], C.Y, 4);
  line(g, [[-9, 18], [9, 18]], C.Y, 4);
  g.restore();
  if (!plan) {
    line(g, [[ox, oy - rpx - 14], [ox, oy - rpx + 4]], C.Y, 4);
    // Heading bug.
    if (s.fgc.lat === 'HDG') {
      const rel = rad(s.fgc.hdgBug - f.hdg);
      g.fillStyle = C.C;
      g.beginPath();
      g.arc(ox + Math.sin(rel) * (rpx + 8), oy - Math.cos(rel) * (rpx + 8), 7, 0, Math.PI * 2);
      g.fill();
    }
  }
  // Footer.
  text(g, modeName, 16, V - 30, C.W, 18);
  if (s.fgc.ls || modeName === 'LS') text(g, `ILS1 ${s.fms.nav1}`, V - 16, V - 30, C.M, 18, 'right');
  text(g, navDataLabel(), 384, V - 30, C.Y, 14, 'center');
  void fo;
}

// ───────────────────────────── E/WD ─────────────────────────────

function dial(g: G, x: number, y: number, r: number, frac: number, value: string, color = C.G, sub = '') {
  g.strokeStyle = C.W;
  g.lineWidth = 3;
  g.beginPath();
  g.arc(x, y, r, Math.PI * 0.9, Math.PI * 2.05);
  g.stroke();
  // red zone
  g.strokeStyle = C.R;
  g.lineWidth = 5;
  g.beginPath();
  g.arc(x, y, r, Math.PI * 1.97, Math.PI * 2.05);
  g.stroke();
  const a = Math.PI * (0.9 + 1.15 * Math.max(0, Math.min(1, frac)));
  line(g, [[x, y], [x + Math.cos(a) * (r + 6), y + Math.sin(a) * (r + 6)]], color, 4);
  g.fillStyle = '#000';
  g.fillRect(x + 4, y + 2, 92, 38);
  g.strokeStyle = C.D;
  g.lineWidth = 2;
  g.strokeRect(x + 4, y + 2, 92, 38);
  text(g, value, x + 92, y + 22, color, 28, 'right');
  if (sub) text(g, sub, x + 92, y + 52, C.C, 16, 'right');
}

export function drawEwd(g: G, W: number, H: number, s: SimState) {
  square(g, W, H);
  const f = s.flight;
  // Thrust limit (top right; top centre with four engines).
  // On the ground the limit is the takeoff one: FLX when a flex temperature is entered, else TOGA.
  const top = Math.max(...s.levers);
  const four = s.eng.length === 4;
  const limit = f.onGround
    ? top < TOGA && mcduOf(s.fms).flex != null ? `FLX ${mcduOf(s.fms).flex}` : 'TOGA'
    : top >= TOGA ? 'TOGA' : top === FLX ? 'MCT' : 'CLB';
  const limN1 = limit === 'TOGA' ? 95 : limit.startsWith('FLX') || limit === 'MCT' ? 88.5 : 86.2;
  if (four) {
    text(g, limit, 330, 28, C.C, 24, 'center');
    text(g, `${limN1.toFixed(1)}%`, 440, 28, C.G, 22, 'center');
  } else {
    text(g, limit, 640, 34, C.C, 26, 'center');
    text(g, `${limN1.toFixed(1)}%`, 640, 66, C.G, 24, 'center');
  }
  // N1 and EGT dials (one column per engine; the A380's four in a row).
  const L = four
    ? { xs: [95, 265, 455, 625], lx: 370, yN1: 105, rN1: 55, yEgt: 245, rEgt: 42, yN2: 330, yFF: 372 }
    : { xs: [150, 400], lx: 275, yN1: 120, rN1: 80, yEgt: 300, rEgt: 58, yN2: 410, yFF: 456 };
  s.eng.forEach((e, i) => {
    const x = L.xs[i];
    const on = e.n2 > 1;
    dial(g, x, L.yN1, L.rN1, e.n1 / 110, on ? e.n1.toFixed(1) : 'XX', on ? C.G : C.A, leverOf(s, i) === REV && f.onGround ? 'REV' : '');
    dial(g, x, L.yEgt, L.rEgt, (e.itt - 0) / 1100, on ? String(Math.round(e.itt)) : 'XX', on ? C.G : C.A);
    text(g, on ? e.n2.toFixed(1) : 'XX', x + 60, L.yN2, on ? C.G : C.A, 28, 'right');
    const ffKgH = (e.running ? (300 + (e.n1 - 19.5) * 38) : e.starting && e.n2 > 22 ? 180 : 0) * (four ? 2.6 : 1);
    text(g, String(Math.round(ffKgH / 20) * 20), x + 60, L.yFF, C.G, 28, 'right');
    if (e.starting) text(g, e.ign ? 'A' : '', x - 50, L.yN2, C.G, 22);
  });
  text(g, four ? 'THR' : 'N1', L.lx, L.yN1 + 20, C.W, 22, 'center');
  text(g, '%', L.lx, L.yN1 + 46, C.C, 18, 'center');
  text(g, 'EGT', L.lx, L.yEgt, C.W, 22, 'center');
  text(g, '°C', L.lx, L.yEgt + 26, C.C, 18, 'center');
  text(g, 'N2', L.lx, L.yN2, C.W, 22, 'center');
  text(g, 'FF', L.lx, L.yFF, C.W, 22, 'center');
  text(g, 'KG/H', L.lx, L.yFF + 24, C.C, 16, 'center');
  // FOB and flaps.
  const fobY = four ? 450 : 130;
  const fy = four ? 230 : 0;
  text(g, 'FOB :', four ? 30 : 520, fobY, C.W, 22);
  text(g, `${Math.round((f.fuelLb * KG) / 10) * 10} KG`, four ? 300 : 750, fobY, C.G, 24, 'right');
  text(g, 'S', 540, 200 + fy, C.W, 22, 'center');
  text(g, 'F', 730, 200 + fy, C.W, 22, 'center');
  const slat = [0, 0.5, 0.75, 0.75, 1][s.flaps] ?? 0;
  const flap = [0, 0.25, 0.5, 0.75, 1][s.flaps] ?? 0;
  line(g, [[600, 210 + fy], [600 - slat * 60, 210 + fy + slat * 24]], C.G, 6);
  line(g, [[660, 210 + fy], [660 + flap * 70, 210 + fy + flap * 28]], C.G, 6);
  if (s.flaps) text(g, s.flaps === 1 && !f.onGround && f.ias > 210 ? '1' : s.flaps === 1 ? '1+F' : flapLabel(s.flaps), 630, 262 + fy, C.G, 24, 'center');
  // Memo area.
  line(g, [[16, 520], [V - 16, 520]], C.W, 2);
  line(g, [[480, 530], [480, V - 16]], C.W, 2);
  const left: [string, string][] = [];
  const right: [string, string][] = [];
  const tq = f.onGround && s.eng.every((e) => e.running) && mcduOf(s.fms).phase !== 'DONE';
  if (tq) {
    left.push(['T.O', C.W]);
    const tob = settingsOf(s, 'autobrake')?.rtoButton ? 'RTO' : 'MAX';
    left.push([`AUTO BRK ${takeoffBrakeSet(s) ? tob : '....' + tob}`, takeoffBrakeSet(s) ? C.G : C.C]);
    left.push([`SIGNS ${s.lights.seatbelt ? 'ON' : '.....ON'}`, s.lights.seatbelt ? C.G : C.C]);
    left.push([`SPLRS ${abSys(s).spoilers.arm ? 'ARM' : '.....ARM'}`, abSys(s).spoilers.arm ? C.G : C.C]);
    left.push([`FLAPS ${s.flaps >= 1 && s.flaps <= 3 ? 'T.O' : '.....T.O'}`, s.flaps >= 1 && s.flaps <= 3 ? C.G : C.C]);
  } else if (!f.onGround && f.agl < 2000 && s.gear === 'DOWN') {
    left.push(['LDG', C.W]);
    left.push([`LDG GEAR ${s.gear === 'DOWN' ? 'DN' : '....DN'}`, C.G]);
    left.push([`SIGNS ${s.lights.seatbelt ? 'ON' : '.....ON'}`, s.lights.seatbelt ? C.G : C.C]);
    left.push([`SPLRS ${abSys(s).spoilers.arm ? 'ARM' : '.....ARM'}`, abSys(s).spoilers.arm ? C.G : C.C]);
    left.push([`FLAPS ${s.flaps === 4 ? 'FULL' : '.....FULL'}`, s.flaps === 4 ? C.G : C.C]);
  }
  if (abSys(s).apu.avail) right.push(['APU AVAIL', C.G]);
  if (abSys(s).apu.bleed && abSys(s).apu.avail) right.push(['APU BLEED', C.G]);
  if (s.lights.seatbelt) right.push(['SEAT BELTS', C.G]);
  if (s.parkBrake && f.onGround) right.push(['PARK BRK', C.G]);
  if (s.eng.some((e) => e.ign) || abSys(s).engStart.mode === 2) right.push(['IGNITION', C.G]);
  if (s.speedbrake) right.push(['SPEED BRK', f.onGround ? C.A : C.G]);
  if (abSys(s).spoilers.arm && !tq) right.push(['GND SPLRS ARMED', C.G]);
  if (abSys(s).adirs.align > 0 && abSys(s).adirs.align < 1) right.push([`IR IN ALIGN ${Math.ceil((1 - abSys(s).adirs.align) * 7)} MN`, C.G]);
  if (abSys(s).autobrake.setting && !f.onGround) right.push([`AUTO BRK ${autoBrakeName(s)}`, C.G]);
  if (abSys(s).ecam.retarded && blink(s, 2)) right.push(['RETARD', C.W]);
  left.forEach(([t, c], i) => text(g, t, 30, 556 + i * 34, c, 22));
  right.forEach(([t, c], i) => text(g, t, 500, 556 + i * 34, c, 22));
}

// ───────────────────────────── SD ─────────────────────────────

export function drawSd(g: G, W: number, H: number, s: SimState) {
  square(g, W, H);
  const f = s.flight;
  const page = abSys(s).ecam.page;
  const title = (t: string) => {
    text(g, t, 24, 30, C.W, 28);
    line(g, [[24, 48], [24 + t.length * 17, 48]], C.W, 2);
  };
  const box2 = (x: number, y: number, w: number, h: number, c = C.W) => {
    g.strokeStyle = c;
    g.lineWidth = 2;
    g.strokeRect(x, y, w, h);
  };
  switch (page) {
    case 'ENG': {
      title('ENG');
      const xs = s.eng.length === 4 ? [100, 250, 518, 668] : [200, 560];
      s.eng.forEach((e, i) => {
        const x = xs[i];
        text(g, 'F.USED', 384, 120, C.W, 20, 'center');
        text(g, String(Math.round(e.running ? 120 + i * 10 : 0)), x, 120, C.G, 24, 'center');
        text(g, 'OIL', 384, 200, C.W, 20, 'center');
        text(g, e.n2 > 10 ? (12 + e.n2 / 5).toFixed(1) : '0.0', x, 210, C.G, 28, 'center');
        text(g, 'PSI', 384, 260, C.C, 16, 'center');
        text(g, String(Math.round(e.n2 > 10 ? 40 + e.n2 * 0.5 : 15)), x, 280, C.G, 26, 'center');
        text(g, 'VIB N1', 384, 360, C.W, 20, 'center');
        text(g, e.running ? '0.8' : '0.0', x, 360, C.G, 24, 'center');
        // Start valve and ignition.
        if (e.starting || (abSys(s).engStart.mode === 2 && !e.running)) {
          text(g, e.ign ? (i % 2 ? 'IGN B' : 'IGN A') : '', x, 470, C.G, 22, 'center');
          g.strokeStyle = C.G;
          g.lineWidth = 3;
          g.beginPath();
          g.arc(x, 540, 22, 0, Math.PI * 2);
          g.stroke();
          line(g, e.starting ? [[x, 518], [x, 562]] : [[x - 22, 540], [x + 22, 540]], C.G, 3);
          text(g, String(Math.round(e.starting ? 32 : 0)), x, 600, C.G, 22, 'center');
          text(g, 'PSI', 384, 600, C.C, 16, 'center');
        }
      });
      break;
    }
    case 'APU': {
      title('APU');
      text(g, abSys(s).apu.avail ? 'AVAIL' : '', 384, 100, C.G, 28, 'center');
      text(g, 'N', 200, 250, C.W, 24, 'center');
      text(g, `${Math.round(abSys(s).apu.n)}`, 200, 300, abSys(s).apu.n > 0 ? C.G : C.A, 32, 'center');
      text(g, '%', 250, 300, C.C, 20, 'center');
      text(g, 'EGT', 560, 250, C.W, 24, 'center');
      text(g, String(Math.round(abSys(s).apu.n > 0 ? 300 + abSys(s).apu.n * 2.5 + (abSys(s).apu.starting ? 120 : 0) : 25)), 560, 300, C.G, 32, 'center');
      text(g, '°C', 630, 300, C.C, 20, 'center');
      box2(80, 420, 200, 80);
      text(g, 'APU GEN', 180, 440, C.W, 20, 'center');
      text(g, abSys(s).apu.avail ? '115 V' : '', 180, 470, C.G, 22, 'center');
      text(g, 'APU BLEED', 560, 440, C.W, 20, 'center');
      text(g, abSys(s).apu.bleed && abSys(s).apu.avail ? '35 PSI' : 'XX', 560, 470, abSys(s).apu.bleed && abSys(s).apu.avail ? C.G : C.A, 22, 'center');
      text(g, `FLAP ${abSys(s).apu.master ? 'OPEN' : 'CLOSED'}`, 384, 620, abSys(s).apu.master ? C.G : C.W, 22, 'center');
      break;
    }
    case 'WHEEL': {
      title('WHEEL');
      const gc = s.gear === 'DOWN' ? C.G : C.R;
      for (const [x, y] of [[384, 150], [200, 330], [568, 330]] as const) {
        g.fillStyle = gc;
        g.beginPath();
        g.moveTo(x - 24, y);
        g.lineTo(x + 24, y);
        g.lineTo(x, y + 30);
        g.closePath();
        if (s.gear === 'DOWN') g.fill();
        else box2(x - 30, y - 6, 60, 40, C.A);
      }
      text(g, `AUTO BRK ${autoBrakeName(s)}`, 384, 460, C.G, 24, 'center');
      text(g, abSys(s).spoilers.up ? 'GND SPLRS ▲' : abSys(s).spoilers.arm ? 'SPLRS ARMED' : '', 384, 220, C.G, 22, 'center');
      text(g, 'BRAKES', 384, 560, C.W, 22, 'center');
      text(g, `${s.parkBrake && f.onGround ? 'PARK BRK' : ''}`, 384, 600, C.G, 22, 'center');
      for (const x of [150, 250, 518, 618]) text(g, String(Math.round(f.onGround ? 60 : 40)), x, 660, C.G, 22, 'center');
      text(g, '°C', 384, 660, C.C, 18, 'center');
      break;
    }
    case 'ELEC': {
      title('ELEC');
      const bat = (i: number, x: number) => {
        box2(x, 80, 150, 90);
        text(g, `BAT ${i + 1}`, x + 75, 100, C.W, 20, 'center');
        text(g, abSys(s).elec.bat[i] ? '28 V' : 'OFF', x + 75, 130, abSys(s).elec.bat[i] ? C.G : C.W, 22, 'center');
        text(g, abSys(s).elec.bat[i] ? '0 A' : '', x + 75, 156, C.G, 20, 'center');
      };
      bat(0, 130);
      bat(1, 490);
      text(g, 'DC BAT', 384, 125, power.lamps(s) ? C.G : C.A, 22, 'center');
      text(g, 'AC 1', 160, 330, ab.ac(s) ? C.G : C.A, 24, 'center');
      text(g, 'AC 2', 608, 330, ab.ac(s) ? C.G : C.A, 24, 'center');
      text(g, 'AC ESS', 384, 330, ab.ac(s) ? C.G : C.A, 24, 'center');
      const src: [string, boolean, number][] =
        s.eng.length === 4
          ? [
              ['GEN 1', s.eng[0].running, 90],
              ['GEN 2', s.eng[1].running, 208],
              ['APU GEN', abSys(s).apu.avail, 326],
              ['EXT PWR', abSys(s).elec.extOn && abSys(s).elec.extAvail, 444],
              ['GEN 3', s.eng[2].running, 562],
              ['GEN 4', s.eng[3].running, 680],
            ]
          : [
              ['GEN 1', s.eng[0].running, 100],
              ['APU GEN', abSys(s).apu.avail, 300],
              ['EXT PWR', abSys(s).elec.extOn && abSys(s).elec.extAvail, 470],
              ['GEN 2', s.eng[1].running, 640],
            ];
      const bw = s.eng.length === 4 ? 112 : 140;
      for (const [l, on, x] of src) {
        box2(x - bw / 2, 470, bw, 110);
        text(g, l, x, 494, C.W, 20, 'center');
        text(g, on ? '115 V' : '', x, 530, C.G, 22, 'center');
        text(g, on ? '400 HZ' : '', x, 560, C.G, 20, 'center');
      }
      break;
    }
    case 'FUEL': {
      title('FUEL');
      const fob = f.fuelLb * KG;
      text(g, 'F.USED', 384, 100, C.W, 20, 'center');
      text(g, `${Math.round(Math.max(0, (mcduOf(s.fms).block ?? fob / 1000) * 1000 - fob) / 10) * 10}`, 384, 130, C.G, 24, 'center');
      const tanks: [string, number, number][] = [
        ['L', fob * 0.28, 130],
        ['CTR', fob * 0.44, 384],
        ['R', fob * 0.28, 638],
      ];
      for (const [l, kg, x] of tanks) {
        box2(x - 90, 300, 180, 120);
        text(g, l, x, 320, C.W, 20, 'center');
        text(g, String(Math.round(kg / 10) * 10), x, 370, C.G, 28, 'center');
      }
      text(g, 'FOB :', 200, 640, C.W, 24);
      text(g, `${Math.round(fob / 10) * 10} KG`, 560, 640, C.G, 28, 'right');
      break;
    }
    case 'DOOR': {
      title('DOOR/OXY');
      g.strokeStyle = C.W;
      g.lineWidth = 3;
      g.beginPath();
      g.moveTo(384, 90);
      g.quadraticCurveTo(470, 140, 470, 260);
      g.lineTo(470, 640);
      g.lineTo(298, 640);
      g.lineTo(298, 260);
      g.quadraticCurveTo(298, 140, 384, 90);
      g.stroke();
      for (const y of [220, 560]) {
        g.fillStyle = C.G;
        g.fillRect(290, y, 12, 30);
        g.fillRect(466, y, 12, 30);
      }
      text(g, 'CABIN', 220, 235, C.G, 18, 'right');
      text(g, 'CABIN', 548, 235, C.G, 18);
      text(g, 'CARGO', 384, 420, C.G, 18, 'center');
      text(g, 'CKPT 1850 PSI', 600, 100, C.G, 18, 'center');
      break;
    }
    case 'BLEED': {
      title('BLEED');
      text(g, `PACK 1 ${abSys(s).air.packs[0] ? 'ON' : 'OFF'}`, 180, 200, abSys(s).air.packs[0] ? C.G : C.A, 22, 'center');
      text(g, `PACK 2 ${abSys(s).air.packs[1] ? 'ON' : 'OFF'}`, 588, 200, abSys(s).air.packs[1] ? C.G : C.A, 22, 'center');
      text(g, `APU ${abSys(s).apu.bleed && abSys(s).apu.avail ? 'OPEN' : 'CLOSED'}`, 384, 520, C.G, 22, 'center');
      s.eng.forEach((e, i) => {
        const x = s.eng.length === 4 ? [110, 270, 498, 658][i] : i ? 588 : 180;
        text(g, `ENG ${i + 1} ${e.running ? '42 PSI' : 'XX'}`, x, 620, e.running ? C.G : C.A, s.eng.length === 4 ? 18 : 22, 'center');
      });
      break;
    }
    default: {
      // CRZ / other pages: a cruise summary.
      title(page === 'CRZ' ? 'CRUISE' : page);
      text(g, 'ENG', 120, 110, C.W, 22);
      text(g, 'F.USED', 384, 150, C.W, 20, 'center');
      text(g, 'OIL QT', 384, 230, C.W, 20, 'center');
      s.eng.forEach((e, i) => {
        text(g, e.running ? '13.5' : '0', s.eng.length === 4 ? [110, 250, 518, 658][i] : i ? 560 : 208, 230, C.G, 24, 'center');
      });
      text(g, 'AIR', 120, 360, C.W, 22);
      text(g, 'CKPT 22°   FWD 23°   AFT 22°', 384, 420, C.G, 22, 'center');
      text(g, `CAB ALT ${Math.round(Math.max(0, f.alt - 30000) / 10 + Math.min(f.alt, 30000) * 0.27 / 1)} FT`, 384, 480, C.G, 22, 'center');
      text(g, `CAB V/S ${Math.round(f.vs * 0.25)}`, 384, 520, C.G, 22, 'center');
    }
  }
  // Permanent data.
  line(g, [[16, 680], [V - 16, 680]], C.W, 2);
  const tat = Math.round(15 - (f.alt / 1000) * 1.98 + (f.ias / 100) ** 2);
  text(g, `TAT ${tat >= 0 ? '+' : ''}${tat} °C`, 30, 712, C.W, 18);
  text(g, `SAT ${Math.round(15 - (f.alt / 1000) * 1.98)} °C`, 30, 742, C.W, 18);
  const now = new Date();
  text(g, `${String(now.getUTCHours()).padStart(2, '0')} H ${String(now.getUTCMinutes()).padStart(2, '0')}`, 384, 726, C.G, 22, 'center');
  const w = abWeights(s.fms, f.fuelLb, perfOf(s.aircraft));
  text(g, 'GW', 560, 726, C.W, 20);
  text(g, w.gw != null ? `${Math.round(w.gw * 1000)} KG` : '--- KG', V - 24, 726, w.gw != null ? C.G : C.C, 20, 'right');
}

// ───────────────────────────── ISIS ─────────────────────────────

export function drawIsis(g: G, W: number, H: number, s: SimState) {
  square(g, W, H);
  const f = s.flight;
  const cx = 384,
    cy = 384;
  g.save();
  g.beginPath();
  g.rect(130, 80, 508, 560);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * 10;
  g.fillStyle = '#2b8cf2';
  g.fillRect(-600, -900 + off, 1200, 900);
  g.fillStyle = '#8b5a2b';
  g.fillRect(-600, off, 1200, 900);
  line(g, [[-600, off], [600, off]], C.W, 3);
  for (let p = -20; p <= 20; p += 5) if (p) line(g, [[-(p % 10 ? 25 : 50), off - p * 10], [p % 10 ? 25 : 50, off - p * 10]], C.W, 2);
  g.restore();
  g.fillStyle = C.Y;
  g.fillRect(cx - 120, cy - 5, 70, 10);
  g.fillRect(cx + 50, cy - 5, 70, 10);
  g.fillRect(cx - 6, cy - 6, 12, 12);
  g.fillStyle = '#000';
  g.fillRect(0, 0, 130, V);
  g.fillRect(638, 0, 130, V);
  text(g, String(Math.round(Math.max(30, f.ias))), 120, cy, C.W, 40, 'right');
  text(g, String(Math.round(f.alt / 10) * 10), 760, cy, C.W, 36, 'right');
  text(g, `${pad3(f.hdg)}`, cx, 700, C.W, 34, 'center');
  text(g, s.fgc.baroStd ? 'STD' : usesInHg() ? `${s.fgc.baro.toFixed(2)}IN` : `${Math.round(s.fgc.baro * 33.8639)}`, cx, 40, C.C, 30, 'center');
}

// ───────────────────────────── FCU / small LCDs ─────────────────────────────

/** FCU windows (one long LCD strip). Positions are fractions of the strip width. */
export function drawFcu(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#050403';
  g.fillRect(0, 0, W, H);
  const fg = s.fgc;
  const col = '#ffb15a';
  const size = Math.round(H * 0.5);
  const small = Math.round(H * 0.22);
  const t = (str: string, xf: number, yf = 0.58, sz = size, align: CanvasTextAlign = 'center') => {
    g.font = `700 ${sz}px ${FONT}`;
    g.fillStyle = col;
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillText(str, xf * W, yf * H);
  };
  const dot = (xf: number) => {
    g.fillStyle = col;
    g.beginPath();
    g.arc(xf * W, 0.58 * H, H * 0.08, 0, Math.PI * 2);
    g.fill();
  };
  // SPD
  t('SPD', 0.065, 0.2, small);
  t(fg.spdManaged ? '---' : String(fg.spd).padStart(3, '0'), 0.065);
  if (fg.spdManaged) dot(0.125);
  // HDG
  t('HDG', 0.29, 0.2, small);
  t('LAT', 0.36, 0.2, small);
  t(fcuHdgText(fg), 0.3);
  if (latManaged(fg)) dot(0.36);
  // ALT
  t('ALT', 0.6, 0.2, small);
  t('LVL/CH', 0.7, 0.2, small);
  t(String(fg.altSel).padStart(5, '0'), 0.62);
  if (fg.vnav) dot(0.71);
  // V/S
  t('V/S', 0.86, 0.2, small);
  t(fg.vert === 'VS' ? `${fg.vsTarget >= 0 ? '+' : '-'}${String(Math.abs(fg.vsTarget / 100)).padStart(2, '0')}oo` : '-----', 0.87);
}

/** Lateral managed guidance (NAV / LOC engaged, or NAV armed): the FCU shows the managed dot. */
export const latManaged = (fg: SimState['fgc']) => fg.lat === 'NAV' || fg.lat === 'LOC' || (fg.latArmed === 'NAV' && fg.lat !== 'HDG');

/**
 * The FCU HDG window: dashes while the lateral guidance is managed (as on the real FCU, which shows a
 * heading there only while it is selected, or briefly while one is preselected), the selected heading
 * otherwise (dashes until one has been set).
 */
export function fcuHdgText(fg: SimState['fgc']): string {
  if (fg.lat === 'HDG') return pad3(fg.hdgBug);
  if (latManaged(fg) || !fg.hdgBug) return '---';
  return pad3(fg.hdgBug);
}

export function drawLcd(g: G, W: number, H: number, value: string) {
  g.fillStyle = '#050403';
  g.fillRect(0, 0, W, H);
  g.font = `700 ${Math.round(H * 0.7)}px ${FONT}`;
  g.fillStyle = '#ffb15a';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(value, W / 2, H * 0.55);
}

export function baroText(s: SimState) {
  if (s.fgc.baroStd) return 'Std';
  return usesInHg() ? s.fgc.baro.toFixed(2) : String(Math.round(s.fgc.baro * 33.8639));
}

export const IDLE_DETENT = IDLE;
