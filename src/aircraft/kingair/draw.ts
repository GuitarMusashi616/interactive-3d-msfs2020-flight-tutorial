/**
 * 2D drawing of the King Air's Garmin G3X Touch displays (PFD, MFD with the engine strip, map and
 * flight plan pane) and the standby attitude display. Simplified look, driven by the trainer
 * simulation. Everything is drawn in 1280 × 800 units (layout.ts) and scaled to the canvas.
 */
import { AIRPORTS, distanceNm, localEN, navDataLabel } from '../../sim/navdb';
import { currentRoute } from '../../sim/route';
import { activeLeg, trackOf } from '../../sim/lnav';
import { topOfDescent } from '../../fms/descent';
import { COL, FONT, rad, text, box, type G } from '../../displays/lib';
import { leverLabel } from '..';
import { fmsContext, ilsGeometry, type SimState } from '../../sim/sim';
import { mapRange } from '../../systems/map';
import { renderFms } from '../../fms/unit';
import type { Color, Seg } from '../../fms/types';
import { KA_MAP, kaVspeeds } from './sim';
import { KINGAIR_PROFILE } from './profile';
import { MFD, TOUCH_ZONES, VH, VW, type TouchZone } from './layout';

const SKY = '#2a64c8';
const GROUND = '#7b4a1e';
const TAPE = 'rgba(20,24,30,0.72)';
const BAR = '#11161d';
const BTN = '#28313c';
const SEG: Record<Color, string> = { w: '#ffffff', g: COL.G, c: COL.C, m: COL.M, y: COL.Y, a: COL.A, d: COL.D };

/** Draws in layout units on a W × H canvas. */
function units(g: G, W: number, H: number) {
  g.save();
  g.scale(W / VW, H / VH);
}

function button(g: G, z: TouchZone, label: string, on = false, color = '#fff') {
  g.fillStyle = on ? '#3d5a78' : BTN;
  g.fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
  g.strokeStyle = on ? COL.C : '#56616e';
  g.lineWidth = 2;
  g.strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
  text(g, label, (z.x0 + z.x1) / 2, (z.y0 + z.y1) / 2 + 1, color, Math.min(26, (z.y1 - z.y0) * 0.5), 'center');
}

const zone = (name: string) => TOUCH_ZONES.find((z) => z.name === name)!;

// ───────────────────────────── PFD ─────────────────────────────

function fma(s: SimState) {
  const f = s.fgc;
  if (!f.fd && !f.ap) return { lat: '', latArmed: '', vert: '', vertArmed: '' };
  const v = f.vert === 'VPTH' ? 'VPTH' : f.vert === 'GS' ? 'GS' : f.vert;
  return {
    lat: f.lat === 'NAV' ? 'GPS' : f.lat === 'LOC' ? 'LOC' : f.lat,
    latArmed: f.latArmed === 'NAV' ? 'GPS' : (f.latArmed ?? ''),
    vert: (f.vnav && ['ALT', 'PIT', 'FLC', 'VS'].includes(f.vert) ? 'V' : '') + v,
    vertArmed: f.vertArmed.map((m) => (m === 'VPTH' ? 'VPTH' : m)).join(' '),
  };
}

