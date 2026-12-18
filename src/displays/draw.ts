/** 2D drawing of the simulated CJ4 displays. Simplified look, driven by the trainer simulation. */
import { AIRPORTS, currentRoute, distanceNm, localEN } from '../sim/navdb';
import { activeLeg, trackOf } from '../sim/lnav';
import { planLegs, type Color, type Seg } from '../sim/fms';
import { renderAny } from '../sim/cdu';
import { leverLabel } from '../aircraft';
import { isAirbus } from '../config';
import { fmsContext, ilsGeometry, type SimState } from '../sim/sim';
import { cj4Vspeeds as vspeeds, MAP_FORMATS, mapRange } from '../sim/cj4';

type G = CanvasRenderingContext2D;
const FONT = '"Roboto Mono", "DejaVu Sans Mono", Consolas, "Courier New", monospace';
const COL = { G: '#35ff4a', C: '#2fe0ff', M: '#ff4dff', W: '#ffffff', Y: '#ffe94d', A: '#ffb020', D: '#7d8590' };
const rad = (d: number) => (d * Math.PI) / 180;

function text(g: G, t: string, x: number, y: number, color: string, size: number, align: CanvasTextAlign = 'left', weight = 600) {
  g.font = `${weight} ${size}px ${FONT}`;
  g.fillStyle = color;
  g.textAlign = align;
  g.textBaseline = 'middle';
  g.fillText(t, x, y);
}

function box(g: G, x: number, y: number, w: number, h: number, stroke = '#fff', fill = '#000') {
  g.fillStyle = fill;
  g.fillRect(x, y, w, h);
  g.strokeStyle = stroke;
  g.lineWidth = 2;
  g.strokeRect(x, y, w, h);
}

// ───────────────────────────── PFD ─────────────────────────────

function fmaNames(s: SimState) {
  const f = s.fgc;
  if (!f.fd && !f.ap) return { lat: '', latArmed: '', vert: '', vertArmed: '' };
  const v = f.vert === 'VPTH' ? 'VPATH' : f.vert;
  const vnavPrefix = f.vnav && ['FLC', 'ALT', 'ALTS', 'VS', 'PIT'].includes(f.vert) ? 'V' : '';
  return {
    lat: f.lat,
    latArmed: f.latArmed ?? '',
    vert: vnavPrefix + v,
    vertArmed: f.vertArmed.map((m) => (f.vnav && m === 'ALTS' ? 'VALTS' : m === 'VPTH' ? 'VPATH' : m)).join(' '),
  };
}