export function drawPfd(g: G, W: number, H: number, s: SimState, copilot: boolean) {
  const f = s.flight;
  units(g, W, H);
  const cx = 640,
    cy = 330,
    PX = 9;

  // Attitude: sky and ground over the whole screen.
  g.save();
  g.beginPath();
  g.rect(0, 52, VW, VH - 52);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * PX;
  g.fillStyle = SKY;
  g.fillRect(-1400, -1400 + off, 2800, 1400);
  g.fillStyle = GROUND;
  g.fillRect(-1400, off, 2800, 1400);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(-1400, off);
  g.lineTo(1400, off);
  g.stroke();
  // Pitch ladder, inside a window round the centre.
  g.save();
  g.beginPath();
  g.rect(-200, -190, 400, 330);
  g.clip();
  for (let p = -30; p <= 30; p += 2.5) {
    if (p === 0) continue;
    const y = off - p * PX;
    const w = p % 10 === 0 ? 70 : p % 5 === 0 ? 38 : 16;
    g.beginPath();
    g.moveTo(-w, y);
    g.lineTo(w, y);
    g.stroke();
    if (p % 10 === 0) {
      text(g, String(Math.abs(p)), -w - 22, y, '#fff', 20, 'center');
      text(g, String(Math.abs(p)), w + 22, y, '#fff', 20, 'center');
    }
  }
  g.restore();
  g.restore();

  // Roll scale and pointer.
  g.save();
  g.translate(cx, cy);
  g.strokeStyle = '#fff';
  g.lineWidth = 3;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const r1 = 200,
      r2 = a % 30 === 0 ? 222 : 212;
    g.beginPath();
    g.moveTo(r1 * Math.sin(rad(a)), -r1 * Math.cos(rad(a)));
    g.lineTo(r2 * Math.sin(rad(a)), -r2 * Math.cos(rad(a)));
    g.stroke();
  }
  g.beginPath();
  g.arc(0, 0, 200, rad(-150), rad(-30));
  g.stroke();
  g.rotate(rad(-f.roll));
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(0, -198);
  g.lineTo(-11, -178);
  g.lineTo(11, -178);
  g.closePath();
  g.fill();
  g.restore();

  // Flight director (magenta) and the aircraft symbol (yellow).
  if (s.fgc.fd) {
    g.save();
    g.translate(cx, cy + 4);
    g.rotate(rad(f.onGround ? 0 : Math.max(-6, Math.min(6, -f.roll * 0.15))));
    g.fillStyle = COL.M;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(-130, 36);
    g.lineTo(-116, 42);
    g.lineTo(0, 12);
    g.lineTo(116, 42);
    g.lineTo(130, 36);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.fillStyle = COL.Y;
  g.strokeStyle = '#000';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx - 110, cy + 32);
  g.lineTo(cx - 55, cy + 32);
  g.lineTo(cx, cy + 14);
  g.lineTo(cx + 55, cy + 32);
  g.lineTo(cx + 110, cy + 32);
  g.closePath();
  g.fill();
  g.stroke();
  g.fillRect(cx - 190, cy - 4, 50, 8);
  g.fillRect(cx + 140, cy - 4, 50, 8);

  if (!f.onGround && f.agl < 2500) text(g, `${Math.round(f.agl / 10) * 10}`, cx, 520, COL.G, 26, 'center');

  // Glideslope.
  const ils = s.fgc.navSource === 'LOC1' ? ilsGeometry(s) : null;
  if (ils && ils.freqOk && ils.d < 25) {
    const gx = 905;
    g.fillStyle = TAPE;
    g.fillRect(gx - 14, cy - 110, 28, 220);
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    for (const d of [-2, -1, 1, 2]) {
      g.beginPath();
      g.arc(gx, cy + d * 40, 6, 0, Math.PI * 2);
      g.stroke();
    }
    const y = cy + Math.max(-2.4, Math.min(2.4, -ils.gsDev)) * 40;
    g.fillStyle = COL.G;
    g.beginPath();
    g.moveTo(gx, y - 12);
    g.lineTo(gx + 10, y);
    g.lineTo(gx, y + 12);
    g.lineTo(gx - 10, y);
    g.closePath();
    g.fill();
  }

  // Airspeed tape.
  const tx = 170,
    tw = 120,
    top = 92,
    bot = 570,
    KPX = 6;
  g.save();
  g.fillStyle = TAPE;
  g.fillRect(tx, top, tw, bot - top);
  g.beginPath();
  g.rect(tx, top, tw, bot - top);
  g.clip();
  const ias = Math.max(0, f.ias);
  // Speed bands: white flap arc (VFE 158), red barber pole above VMO 263.
  const yAt = (v: number) => cy - (v - ias) * KPX;
  g.fillStyle = '#fff';
  g.fillRect(tx + tw - 8, yAt(158), 8, yAt(84) - yAt(158));
  g.fillStyle = '#d02020';
  g.fillRect(tx + tw - 8, yAt(400), 8, yAt(263) - yAt(400));
  for (let v = Math.floor((ias - 45) / 5) * 5; v <= ias + 45; v += 5) {
    if (v < 0) continue;
    const y = yAt(v);
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(tx + tw - (v % 10 === 0 ? 24 : 14), y);
    g.lineTo(tx + tw - 8, y);
    g.stroke();
    if (v % 10 === 0 && v >= 40) text(g, String(v), tx + tw - 30, y, '#fff', 24, 'right');
  }
  const vs = kaVspeeds(s);
  const bugs: [string, number][] = [];
  if (vs.to && (f.onGround || f.agl < 1500)) bugs.push(['R', vs.to.vr], ['2', vs.to.v2]);
  if (vs.app && !f.onGround && f.agl < 4000) bugs.push(['RF', vs.app.vls], ['AP', vs.app.vapp]);
  for (const [l, v] of bugs) text(g, l, tx + tw + 2 - 12, yAt(v), COL.C, 20, 'right');
  g.fillStyle = COL.C;
  g.fillRect(tx + tw - 10, yAt(s.fgc.spd) - 10, 10, 20);
  g.restore();
  g.fillStyle = '#000';
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(tx - 4, cy - 26);
  g.lineTo(tx + 92, cy - 26);
  g.lineTo(tx + 108, cy);
  g.lineTo(tx + 92, cy + 26);
  g.lineTo(tx - 4, cy + 26);
  g.closePath();
  g.fill();
  g.stroke();
  text(g, ias < 20 ? '---' : String(Math.round(ias)), tx + 86, cy + 1, '#fff', 36, 'right');
  box(g, tx, top - 38, tw, 34, '#56616e', BAR);
  text(g, `${s.fgc.spd} KT`, tx + tw / 2, top - 20, COL.C, 22, 'center');
  box(g, tx, bot + 4, tw, 34, '#56616e', BAR);
  text(g, `GS ${Math.round(f.gs)}`, tx + tw / 2, bot + 21, '#fff', 20, 'center');
  if (vs.to && f.onGround) {
    text(g, `VR ${vs.to.vr}`, 20, 140, COL.C, 22);
    text(g, `V2 ${vs.to.v2}`, 20, 170, COL.C, 22);
  }

  // Altitude tape and vertical speed.
  const ax = 960,
    aw = 130,
    APX = 0.3;
  g.save();
  g.fillStyle = TAPE;
  g.fillRect(ax, top, aw, bot - top);
  g.beginPath();
  g.rect(ax, top, aw, bot - top);
  g.clip();
  for (let a = Math.floor((f.alt - 900) / 100) * 100; a <= f.alt + 900; a += 100) {
    const y = cy - (a - f.alt) * APX;
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(ax, y);
    g.lineTo(ax + (a % 500 === 0 ? 22 : 12), y);
    g.stroke();
    if (a % 500 === 0) text(g, String(a), ax + aw - 6, y, '#fff', 22, 'right');
  }
  const yb = cy - (s.fgc.altSel - f.alt) * APX;
  g.fillStyle = COL.C;
  g.fillRect(ax, yb - 12, 10, 24);
  g.restore();
  g.fillStyle = '#000';
  g.beginPath();
  g.moveTo(ax - 16, cy);
  g.lineTo(ax + 2, cy - 26);
  g.lineTo(ax + aw + 2, cy - 26);
  g.lineTo(ax + aw + 2, cy + 26);
  g.lineTo(ax + 2, cy + 26);
  g.closePath();
  g.fill();
  g.strokeStyle = '#fff';
  g.stroke();
  text(g, String(Math.round(f.alt / 10) * 10), ax + aw - 4, cy + 1, '#fff', 32, 'right');
  box(g, ax, top - 38, aw, 34, '#56616e', BAR);
  text(g, `${s.fgc.altSel} FT`, ax + aw / 2, top - 20, COL.C, 22, 'center');
  box(g, ax, bot + 4, aw, 34, '#56616e', BAR);
  text(g, s.fgc.baroStd ? 'STD BARO' : `${s.fgc.baro.toFixed(2)} IN`, ax + aw / 2, bot + 21, COL.C, 20, 'center');
  const vx = 1100;
  g.fillStyle = TAPE;
  g.fillRect(vx, top + 50, 44, bot - top - 100);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (const v of [-2000, -1000, 0, 1000, 2000]) {
    const y = cy - v * 0.09;
    g.beginPath();
    g.moveTo(vx, y);
    g.lineTo(vx + 12, y);
    g.stroke();
  }
  const vsy = cy - Math.max(-2400, Math.min(2400, f.vs)) * 0.09;
  g.strokeStyle = COL.G;
  g.lineWidth = 4;
  g.beginPath();
  g.moveTo(vx + 44, cy);
  g.lineTo(vx + 4, vsy);
  g.stroke();
  if (Math.abs(f.vs) > 100) text(g, `${f.vs > 0 ? '+' : ''}${Math.round(f.vs / 50) * 50}`, vx + 22, f.vs > 0 ? top + 34 : bot - 34, COL.G, 18, 'center');
  if (s.fgc.vert === 'VS') text(g, `${s.fgc.vsTarget}`, vx + 22, top + 12, COL.C, 18, 'center');

  // HSI.
  const hx = 640,
    hy = 655,
    R = 125;
  g.save();
  g.beginPath();
  g.rect(0, 52, VW, 700);
  g.clip();
  g.translate(hx, hy);
  g.fillStyle = 'rgba(10,14,20,0.85)';
  g.beginPath();
  g.arc(0, 0, R + 10, 0, Math.PI * 2);
  g.fill();
  g.rotate(rad(-f.hdg));
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (let a = 0; a < 360; a += 5) {
    g.beginPath();
    g.moveTo(0, -R);
    g.lineTo(0, -R + (a % 10 === 0 ? 14 : 7));
    g.stroke();
    if (a % 30 === 0) text(g, a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10), 0, -R + 30, '#fff', 20, 'center');
    g.rotate(rad(5));
  }
  g.restore();
  g.save();
  g.translate(hx, hy);
  g.rotate(rad(s.fgc.hdgBug - f.hdg));
  g.fillStyle = COL.C;
  g.fillRect(-11, -R - 8, 22, 11);
  g.restore();
  const leg = activeLeg(s.fms);
  let crs: number | null = null;
  let dev = 0;
  let navColor = COL.M;
  let src = 'GPS';
  let wp = '';
  if (s.fgc.navSource === 'FMS') {
    if (leg?.from) {
      const k = trackOf(f, leg);
      crs = k.course;
      dev = Math.max(-2.5, Math.min(2.5, k.xtk));
      wp = `${leg.direct ? 'D→ ' : ''}${leg.to.ident}  ${distanceNm(f, leg.to).toFixed(1)} NM`;
    } else if (leg) wp = leg.to.ident;
  } else {
    navColor = COL.G;
    src = 'LOC1';
    crs = s.fgc.crs1;
    const il = ilsGeometry(s);
    if (il && il.freqOk && il.d < 30) {
      dev = Math.max(-2.5, Math.min(2.5, il.locDev));
      wp = `${il.rw.ils!.ident}  ${il.d.toFixed(1)} NM`;
    } else wp = `${s.fms.nav1}  NO SIGNAL`;
  }
  if (crs != null) {
    g.save();
    g.translate(hx, hy);
    g.rotate(rad(crs - f.hdg));
    g.strokeStyle = navColor;
    g.fillStyle = navColor;
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(0, -R + 16);
    g.lineTo(0, -46);
    g.moveTo(0, 46);
    g.lineTo(0, R - 16);
    g.stroke();
    g.beginPath();
    g.moveTo(0, -R + 4);
    g.lineTo(-11, -R + 26);
    g.lineTo(11, -R + 26);
    g.closePath();
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    for (const d of [-2, -1, 1, 2]) {
      g.beginPath();
      g.arc(d * 30, 0, 5, 0, Math.PI * 2);
      g.stroke();
    }
    g.strokeStyle = navColor;
    g.lineWidth = 5;
    g.beginPath();
    g.moveTo(dev * 30, -42);
    g.lineTo(dev * 30, 42);
    g.stroke();
    g.restore();
  }
  g.fillStyle = '#fff';
  g.fillRect(hx - 3, hy - 16, 6, 32);
  g.fillRect(hx - 16, hy - 5, 32, 4);
  box(g, hx - 38, hy - R - 46, 76, 34, '#fff', '#000');
  text(g, String(Math.round(f.hdg) % 360 || 360).padStart(3, '0'), hx, hy - R - 28, '#fff', 26, 'center');
  text(g, src, 330, 610, navColor, 26);
  text(g, wp, 330, 645, navColor, 22);
  text(g, `HDG ${String(s.fgc.hdgBug).padStart(3, '0')}°`, 950, 610, COL.C, 24, 'right');
  if (crs != null) text(g, `CRS ${String(Math.round(crs) % 360 || 360).padStart(3, '0')}°`, 950, 645, navColor, 24, 'right');

  // Top bar: radios and the autopilot status (FMA).
  g.fillStyle = BAR;
  g.fillRect(0, 0, VW, 52);
  text(g, 'COM1', 14, 18, '#9aa4b0', 16);
  text(g, s.fms.com1, 14, 38, COL.G, 22);
  text(g, 'NAV1', VW - 14, 18, '#9aa4b0', 16, 'right');
  text(g, s.fms.nav1, VW - 14, 38, COL.G, 22, 'right');
  const m = fma(s);
  g.fillStyle = '#1e2630';
  g.fillRect(250, 4, 780, 44);
  text(g, s.fgc.ap ? (copilot ? 'AP →' : '← AP') : '', 300, 26, COL.G, 24, 'center');
  text(g, s.fgc.yd ? 'YD' : '', 370, 26, COL.G, 24, 'center');
  text(g, m.lat, 470, 26, COL.G, 26, 'center');
  text(g, m.latArmed, 560, 26, '#fff', 22, 'center');
  text(g, m.vert, 680, 26, COL.G, 26, 'center');
  text(g, m.vertArmed, 800, 26, '#fff', 22, 'center');
  text(g, m.vert === 'FLC' || m.vert === 'VFLC' ? `${s.fgc.spd}KT` : m.vert === 'VS' ? `${s.fgc.vsTarget}FPM` : '', 930, 26, COL.G, 22, 'center');

  // Bottom bar: CDI source, OAT, the parking brake.
  g.fillStyle = BAR;
  g.fillRect(0, 748, VW, 52);
  button(g, zone('TOUCH_PFD1_CDI'), `CDI ${src}`, false, navColor);
  text(g, 'OAT 15°C', 230, 774, '#fff', 20);
  text(g, `${leverLabel(s, s.levers[0])}`, VW - 20, 774, COL.C, 18, 'right');
  if (f.onGround && s.parkBrake) text(g, 'PARK BRAKE', 640, 774, COL.A, 20, 'center');
  g.restore();
}

// ───────────────────────────── MFD ─────────────────────────────

/** One arc dial of the engine strip: both engines' needles on one scale. */
function dial(g: G, x: number, y: number, r: number, label: string, unit: string, v: [number, number], max: number, red: number, fmt: (n: number) => string) {
  const a0 = Math.PI * 0.8,
    a1 = Math.PI * 2.2;
  const at = (n: number) => a0 + (a1 - a0) * Math.max(0, Math.min(1, n / max));
  g.lineWidth = 10;
  g.strokeStyle = '#2f7d32';
  g.beginPath();
  g.arc(x, y, r, a0, at(red));
  g.stroke();
  g.strokeStyle = '#c62828';
  g.beginPath();
  g.arc(x, y, r, at(red), a1);
  g.stroke();
  for (const [i, n] of v.entries()) {
    const a = at(n);
    g.fillStyle = '#fff';
    g.beginPath();
    g.moveTo(x + Math.cos(a) * (r + 10), y + Math.sin(a) * (r + 10));
    g.lineTo(x + Math.cos(a + 0.12) * (r - 14), y + Math.sin(a + 0.12) * (r - 14));
    g.lineTo(x + Math.cos(a - 0.12) * (r - 14), y + Math.sin(a - 0.12) * (r - 14));
    g.closePath();
    g.fill();
    text(g, i ? 'R' : 'L', x + Math.cos(a) * (r - 30), y + Math.sin(a) * (r - 30), '#000', 14, 'center', 800);
  }
  text(g, label, x, y - 8, '#fff', 20, 'center');
  text(g, unit, x, y + 14, '#9aa4b0', 14, 'center');
  box(g, x - r - 6, y + r * 0.45, r, 32, '#56616e', '#000');
  box(g, x + 6, y + r * 0.45, r, 32, '#56616e', '#000');
  text(g, fmt(v[0]), x - 12, y + r * 0.45 + 17, COL.G, 22, 'right');
  text(g, fmt(v[1]), x + r, y + r * 0.45 + 17, COL.G, 22, 'right');
}