export function drawPfd(g: G, W: number, H: number, s: SimState, copilot: boolean) {
  const f = s.flight;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);

  // Flight mode annunciator.
  const m = fmaNames(s);
  g.fillStyle = '#0b0e12';
  g.fillRect(0, 0, W, 56);
  text(g, m.lat, 16, 28, COL.G, 26);
  text(g, m.latArmed, 100, 28, COL.W, 22);
  if (s.fgc.ap) text(g, copilot ? 'AP →' : '← AP', W / 2, 18, COL.G, 22, 'center');
  if (s.fgc.yd) text(g, 'YD', W / 2, 42, COL.G, 18, 'center');
  text(g, m.vert, 340, 28, COL.G, 26);
  text(g, m.vertArmed, W - 8, 28, COL.W, 20, 'right');
  g.strokeStyle = '#555';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(170, 6);
  g.lineTo(170, 50);
  g.moveTo(330, 6);
  g.lineTo(330, 50);
  g.stroke();

  // Attitude.
  const cx = 260,
    cy = 245,
    PX = 7;
  g.save();
  g.beginPath();
  g.rect(108, 62, 304, 368);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * PX;
  g.fillStyle = '#1f6fd0';
  g.fillRect(-500, -800 + off, 1000, 800);
  g.fillStyle = '#7a4a1c';
  g.fillRect(-500, off, 1000, 800);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(-500, off);
  g.lineTo(500, off);
  g.stroke();
  for (let p = -30; p <= 30; p += 2.5) {
    if (p === 0) continue;
    const y = off - p * PX;
    const w = p % 10 === 0 ? 50 : p % 5 === 0 ? 26 : 12;
    g.beginPath();
    g.moveTo(-w, y);
    g.lineTo(w, y);
    g.stroke();
    if (p % 10 === 0) {
      text(g, String(Math.abs(p)), -w - 18, y, '#fff', 16, 'center');
      text(g, String(Math.abs(p)), w + 18, y, '#fff', 16, 'center');
    }
  }
  g.restore();

  // Roll scale + pointer.
  g.save();
  g.translate(cx, cy);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const r1 = 150,
      r2 = a % 30 === 0 ? 166 : 158;
    g.beginPath();
    g.moveTo(r1 * Math.sin(rad(a)), -r1 * Math.cos(rad(a)));
    g.lineTo(r2 * Math.sin(rad(a)), -r2 * Math.cos(rad(a)));
    g.stroke();
  }
  g.rotate(rad(-f.roll));
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(0, -148);
  g.lineTo(-8, -134);
  g.lineTo(8, -134);
  g.closePath();
  g.fill();
  g.restore();

  // Flight director cue (magenta) and aircraft symbol (yellow).
  if (s.fgc.fd) {
    g.save();
    g.translate(cx, cy + 4);
    g.rotate(rad(f.onGround ? 0 : Math.max(-6, Math.min(6, -f.roll * 0.15))));
    g.fillStyle = COL.M;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(-95, 26);
    g.lineTo(-85, 30);
    g.lineTo(0, 9);
    g.lineTo(85, 30);
    g.lineTo(95, 26);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.fillStyle = COL.Y;
  g.strokeStyle = '#000';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx - 80, cy + 24);
  g.lineTo(cx - 40, cy + 24);
  g.lineTo(cx, cy + 10);
  g.lineTo(cx + 40, cy + 24);
  g.lineTo(cx + 80, cy + 24);
  g.closePath();
  g.fill();
  g.stroke();

  // Radio altitude.
  if (!f.onGround && f.agl < 2500) text(g, `${Math.round(f.agl / 10) * 10}`, cx, 412, COL.G, 22, 'center');

  // Glideslope.
  const ils = s.fgc.navSource === 'LOC1' ? ilsGeometry(s) : null;
  if (ils && ils.freqOk && ils.d < 25) {
    const gx = 400;
    for (const d of [-2, -1, 1, 2]) {
      g.strokeStyle = '#fff';
      g.beginPath();
      g.arc(gx, cy + d * 28, 4, 0, Math.PI * 2);
      g.stroke();
    }
    const y = cy + Math.max(-2.4, Math.min(2.4, -ils.gsDev)) * 28;
    g.fillStyle = COL.G;
    g.beginPath();
    g.moveTo(gx, y - 9);
    g.lineTo(gx + 7, y);
    g.lineTo(gx, y + 9);
    g.lineTo(gx - 7, y);
    g.closePath();
    g.fill();
  }

  // Speed tape.
  const tx = 14,
    tw = 84,
    top = 80,
    bot = 420,
    KPX = 4.2;
  g.save();
  g.fillStyle = '#2a2f36';
  g.fillRect(tx, top, tw, bot - top);
  g.beginPath();
  g.rect(tx, top, tw, bot - top);
  g.clip();
  const ias = Math.max(0, f.ias);
  for (let v = Math.floor((ias - 45) / 5) * 5; v <= ias + 45; v += 5) {
    if (v < 0) continue;
    const y = cy - (v - ias) * KPX;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.moveTo(tx + tw - (v % 10 === 0 ? 16 : 9), y);
    g.lineTo(tx + tw, y);
    g.stroke();
    if (v % 10 === 0 && v >= 40) text(g, String(v), tx + tw - 22, y, '#fff', 18, 'right');
  }
  const vs = vspeeds(s);
  const bugs: [string, number][] = [];
  if (vs.to && (f.onGround || f.agl < 1500)) bugs.push(['1', vs.to.v1], ['R', vs.to.vr], ['2', vs.to.v2]);
  if (vs.app && !f.onGround && f.agl < 4000) bugs.push(['RF', vs.app.vref], ['AP', vs.app.vapp]);
  for (const [l, v] of bugs) {
    const y = cy - (v - ias) * KPX;
    text(g, l, tx + tw - 4, y, COL.C, 15, 'right');
  }
  // Speed target bug.
  const ys = cy - (s.fgc.spd - ias) * KPX;
  g.fillStyle = COL.C;
  g.fillRect(tx + tw - 6, ys - 7, 6, 14);
  g.restore();
  g.fillStyle = '#000';
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(tx - 2, cy - 18);
  g.lineTo(tx + 62, cy - 18);
  g.lineTo(tx + 74, cy);
  g.lineTo(tx + 62, cy + 18);
  g.lineTo(tx - 2, cy + 18);
  g.closePath();
  g.fill();
  g.stroke();
  text(g, ias < 30 ? '---' : String(Math.round(ias)), tx + 58, cy + 1, '#fff', 26, 'right');
  text(g, String(s.fgc.spd), tx + tw / 2, 70, COL.C, 20, 'center');
  text(g, `GS ${Math.round(f.gs)}`, tx + tw / 2, 432, '#fff', 15, 'center');
  if (vs.to && f.onGround) {
    text(g, `V1 ${vs.to.v1}`, tx + 2, 455, COL.C, 15);
    text(g, `VR ${vs.to.vr}`, tx + 2, 473, COL.C, 15);
    text(g, `V2 ${vs.to.v2}`, tx + 2, 491, COL.C, 15);
  }

  // Altitude tape + VSI.
  const ax = 418,
    aw = 84,
    APX = 0.21;
  g.save();
  g.fillStyle = '#2a2f36';
  g.fillRect(ax, top, aw, bot - top);
  g.beginPath();
  g.rect(ax, top, aw, bot - top);
  g.clip();
  for (let a = Math.floor((f.alt - 900) / 100) * 100; a <= f.alt + 900; a += 100) {
    const y = cy - (a - f.alt) * APX;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.moveTo(ax, y);
    g.lineTo(ax + (a % 500 === 0 ? 14 : 8), y);
    g.stroke();
    if (a % 500 === 0) text(g, String(a), ax + aw - 4, y, '#fff', 17, 'right');
  }
  const yb = cy - (s.fgc.altSel - f.alt) * APX;
  g.fillStyle = COL.C;
  g.fillRect(ax, yb - 9, 7, 18);
  g.restore();
  g.fillStyle = '#000';
  g.beginPath();
  g.moveTo(ax - 10, cy);
  g.lineTo(ax + 2, cy - 18);
  g.lineTo(ax + aw + 2, cy - 18);
  g.lineTo(ax + aw + 2, cy + 18);
  g.lineTo(ax + 2, cy + 18);
  g.closePath();
  g.fill();
  g.strokeStyle = '#fff';
  g.stroke();
  text(g, String(Math.round(f.alt / 10) * 10), ax + aw - 2, cy + 1, '#fff', 24, 'right');
  text(g, String(s.fgc.altSel), ax + aw / 2, 70, COL.C, 20, 'center');
  text(g, s.fgc.baroStd ? 'STD' : `${s.fgc.baro.toFixed(2)} IN`, ax + aw / 2, 432, COL.C, 16, 'center');
  // VSI
  const vx = 508;
  g.fillStyle = '#1b1f25';
  g.fillRect(vx, top + 40, 26, bot - top - 80);
  const vsy = cy - Math.max(-4000, Math.min(4000, f.vs)) * 0.032;
  g.strokeStyle = COL.G;
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(vx + 26, cy);
  g.lineTo(vx + 2, vsy);
  g.stroke();
  if (Math.abs(f.vs) > 100) text(g, `${f.vs > 0 ? '+' : ''}${Math.round(f.vs / 50) * 50}`, vx + 13, f.vs > 0 ? top + 28 : bot - 28, COL.G, 14, 'center');
  if (s.fgc.vert === 'VS') text(g, `${s.fgc.vsTarget}`, vx + 13, top + 10, COL.C, 14, 'center');

  // HSI.
  const hx = 270,
    hy = 610,
    R = 112;
  g.save();
  g.translate(hx, hy);
  g.fillStyle = '#0f1318';
  g.beginPath();
  g.arc(0, 0, R + 8, 0, Math.PI * 2);
  g.fill();
  g.rotate(rad(-f.hdg));
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (let a = 0; a < 360; a += 5) {
    const l = a % 10 === 0 ? 12 : 6;
    g.beginPath();
    g.moveTo(0, -R);
    g.lineTo(0, -R + l);
    g.stroke();
    if (a % 30 === 0) {
      const lbl = a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10);
      text(g, lbl, 0, -R + 26, '#fff', 17, 'center');
    }
    g.rotate(rad(5));
  }
  g.restore();
  // Heading bug.
  g.save();
  g.translate(hx, hy);
  g.rotate(rad(s.fgc.hdgBug - f.hdg));
  g.fillStyle = COL.C;
  g.fillRect(-9, -R - 6, 18, 9);
  g.restore();
  // Course pointer + deviation.
  const leg = activeLeg(s.fms);
  let crs: number | null = null;
  let dev = 0;
  let navColor = COL.M;
  let srcLabel = 'FMS1';
  let wpLabel = '';
  if (s.fgc.navSource === 'FMS') {
    if (leg?.from) {
      const k = trackOf(f, leg);
      crs = k.course;
      dev = Math.max(-2.5, Math.min(2.5, k.xtk)); // 1 NM per dot; needle toward the course
      wpLabel = `${leg.direct ? 'DIR ' : ''}${leg.to.ident}  ${distanceNm(f, leg.to).toFixed(1)} NM`;
    } else if (leg) wpLabel = leg.to.ident;
  } else {
    navColor = COL.G;
    srcLabel = 'LOC1';
    crs = s.fgc.crs1;
    const il = ilsGeometry(s);
    if (il && il.freqOk && il.d < 30) {
      dev = Math.max(-2.5, Math.min(2.5, il.locDev));
      wpLabel = `${il.rw.ils!.ident} ${il.d.toFixed(1)} NM`;
    } else wpLabel = `${s.fms.nav1}  NO SIGNAL`;
  }
  if (crs != null) {
    g.save();
    g.translate(hx, hy);
    g.rotate(rad(crs - f.hdg));
    g.strokeStyle = navColor;
    g.fillStyle = navColor;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, -R + 14);
    g.lineTo(0, -40);
    g.moveTo(0, 40);
    g.lineTo(0, R - 14);
    g.stroke();
    g.beginPath();
    g.moveTo(0, -R + 4);
    g.lineTo(-9, -R + 22);
    g.lineTo(9, -R + 22);
    g.closePath();
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    for (const d of [-2, -1, 1, 2]) {
      g.beginPath();
      g.arc(d * 26, 0, 4, 0, Math.PI * 2);
      g.stroke();
    }
    g.strokeStyle = navColor;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(dev * 26, -36);
    g.lineTo(dev * 26, 36);
    g.stroke();
    g.restore();
  }
  // Aircraft symbol + lubber.
  g.fillStyle = '#fff';
  g.fillRect(hx - 2, hy - 14, 4, 28);
  g.fillRect(hx - 14, hy - 4, 28, 3);
  box(g, hx - 30, hy - R - 40, 60, 28);
  text(g, String(Math.round(f.hdg) % 360 || 360).padStart(3, '0'), hx, hy - R - 25, '#fff', 20, 'center');
  text(g, srcLabel, 16, 480, navColor, 20);
  text(g, wpLabel, 16, 504, navColor, 16);
  text(g, `HDG ${String(s.fgc.hdgBug).padStart(3, '0')}°`, W - 14, 480, COL.C, 17, 'right');
  if (crs != null) text(g, `CRS ${String(Math.round(crs) % 360).padStart(3, '0')}°`, W - 14, 504, navColor, 17, 'right');
  if (f.onGround && s.parkBrake) text(g, 'PARK BRK', 16, 720, COL.A, 15);
}