function eis(g: G, s: SimState) {
  const t = s.sys.turboprop!;
  const [e1, e2] = s.eng;
  const x = (MFD.eis.x0 + MFD.eis.x1) / 2;
  g.fillStyle = '#05080c';
  g.fillRect(MFD.eis.x0, 0, MFD.eis.x1, VH);
  g.strokeStyle = '#2b3440';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(MFD.eis.x1, 0);
  g.lineTo(MFD.eis.x1, VH);
  g.stroke();
  dial(g, x, 82, 78, 'TRQ', '%', [t.torque[0], t.torque[1]], 120, 100, (n) => String(Math.round(n)));
  dial(g, x, 262, 78, 'ITT', '°C', [e1.itt, e2.itt], 1000, 820, (n) => String(Math.round(n)));
  dial(g, x, 442, 78, 'PROP', 'RPM', [t.rpm[0], t.rpm[1]], 2000, 1735, (n) => String(Math.round(n / 10) * 10));
  const row = (label: string, a: string, b: string, y: number, c = COL.G) => {
    text(g, a, 70, y, c, 22, 'right');
    text(g, label, x, y, '#fff', 17, 'center');
    text(g, b, MFD.eis.x1 - 70, y, c, 22, 'left');
  };
  const ff = (i: number) => (s.eng[i].running ? Math.round(160 + (s.eng[i].n1 - 62) * 7.5) : 0);
  row('N1 %', e1.n1.toFixed(1), e2.n1.toFixed(1), 572);
  row('FF PPH', String(ff(0)), String(ff(1)), 604);
  row('OIL PSI', e1.running ? '105' : e1.n1 > 10 ? '40' : '0', e2.running ? '105' : e2.n1 > 10 ? '40' : '0', 636);
  row('FUEL LB', String(Math.round(s.flight.fuelLb / 2)), String(Math.round(s.flight.fuelLb / 2)), 668);
  const cond = (c: number) => ['CUTOFF', 'LO IDLE', 'HI IDLE'][c] ?? '';
  row('COND', cond(t.cond[0]), cond(t.cond[1]), 700, '#fff');
  text(g, `FLAPS ${KINGAIR_PROFILE.flapLabel(s.flaps)}`, 20, 738, '#fff', 18);
  text(g, s.trim === 'TO' ? 'TRIM T/O' : 'TRIM ---', MFD.eis.x1 - 20, 738, s.trim === 'TO' ? COL.G : COL.D, 18, 'right');
  const gen = (i: number) => (t.gen[i] && s.eng[i].running ? 'GEN' : 'GEN OFF');
  text(g, gen(0), 20, 768, t.gen[0] && e1.running ? COL.G : COL.A, 18);
  text(g, gen(1), MFD.eis.x1 - 20, 768, t.gen[1] && e2.running ? COL.G : COL.A, 18, 'right');
  if (t.autofeather) text(g, 'AF ARM', x, 768, COL.G, 18, 'center');
  else if (t.autofeatherTest) text(g, 'AF TEST', x, 768, COL.Y, 18, 'center');
  if (e1.starting || e2.starting) text(g, `START ${e1.starting ? 'L' : ''}${e2.starting ? ' R' : ''}`, x, 550, COL.Y, 18, 'center');
}

function map(g: G, s: SimState) {
  const f = s.flight;
  const { x0, x1, y0, y1 } = MFD.map;
  const w = x1 - x0,
    h = y1 - y0;
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();
  g.fillStyle = '#0d1a12';
  g.fillRect(x0, y0, w, h);
  const leg = activeLeg(s.fms);
  const legs = leg?.legs ?? [];
  const range = mapRange(s);
  const m = s.sys.map!;
  const north = KA_MAP.formats[m.format] === 'NORTH UP';
  const ox = x0 + w / 2,
    oy = y0 + h * 0.62,
    rpx = h * 0.42;
  const scale = rpx / range;
  const up = north ? 0 : f.hdg;
  const toXY = (p: { lat: number; lon: number }) => {
    const { e, n } = localEN(f, p);
    const a = rad(up);
    const ex = (e / 1852) * scale,
      ny = (n / 1852) * scale;
    return { x: ox + ex * Math.cos(a) - ny * Math.sin(a), y: oy - (ex * Math.sin(a) + ny * Math.cos(a)) };
  };
  g.strokeStyle = '#3e5a48';
  g.lineWidth = 2;
  g.beginPath();
  g.arc(ox, oy, rpx, 0, Math.PI * 2);
  g.stroke();
  for (let a = 0; a < 360; a += 30) {
    const rel = a - up;
    const [sx, sy] = [Math.sin(rad(rel)), -Math.cos(rad(rel))];
    text(g, a % 90 ? String(a / 10) : 'NESW'[a / 90], ox + sx * (rpx - 18), oy + sy * (rpx - 18), '#c3d6c8', 18, 'center');
  }
  text(g, `${range} NM`, ox + rpx * 0.7, oy - rpx * 0.72, '#c3d6c8', 18, 'center');
  const route = currentRoute();
  for (const a of AIRPORTS) {
    const own = a === route.origin || a === route.dest;
    if (!own && (range > 80 || distanceNm(f, a) > range * 1.5)) continue;
    const p = toXY(a);
    g.strokeStyle = own ? COL.C : '#6fa8c0';
    g.lineWidth = 2;
    g.beginPath();
    g.arc(p.x, p.y, own ? 9 : 6, 0, Math.PI * 2);
    g.stroke();
    text(g, a.ident, p.x + 12, p.y + 14, own ? COL.C : '#6fa8c0', own ? 18 : 15);
  }
  const line = (a: { x: number; y: number }, b: { x: number; y: number }, active: boolean) => {
    g.strokeStyle = active ? COL.M : '#fff';
    g.lineWidth = active ? 4 : 3;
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
    g.moveTo(p.x, p.y - 8);
    g.lineTo(p.x + 8, p.y);
    g.lineTo(p.x, p.y + 8);
    g.lineTo(p.x - 8, p.y);
    g.closePath();
    g.fill();
    text(g, l.ident, p.x + 11, p.y - 12, c, 17);
  }
  // Top of descent: a circle on the track with its label (the FMS core's T/D).
  const tod = legs.length ? topOfDescent(s.fms, f, legs) : null;
  if (tod) {
    const p = toXY(tod);
    g.strokeStyle = COL.C;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(p.x, p.y, 7, 0, Math.PI * 2);
    g.stroke();
    text(g, 'TOD', p.x + 11, p.y - 12, COL.C, 17);
  }
  const me = toXY(f);
  g.save();
  g.translate(me.x, me.y);
  g.rotate(rad(f.hdg - up));
  g.fillStyle = '#fff';
  g.strokeStyle = '#000';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(0, -22);
  g.lineTo(-14, 14);
  g.lineTo(0, 6);
  g.lineTo(14, 14);
  g.closePath();
  g.fill();
  g.stroke();
  g.restore();
  button(g, zone('TOUCH_MFD_ORIENT'), KA_MAP.formats[m.format] ?? 'HDG UP');
  button(g, zone('TOUCH_MFD_RANGE_IN'), '+');
  button(g, zone('TOUCH_MFD_RANGE_OUT'), '−');
  text(g, m.range ? '' : 'AUTO', 740, 218, COL.C, 16, 'center');
  text(g, navDataLabel(), x1 - 10, y1 - 16, COL.Y, 14, 'right');
  if (leg) text(g, `${leg.direct ? 'D→ ' : ''}${leg.to.ident}  ${distanceNm(f, leg.to).toFixed(1)} NM`, x0 + 12, y1 - 18, COL.M, 20);
  g.restore();
}