// ───────────────────────────── MFD ─────────────────────────────

function gauge(g: G, x: number, y: number, r: number, frac: number, value: string, label: string) {
  g.strokeStyle = '#59636e';
  g.lineWidth = 6;
  g.beginPath();
  g.arc(x, y, r, Math.PI * 0.8, Math.PI * 2.2);
  g.stroke();
  g.strokeStyle = COL.G;
  g.beginPath();
  g.arc(x, y, r, Math.PI * 0.8, Math.PI * (0.8 + 1.4 * Math.max(0, Math.min(1, frac))));
  g.stroke();
  const a = Math.PI * (0.8 + 1.4 * Math.max(0, Math.min(1, frac)));
  g.strokeStyle = '#fff';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + Math.cos(a) * (r - 4), y + Math.sin(a) * (r - 4));
  g.stroke();
  box(g, x - 38, y + 14, 76, 28, '#59636e');
  text(g, value, x + 32, y + 29, COL.G, 20, 'right');
  text(g, label, x, y - r - 14, '#fff', 15, 'center');
}

export function drawMfd(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  // Engine indications (EIS).
  const [e1, e2] = s.eng;
  gauge(g, 88, 90, 56, e1.n1 / 105, e1.n1.toFixed(1), 'N1 %');
  gauge(g, 452, 90, 56, e2.n1 / 105, e2.n1.toFixed(1), 'N1 %');
  text(g, leverLabel(s, s.throttle[0]), 88, 160, COL.C, 15, 'center');
  text(g, leverLabel(s, s.throttle[1]), 452, 160, COL.C, 15, 'center');
  const row = (label: string, a: string, b: string, y: number, ca = COL.G, cb = COL.G) => {
    text(g, a, 205, y, ca, 18, 'right');
    text(g, label, W / 2, y, '#fff', 15, 'center');
    text(g, b, 335, y, cb, 18, 'left');
  };
  row('ITT °C', `${Math.round(e1.itt)}`, `${Math.round(e2.itt)}`, 60, e1.itt > 700 ? COL.A : COL.G, e2.itt > 700 ? COL.A : COL.G);
  row('N2 %', e1.n2.toFixed(1), e2.n2.toFixed(1), 88);
  row('FUEL LB', `${Math.round(s.flight.fuelLb / 2)}`, `${Math.round(s.flight.fuelLb / 2)}`, 116);
  row('RUN', e1.runStop ? 'RUN' : 'STOP', e2.runStop ? 'RUN' : 'STOP', 144, e1.runStop ? COL.G : COL.D, e2.runStop ? COL.G : COL.D);
  if (e1.starting || e2.starting) text(g, `START ${e1.starting ? 'L' : ''}${e2.starting ? ' R' : ''}`, W / 2, 172, COL.Y, 16, 'center');
  // Flaps / gear / trim / speedbrake.
  const y0 = 205;
  text(g, 'FLAPS', 40, y0, '#fff', 15);
  text(g, String(s.flaps), 112, y0, COL.G, 20);
  text(g, 'GEAR', 175, y0, '#fff', 15);
  for (let i = 0; i < 3; i++) {
    const down = s.gear === 'DOWN';
    box(g, 230 + i * 44, y0 - 13, 38, 26, down ? COL.G : '#59636e', '#000');
    text(g, down ? 'DN' : 'UP', 249 + i * 44, y0 + 1, down ? COL.G : '#fff', 15, 'center');
  }
  text(g, 'TRIM', 380, y0, '#fff', 15);
  text(g, s.trim === 'TO' ? 'T/O' : '---', 440, y0, s.trim === 'TO' ? COL.G : COL.D, 18);
  if (s.speedbrake) text(g, 'SPD BRK EXTEND', W / 2, 238, COL.A, 16, 'center');
  if (s.parkBrake) text(g, 'PARK BRAKE ON', W / 2, 260, COL.A, 15, 'center');
  g.strokeStyle = '#333';
  g.beginPath();
  g.moveTo(0, 280);
  g.lineTo(W, 280);
  g.stroke();
  drawMap(g, 0, 282, W, H - 282, s);
}

function drawMap(g: G, x0: number, y0: number, w: number, h: number, s: SimState) {
  const f = s.flight;
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();
  g.fillStyle = '#04070b';
  g.fillRect(x0, y0, w, h);
  const leg = activeLeg(s.fms);
  const legs = leg?.legs ?? [];
  const nextD = leg ? distanceNm(f, leg.to) : 0;
  const range = mapRange(s);
  const format = MAP_FORMATS[s.map.format] ?? 'ARC';
  const arc = format === 'ARC';
  const plan = format === 'PLAN';
  const ox = x0 + w / 2,
    oy = arc ? y0 + h - 40 : y0 + h / 2 + 14,
    rpx = arc ? h - 70 : h / 2 - 42;
  const scale = rpx / range;
  const centre = plan && leg ? leg.to : f;
  const up = plan ? 0 : f.hdg; // heading-up: a fix at bearing b is drawn at (b − heading)
  const toXY = (p: { lat: number; lon: number }) => {
    const { e, n } = localEN(centre, p);
    const a = rad(up);
    const ex = (e / 1852) * scale,
      ny = (n / 1852) * scale;
    return { x: ox + ex * Math.cos(a) - ny * Math.sin(a), y: oy - (ex * Math.sin(a) + ny * Math.cos(a)) };
  };
  // Range arcs or rings, with the compass.
  g.strokeStyle = '#3c4652';
  g.lineWidth = 2;
  g.beginPath();
  if (arc) g.arc(ox, oy, rpx, Math.PI * 1.15, Math.PI * 1.85);
  else g.arc(ox, oy, rpx, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([6, 8]);
  g.beginPath();
  if (arc) g.arc(ox, oy, rpx / 2, Math.PI * 1.1, Math.PI * 1.9);
  else g.arc(ox, oy, rpx / 2, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  for (let a = 0; a < 360; a += 10) {
    const rel = ((a - up + 540) % 360) - 180;
    if (arc && Math.abs(rel) > 60) continue;
    const [sx, sy] = [Math.sin(rad(rel)), -Math.cos(rad(rel))];
    const l = a % 30 ? 6 : 11;
    g.beginPath();
    g.moveTo(ox + sx * rpx, oy + sy * rpx);
    g.lineTo(ox + sx * (rpx - l), oy + sy * (rpx - l));
    g.stroke();
    if (a % 30 === 0) text(g, a % 90 ? String(a / 10) : 'NESW'[a / 90], ox + sx * (rpx - 22), oy + sy * (rpx - 22), '#c3ccd6', 14, 'center');
  }
  text(g, String(range), ox - rpx * (arc ? 0.6 : 0.74), oy - rpx * (arc ? 0.82 : 0.74), COL.C, 16, 'center');
  text(g, String(range / 2), ox - rpx * (arc ? 0.31 : 0.4), oy - rpx * (arc ? 0.42 : 0.4), '#9aa4b0', 13, 'center');
  // Airports.
  if (s.map.airports) {
    const route = currentRoute();
    for (const a of AIRPORTS) {
      const own = a === route.origin || a === route.dest;
      if (!own && (range > 100 || distanceNm(centre, a) > range * 1.5)) continue;
      const p = toXY(a);
      const c = own ? COL.C : '#3b8ea0';
      g.strokeStyle = c;
      g.beginPath();
      g.arc(p.x, p.y, own ? 7 : 5, 0, Math.PI * 2);
      g.stroke();
      text(g, a.ident, p.x + 10, p.y + 12, c, own ? 14 : 12);
    }
  }
  // Route; a DIRECT TO starts where it was pressed.
  const line = (a: { x: number; y: number }, b: { x: number; y: number }, active: boolean) => {
    g.strokeStyle = active ? COL.M : '#fff';
    g.lineWidth = active ? 3 : 2;
    g.beginPath();
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.stroke();
  };
  for (let i = 1; i < legs.length; i++) if (i !== leg!.index) line(toXY(legs[i - 1]), toXY(legs[i]), false);
  if (leg?.from) line(toXY(leg.from), toXY(leg.to), true);
  for (const l of legs) {
    const p = toXY(l);
    const c = l === leg!.to ? COL.M : '#fff';
    g.fillStyle = c;
    g.beginPath();
    g.moveTo(p.x, p.y - 6);
    g.lineTo(p.x + 6, p.y);
    g.lineTo(p.x, p.y + 6);
    g.lineTo(p.x - 6, p.y);
    g.closePath();
    g.fill();
    text(g, l.ident, p.x + 9, p.y - 10, c, 14);
    if (s.map.data && l.alt) text(g, `${l.alt.ft}${l.alt.kind === '@' ? '' : l.alt.kind}`, p.x + 9, p.y + 6, COL.C, 12);
  }
  // Own ship.
  const me = toXY(f);
  g.save();
  g.translate(me.x, me.y);
  g.rotate(rad(f.hdg - up));
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(0, -16);
  g.lineTo(-10, 10);
  g.lineTo(0, 4);
  g.lineTo(10, 10);
  g.closePath();
  g.fill();
  g.restore();
  text(g, plan ? 'PLAN  NORTH UP' : `${format}  HDG ${String(Math.round(f.hdg) % 360 || 360).padStart(3, '0')}°`, x0 + 10, y0 + 16, '#fff', 14);
  text(g, `RANGE ${range}${s.map.range ? '' : ' AUTO'}`, x0 + 10, y0 + 36, COL.C, 14);
  text(g, 'EXAMPLE NAV DATA', x0 + w - 10, y0 + 16, COL.Y, 12, 'right');
  if (leg) text(g, `${leg.direct ? 'DIR ' : ''}${leg.to.ident} ${nextD.toFixed(1)} NM`, x0 + w - 10, y0 + 36, COL.M, 15, 'right');
  g.restore();
}

export function drawMfd2(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  text(g, 'SYSTEMS / FLIGHT PLAN', W / 2, 22, '#fff', 17, 'center');
  text(g, '(trainer summary page)', W / 2, 44, COL.D, 13, 'center');
  const on = (b: boolean) => (b ? COL.G : COL.D);
  const lines: [string, string, string][] = [
    ['BATTERY', s.elec.battery, s.elec.battery === 'OFF' ? COL.D : COL.G],
    ['AVIONICS', s.elec.avionics ? 'ON' : 'OFF', on(s.elec.avionics)],
    ['BEACON / NAV', `${s.lights.beacon ? 'ON' : 'OFF'} / ${s.lights.nav ? 'ON' : 'OFF'}`, on(s.lights.beacon || s.lights.nav)],
    ['STROBE / LDG', `${s.lights.strobe ? 'ON' : 'OFF'} / ${s.lights.landing ? 'ON' : 'OFF'}`, on(s.lights.strobe || s.lights.landing)],
    ['TAXI', s.lights.taxi ? 'ON' : 'OFF', on(s.lights.taxi)],
    ['PITOT HEAT', `${s.pitot[0] ? 'ON' : 'OFF'} / ${s.pitot[1] ? 'ON' : 'OFF'}`, on(s.pitot[0] && s.pitot[1])],
    ['ENGINES', s.eng.map((e) => (e.running ? 'RUN' : e.starting ? 'START' : 'OFF')).join(' / '), on(s.eng[0].running && s.eng[1].running)],
    ['NAV1', s.fms.nav1, COL.G],
  ];
  lines.forEach(([l, v, c], i) => {
    text(g, l, 24, 80 + i * 28, '#fff', 16);
    text(g, v, W - 24, 80 + i * 28, c, 16, 'right');
  });
  const p = s.fms.act;
  const legs = planLegs(p);
  let y = 330;
  text(g, 'ACTIVE FLIGHT PLAN', 24, y, '#fff', 16);
  y += 26;
  text(g, `${p.origin ?? '----'} ${p.depRwy ? 'RW' + p.depRwy : ''} → ${p.dest ?? '----'} ${p.approach ?? ''}`, 24, y, COL.C, 16);
  y += 28;
  legs.slice(0, 13).forEach((l, i) => {
    const act = i === s.fms.activeLeg;
    text(g, l.ident, 40, y, act ? COL.M : '#fff', 16);
    text(g, l.alt ? `${l.alt.ft}${l.alt.kind === '@' ? '' : l.alt.kind}` : '', W - 40, y, COL.C, 15, 'right');
    y += 24;
  });
  if (!legs.length) text(g, 'NO FLIGHT PLAN', 40, y, COL.D, 16);
}

// ───────────────────────────── standby ─────────────────────────────

export function drawStby(g: G, W: number, H: number, s: SimState) {
  const f = s.flight;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const cx = W / 2,
    cy = H / 2 + 10;
  g.save();
  g.beginPath();
  g.rect(70, 40, W - 140, H - 100);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * 6;
  g.fillStyle = '#1f6fd0';
  g.fillRect(-400, -600 + off, 800, 600);
  g.fillStyle = '#7a4a1c';
  g.fillRect(-400, off, 800, 600);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (let p = -20; p <= 20; p += 10) {
    g.beginPath();
    g.moveTo(-(p ? 30 : 400), off - p * 6);
    g.lineTo(p ? 30 : 400, off - p * 6);
    g.stroke();
  }
  g.restore();
  g.fillStyle = COL.Y;
  g.fillRect(cx - 60, cy - 3, 40, 6);
  g.fillRect(cx + 20, cy - 3, 40, 6);
  g.fillRect(cx - 4, cy - 4, 8, 8);
  box(g, 4, cy - 22, 62, 44);
  text(g, f.ias < 30 ? '---' : String(Math.round(f.ias)), 60, cy, '#fff', 26, 'right');
  box(g, W - 92, cy - 22, 88, 44);
  text(g, String(Math.round(f.alt / 10) * 10), W - 8, cy, '#fff', 24, 'right');
  text(g, `${String(Math.round(f.hdg) % 360).padStart(3, '0')}°`, cx, H - 30, '#fff', 24, 'center');
  text(g, s.fgc.baroStd ? 'STD' : `${s.fgc.baro.toFixed(2)}`, W - 48, 28, COL.C, 18, 'center');
  text(g, 'STBY', 40, 28, '#9aa4b0', 16, 'center');
}

// ───────────────────────────── CDU ─────────────────────────────

const CDU_COLOR: Record<Color, string> = { w: '#ffffff', g: COL.G, c: COL.C, m: COL.M, y: COL.Y, a: COL.A, d: COL.D };

export function drawCdu(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const scr = renderAny(s.fms, fmsContext(s));
  const airbus = isAirbus(s.aircraft);
  const cols = 24;
  const cw = (W - 20) / cols;
  const lh = H / 14;
  const big = Math.round(cw * 1.45);
  const small = Math.round(cw * 1.1);
  const put = (segs: Seg[] | undefined, row: number, align: 'left' | 'right' | 'center', isLabel: boolean) => {
    if (!segs?.length) return;
    const y = row * lh + lh / 2 + 2;
    const total = segs.reduce((n, x) => n + x.t.length, 0);
    let col = align === 'left' ? 0 : align === 'right' ? cols - total : Math.floor((cols - total) / 2);
    for (const seg of segs) {
      const size = seg.s || isLabel ? small : big;
      g.font = `600 ${size}px ${FONT}`;
      g.fillStyle = CDU_COLOR[seg.c ?? 'w'];
      g.textBaseline = 'middle';
      g.textAlign = 'left';
      for (const ch of seg.t) {
        g.fillText(ch, 10 + col * cw + (cw - g.measureText(ch).width) / 2, y);
        col++;
      }
    }
  };
  put(scr.title.left, 0, 'left', false);
  put(scr.title.center, 0, 'center', false);
  put(scr.title.right, 0, 'right', false);
  scr.rows.forEach((r, i) => {
    for (const side of ['left', 'center', 'right'] as const) {
      put(r.label[side], 1 + i * 2, side, true);
      put(r.data[side], 2 + i * 2, side, false);
    }
  });
  if (!airbus) {
    g.fillStyle = '#111';
    g.fillRect(6, 13 * lh, W - 12, lh - 2);
  }
  put(scr.scratch, 13, 'left', false);
  if (scr.exec) {
    g.fillStyle = COL.Y;
    g.fillRect(W - 70, 13 * lh + 6, 60, lh - 14);
    text(g, 'EXEC', W - 40, 13 * lh + lh / 2, '#000', 16, 'center');
  }
}