function fplPane(g: G, s: SimState) {
  const p = MFD.fpl;
  const scr = renderFms(s.fms, fmsContext(s));
  g.fillStyle = '#0a0e13';
  g.fillRect(p.x0, 0, p.x1 - p.x0, MFD.bar.y0);
  g.fillStyle = BAR;
  g.fillRect(p.x0, 0, p.x1 - p.x0, p.title);
  const put = (segs: Seg[] | undefined, x: number, y: number, align: CanvasTextAlign, label: boolean) => {
    if (!segs?.length) return;
    const t = segs.map((x) => x.t).join('');
    const c = SEG[segs[0].c ?? 'w'];
    text(g, t, x, y, label ? '#9aa4b0' : c, label || segs[0].s ? 18 : 25, align);
  };
  const half = (p.x0 + p.x1) / 2;
  put(scr.title.left, p.x0 + 14, p.title / 2, 'left', false);
  put(scr.title.center, half, p.title / 2, 'center', false);
  if (scr.title.right) text(g, scr.title.right.map((x) => x.t).join(''), 1105, p.title / 2, '#9aa4b0', 18, 'right');
  for (const n of ['PREV', 'NEXT']) button(g, zone(`TOUCH_MFD_${n}`), zone(`TOUCH_MFD_${n}`).label!);
  scr.rows.forEach((r, i) => {
    const y = p.title + i * p.rowH;
    const has = (side: 'left' | 'right') => !!(r.label[side]?.length || r.data[side]?.length);
    for (const side of ['left', 'right'] as const) {
      if (!has(side)) continue;
      const z = zone(`TOUCH_MFD_${side === 'left' ? 'L' : 'R'}${i + 1}`);
      g.fillStyle = '#18202a';
      g.fillRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
      g.strokeStyle = '#34404d';
      g.lineWidth = 2;
      g.strokeRect(z.x0, z.y0, z.x1 - z.x0, z.y1 - z.y0);
    }
    put(r.label.left, p.x0 + 18, y + 28, 'left', true);
    put(r.data.left, p.x0 + 18, y + 64, 'left', false);
    put(r.label.right, p.x1 - 18, y + 28, 'right', true);
    put(r.data.right, p.x1 - 18, y + 64, 'right', false);
    put(r.label.center, half, y + 28, 'center', true);
    put(r.data.center, half, y + 64, 'center', false);
  });
  g.fillStyle = '#18202a';
  g.fillRect(p.x0 + 6, p.entryY + 8, 380, p.entryH - 14);
  text(g, 'ENTRY', p.x0 + 16, p.entryY + 30, '#9aa4b0', 14);
  put(scr.scratch, p.x0 + 90, p.entryY + 30, 'left', false);
  button(g, zone('TOUCH_MFD_BKSP'), 'BKSP');
  if (scr.exec) text(g, 'TOUCH ACTIVATE', half, p.entryY - 14, COL.Y, 16, 'center');
}

export function drawMfd(g: G, W: number, H: number, s: SimState) {
  units(g, W, H);
  g.fillStyle = '#000';
  g.fillRect(0, 0, VW, VH);
  eis(g, s);
  map(g, s);
  fplPane(g, s);
  g.fillStyle = BAR;
  g.fillRect(MFD.map.x0, MFD.bar.y0, VW - MFD.map.x0, VH - MFD.bar.y0);
  const page = s.fms.page;
  const on: Record<string, boolean> = {
    TOUCH_MFD_FPL: page === 'FPL',
    TOUCH_MFD_PROC: page === 'PROC' || page === 'DEP' || page === 'APR',
    TOUCH_MFD_DIR: page === 'DIR',
    TOUCH_MFD_VSPD: page === 'VSPD',
    TOUCH_MFD_RADIO: page === 'RADIO',
  };
  for (const z of TOUCH_ZONES) if (z.screen === 'mfd' && z.y0 >= MFD.bar.y0) button(g, z, z.label!, on[z.name]);
  g.restore();
}

// ───────────────────────────── standby ─────────────────────────────

/** The standby attitude display (speed, attitude, altitude). */
export function drawStby(g: G, W: number, H: number, s: SimState) {
  const f = s.flight;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const cx = W / 2,
    cy = H / 2 + 6,
    k = H / 350;
  g.save();
  g.beginPath();
  g.rect(W * 0.18, 30 * k, W * 0.64, H - 60 * k);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * 5 * k;
  g.fillStyle = SKY;
  g.fillRect(-W, -H * 2 + off, W * 2, H * 2);
  g.fillStyle = GROUND;
  g.fillRect(-W, off, W * 2, H * 2);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (let p = -20; p <= 20; p += 10) {
    g.beginPath();
    g.moveTo(-(p ? 26 : W) * k, off - p * 5 * k);
    g.lineTo((p ? 26 : W) * k, off - p * 5 * k);
    g.stroke();
  }
  g.restore();
  g.fillStyle = COL.Y;
  g.fillRect(cx - 56 * k, cy - 3, 36 * k, 6);
  g.fillRect(cx + 20 * k, cy - 3, 36 * k, 6);
  g.fillRect(cx - 4, cy - 4, 8, 8);
  g.font = `600 ${Math.round(24 * k)}px ${FONT}`;
  box(g, 4, cy - 20 * k, W * 0.16, 40 * k);
  text(g, f.ias < 20 ? '---' : String(Math.round(f.ias)), W * 0.16, cy, '#fff', 24 * k, 'right');
  box(g, W * 0.83, cy - 20 * k, W * 0.165, 40 * k);
  text(g, String(Math.round(f.alt / 10) * 10), W - 8, cy, '#fff', 22 * k, 'right');
  text(g, s.fgc.baroStd ? 'STD' : `${s.fgc.baro.toFixed(2)}`, W * 0.91, 18 * k, COL.C, 16 * k, 'center');
  text(g, 'STBY', W * 0.09, 18 * k, '#9aa4b0', 15 * k, 'center');
  text(g, `${String(Math.round(f.hdg) % 360 || 360).padStart(3, '0')}°`, cx, H - 16 * k, '#fff', 20 * k, 'center');
}
