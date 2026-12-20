/**
 * 2D drawing of the simulated G3000 displays of the TBM 930: PFD, MFD (engine indication strip and
 * map), the GTC touch controller and the two standby instruments. Simplified look, driven by the
 * trainer simulation. No images, gradients or Path2D (see src/displays/lib.ts).
 */
import { AIRPORTS, distanceNm, localEN, navDataLabel } from '../../sim/navdb';
import { currentRoute } from '../../sim/route';
import { activeLeg, trackOf } from '../../sim/lnav';
import { topOfDescent } from '../../fms/descent';
import { COL, FONT, rad, text, box, type G } from '../../displays/lib';
import { leverLabel } from '..';
import { ilsGeometry, type SimState } from '../../sim/sim';
import { renderFms } from '../../fms/unit';
import { fmsContext } from '../../sim/sim';
import { mapRange } from '../../systems/map';
import type { Color, Seg } from '../../fms/types';
import { gtcOf } from './gtc';
import { TBM_MAP, tbmVspeeds, busOn } from './sim';
import { GTC_ENTRY, GTC_KEY_LABEL, GTC_TITLE, gtcButton, gtcKeys, type Rect } from './layout';

const BG = '#000';
const EDGE = '#59636e';
const hdg3 = (v: number) => String(Math.round(v) % 360 || 360).padStart(3, '0');
const clampN = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Softkey captions along the bottom of the PFD and MFD (index 0 = key 1, the leftmost). */
export const PFD_SOFTKEYS = ['', 'PFD MAP', 'TRAFFIC', 'SENSORS', 'NAV SRC', 'BRG1', 'BRG2', 'OBS', 'WX LGND', '', 'DME', ''];
export const MFD_SOFTKEYS = ['', 'MAP', 'ORIENT', 'DCLTR', 'WX', 'RNG −', 'RNG +', 'NRST', '', '', 'CHKLST', ''];

function softkeys(g: G, W: number, H: number, labels: string[], on: (i: number) => string | null) {
  const w = W / 12;
  g.fillStyle = '#0d1014';
  g.fillRect(0, H - 22, W, 22);
  labels.forEach((l, i) => {
    if (!l) return;
    const val = on(i);
    box(g, i * w + 3, H - 20, w - 6, 18, EDGE, val ? '#24303d' : '#0d1014');
    text(g, val ?? l, i * w + w / 2, H - 11, val ? COL.C : '#fff', 11, 'center');
  });
}

// ───────────────────────────── PFD ─────────────────────────────

function fma(s: SimState) {
  const f = s.fgc;
  if (!f.fd && !f.ap) return { lat: '', latArmed: '', vert: '', vertArmed: '', ref: '' };
  const vert = f.vert === 'VPTH' ? 'VPTH' : f.vert === 'ALTS' ? 'ALTS' : f.vert === 'GS' ? 'GS' : f.vert;
  const ref = f.vert === 'VS' ? `${f.vsTarget > 0 ? '↑' : f.vsTarget < 0 ? '↓' : ''}${Math.abs(f.vsTarget)}FPM` : f.vert === 'FLC' ? `${f.spd}KT` : f.vert === 'ALT' ? `${f.holdAlt}FT` : '';
  return {
    lat: f.lat === 'NAV' ? 'GPS' : f.lat,
    latArmed: f.latArmed ?? '',
    vert,
    vertArmed: f.vertArmed.map((m) => (f.vnav && m === 'ALTS' ? 'ALTV' : m === 'VPTH' ? 'VPTH' : m)).join(' '),
    ref,
  };
}

export function drawPfd(g: G, W: number, H: number, s: SimState) {
  const f = s.flight;
  g.fillStyle = BG;
  g.fillRect(0, 0, W, H);
  const cx = W / 2;
  const cy = 250;
  const PX = 8;

  // Attitude: sky and ground across the whole display.
  g.save();
  g.beginPath();
  g.rect(0, 64, W, H - 86);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * PX;
  g.fillStyle = '#2c6fd6';
  g.fillRect(-900, -1200 + off, 1800, 1200);
  g.fillStyle = '#7b5527';
  g.fillRect(-900, off, 1800, 1200);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(-900, off);
  g.lineTo(900, off);
  g.stroke();
  for (let p = -25; p <= 25; p += 2.5) {
    if (p === 0) continue;
    const y = off - p * PX;
    if (Math.abs(y) > 150) continue;
    const w = p % 10 === 0 ? 60 : p % 5 === 0 ? 32 : 14;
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

  // Roll scale and pointer.
  g.save();
  g.translate(cx, cy);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (const a of [-60, -45, -30, -20, -10, 0, 10, 20, 30, 45, 60]) {
    const r2 = a % 30 === 0 ? 182 : 174;
    g.beginPath();
    g.moveTo(166 * Math.sin(rad(a)), -166 * Math.cos(rad(a)));
    g.lineTo(r2 * Math.sin(rad(a)), -r2 * Math.cos(rad(a)));
    g.stroke();
  }
  g.rotate(rad(-f.roll));
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(0, -164);
  g.lineTo(-9, -148);
  g.lineTo(9, -148);
  g.closePath();
  g.fill();
  g.restore();

  // Flight director command bars (magenta) and the aircraft symbol (yellow).
  if (s.fgc.fd) {
    g.save();
    g.translate(cx, cy + 5);
    g.rotate(rad(f.onGround ? 0 : clampN(-f.roll * 0.15, -6, 6)));
    g.fillStyle = COL.M;
    g.beginPath();
    g.moveTo(0, 0);
    g.lineTo(-110, 30);
    g.lineTo(-98, 34);
    g.lineTo(0, 10);
    g.lineTo(98, 34);
    g.lineTo(110, 30);
    g.closePath();
    g.fill();
    g.restore();
  }
  g.fillStyle = COL.Y;
  g.strokeStyle = '#000';
  g.lineWidth = 1.5;
  g.beginPath();
  g.moveTo(cx, cy);
  g.lineTo(cx - 92, cy + 28);
  g.lineTo(cx - 46, cy + 28);
  g.lineTo(cx, cy + 12);
  g.lineTo(cx + 46, cy + 28);
  g.lineTo(cx + 92, cy + 28);
  g.closePath();
  g.fill();
  g.stroke();

  // Glideslope.
  const ils = s.fgc.navSource === 'LOC1' ? ilsGeometry(s) : null;
  if (ils && ils.freqOk && ils.d < 25) {
    const gx = 655;
    for (const d of [-2, -1, 1, 2]) {
      g.strokeStyle = '#fff';
      g.beginPath();
      g.arc(gx, cy + d * 30, 4, 0, Math.PI * 2);
      g.stroke();
    }
    const y = cy + clampN(-ils.gsDev, -2.4, 2.4) * 30;
    g.fillStyle = COL.G;
    g.beginPath();
    g.moveTo(gx, y - 9);
    g.lineTo(gx + 7, y);
    g.lineTo(gx, y + 9);
    g.lineTo(gx - 7, y);
    g.closePath();
    g.fill();
  }

  // Airspeed tape.
  const tx = 170;
  const tw = 90;
  const top = 92;
  const bot = 412;
  const KPX = 4.4;
  g.save();
  g.fillStyle = 'rgba(30,34,40,0.85)';
  g.fillRect(tx, top, tw, bot - top);
  g.beginPath();
  g.rect(tx, top, tw, bot - top);
  g.clip();
  const ias = Math.max(0, f.ias);
  for (let v = Math.floor((ias - 40) / 5) * 5; v <= ias + 40; v += 5) {
    if (v < 20) continue;
    const y = cy - (v - ias) * KPX;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.moveTo(tx + tw - (v % 10 === 0 ? 16 : 9), y);
    g.lineTo(tx + tw, y);
    g.stroke();
    if (v % 10 === 0) text(g, String(v), tx + tw - 22, y, '#fff', 19, 'right');
  }
  // Overspeed (VMO 266 kt) and flap limits.
  g.fillStyle = '#d33';
  const vmo = s.flaps === 34 ? 122 : s.flaps === 10 ? 178 : 266;
  const yv = cy - (vmo - ias) * KPX;
  if (yv > top) g.fillRect(tx + tw - 6, top, 6, Math.min(bot, yv) - top);
  const { b, toSet, appSet } = tbmVspeeds(s);
  const bugs: [string, number][] = [];
  if (toSet && (f.onGround || f.agl < 1500)) bugs.push(['R', b.vr], ['X', b.vx], ['Y', b.vy]);
  if (appSet && !f.onGround) bugs.push(['AP', b.vapp], ['RF', b.vref]);
  for (const [l, v] of bugs) {
    const y = cy - (v - ias) * KPX;
    box(g, tx + tw - 30, y - 9, 28, 18, COL.C, '#000');
    text(g, l, tx + tw - 16, y, COL.C, 13, 'center');
  }
  if (s.fgc.vert === 'FLC') {
    const ys = cy - (s.fgc.spd - ias) * KPX;
    g.fillStyle = COL.C;
    g.fillRect(tx + tw - 8, ys - 8, 8, 16);
  }
  g.restore();
  g.fillStyle = '#000';
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  g.beginPath();
  g.moveTo(tx - 4, cy - 20);
  g.lineTo(tx + 70, cy - 20);
  g.lineTo(tx + 82, cy);
  g.lineTo(tx + 70, cy + 20);
  g.lineTo(tx - 4, cy + 20);
  g.closePath();
  g.fill();
  g.stroke();
  text(g, ias < 20 ? '---' : String(Math.round(ias)), tx + 66, cy + 1, '#fff', 28, 'right');
  if (s.fgc.vert === 'FLC') text(g, `${s.fgc.spd} KT`, tx + tw / 2, top - 12, COL.C, 18, 'center');
  text(g, `TAS ${Math.round(f.gs)}KT`, tx + tw / 2, bot + 14, '#fff', 14, 'center');

  // Altitude tape and VSI.
  const ax = 690;
  const aw = 96;
  const APX = 0.22;
  g.save();
  g.fillStyle = 'rgba(30,34,40,0.85)';
  g.fillRect(ax, top, aw, bot - top);
  g.beginPath();
  g.rect(ax, top, aw, bot - top);
  g.clip();
  for (let a = Math.floor((f.alt - 800) / 100) * 100; a <= f.alt + 800; a += 100) {
    const y = cy - (a - f.alt) * APX;
    g.strokeStyle = '#fff';
    g.beginPath();
    g.moveTo(ax, y);
    g.lineTo(ax + (a % 500 === 0 ? 16 : 9), y);
    g.stroke();
    if (a % 500 === 0) text(g, String(a), ax + aw - 6, y, '#fff', 18, 'right');
  }
  const yb = cy - (s.fgc.altSel - f.alt) * APX;
  g.fillStyle = COL.C;
  g.fillRect(ax, clampN(yb, top, bot) - 10, 8, 20);
  const mins = gtcOf(s.fms).minimums;
  if (mins != null) {
    const ym = cy - (mins - f.alt) * APX;
    g.strokeStyle = COL.C;
    g.beginPath();
    g.moveTo(ax, ym);
    g.lineTo(ax + 24, ym);
    g.stroke();
    text(g, 'MIN', ax + 28, ym, COL.C, 12);
  }
  g.restore();
  g.fillStyle = '#000';
  g.beginPath();
  g.moveTo(ax - 12, cy);
  g.lineTo(ax + 2, cy - 20);
  g.lineTo(ax + aw + 2, cy - 20);
  g.lineTo(ax + aw + 2, cy + 20);
  g.lineTo(ax + 2, cy + 20);
  g.closePath();
  g.fill();
  g.strokeStyle = '#fff';
  g.stroke();
  text(g, String(Math.round(f.alt / 10) * 10), ax + aw - 4, cy + 1, '#fff', 25, 'right');
  text(g, `${s.fgc.altSel}FT`, ax + aw / 2, top - 12, COL.C, 18, 'center');
  text(g, s.fgc.baroStd ? 'STD BARO' : `${s.fgc.baro.toFixed(2)}IN`, ax + aw / 2, bot + 14, COL.C, 15, 'center');
  const vx = 792;
  g.fillStyle = 'rgba(30,34,40,0.85)';
  g.fillRect(vx, top + 40, 30, bot - top - 80);
  const vsy = cy - clampN(f.vs, -2000, 2000) * 0.06;
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(vx, vsy);
  g.lineTo(vx + 12, vsy - 8);
  g.lineTo(vx + 30, vsy - 8);
  g.lineTo(vx + 30, vsy + 8);
  g.lineTo(vx + 12, vsy + 8);
  g.closePath();
  g.fill();
  if (Math.abs(f.vs) > 100) text(g, `${Math.round(f.vs / 50) * 50}`, vx + 15, vsy, '#000', 11, 'center');
  if (s.fgc.vert === 'VS') text(g, `${s.fgc.vsTarget}`, vx + 15, top + 26, COL.C, 13, 'center');

  // Radio altitude.
  if (!f.onGround && f.agl < 2500) text(g, `${Math.round(f.agl / 10) * 10}`, cx, 395, COL.G, 22, 'center');

  // HSI.
  const hx = cx;
  const hy = 500;
  const R = 92;
  g.save();
  g.translate(hx, hy);
  g.fillStyle = 'rgba(14,18,24,0.92)';
  g.beginPath();
  g.arc(0, 0, R + 10, 0, Math.PI * 2);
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
    if (a % 30 === 0) text(g, a === 0 ? 'N' : a === 90 ? 'E' : a === 180 ? 'S' : a === 270 ? 'W' : String(a / 10), 0, -R + 24, '#fff', 15, 'center');
    g.rotate(rad(5));
  }
  g.restore();
  g.save();
  g.translate(hx, hy);
  g.rotate(rad(s.fgc.hdgBug - f.hdg));
  g.fillStyle = COL.C;
  g.fillRect(-9, -R - 7, 18, 9);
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
      dev = clampN(k.xtk, -2.5, 2.5);
      wp = `${leg.direct ? 'DIR ' : ''}${leg.to.ident}  ${distanceNm(f, leg.to).toFixed(1)}NM`;
    } else if (leg) wp = leg.to.ident;
  } else {
    navColor = COL.G;
    src = 'LOC1';
    crs = s.fgc.crs1;
    const il = ilsGeometry(s);
    if (il && il.freqOk && il.d < 30) {
      dev = clampN(il.locDev, -2.5, 2.5);
      wp = `${il.rw.ils!.ident} ${il.d.toFixed(1)}NM`;
    } else wp = `${s.fms.nav1} NO SIGNAL`;
  }
  if (crs != null) {
    g.save();
    g.translate(hx, hy);
    g.rotate(rad(crs - f.hdg));
    g.strokeStyle = navColor;
    g.fillStyle = navColor;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(0, -R + 12);
    g.lineTo(0, -34);
    g.moveTo(0, 34);
    g.lineTo(0, R - 12);
    g.stroke();
    g.beginPath();
    g.moveTo(0, -R + 2);
    g.lineTo(-8, -R + 18);
    g.lineTo(8, -R + 18);
    g.closePath();
    g.fill();
    g.strokeStyle = '#fff';
    g.lineWidth = 2;
    for (const d of [-2, -1, 1, 2]) {
      g.beginPath();
      g.arc(d * 22, 0, 3.5, 0, Math.PI * 2);
      g.stroke();
    }
    g.strokeStyle = navColor;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(dev * 22, -30);
    g.lineTo(dev * 22, 30);
    g.stroke();
    g.restore();
  }
  g.fillStyle = '#fff';
  g.fillRect(hx - 2, hy - 12, 4, 24);
  g.fillRect(hx - 12, hy - 3, 24, 3);
  box(g, hx - 28, hy - R - 36, 56, 24);
  text(g, hdg3(f.hdg), hx, hy - R - 23, '#fff', 19, 'center');
  text(g, src, hx - 150, hy - 50, navColor, 18, 'right');
  text(g, wp, hx - 150, hy - 28, navColor, 14, 'right');
  text(g, `HDG ${hdg3(s.fgc.hdgBug)}°`, hx + 150, hy - 50, COL.C, 16);
  if (crs != null) text(g, `CRS ${hdg3(crs)}°`, hx + 150, hy - 28, navColor, 16);

  // Top: NAV / COM bar, then the AFCS status (flight mode annunciator).
  g.fillStyle = '#0d1014';
  g.fillRect(0, 0, W, 30);
  text(g, `NAV1 ${s.fms.nav1}`, 10, 15, COL.G, 15);
  text(g, `COM1 ${s.fms.com1}`, W - 10, 15, COL.G, 15, 'right');
  const m = fma(s);
  g.fillStyle = '#111';
  g.fillRect(250, 30, 460, 34);
  g.strokeStyle = '#444';
  g.strokeRect(250, 30, 460, 34);
  text(g, m.lat, 262, 47, COL.G, 18);
  text(g, m.latArmed, 340, 47, '#fff', 15);
  const apyd = [s.fgc.ap ? 'AP' : '', s.fgc.yd ? 'YD' : ''].filter(Boolean).join(' ');
  text(g, apyd, 480, 47, COL.G, 18, 'center');
  text(g, m.vert, 540, 47, COL.G, 18);
  text(g, m.ref, 600, 47, COL.G, 14);
  text(g, m.vertArmed, 700, 47, '#fff', 14, 'right');
  if (s.t - s.fgc.apDiscAt < 3 && !s.fgc.ap) text(g, 'AP', 480, 47, COL.Y, 18, 'center');

  // Bottom left: wind / OAT; ground warnings.
  text(g, `OAT ${Math.round(15 - f.alt / 500)}°C`, 12, H - 40, '#fff', 14);
  if (f.onGround && s.parkBrake) text(g, 'PARK BRAKE', W - 12, H - 40, COL.A, 14, 'right');
  softkeys(g, W, H, PFD_SOFTKEYS, (i) => (i === 4 ? (s.fgc.navSource === 'FMS' ? 'GPS' : 'LOC1') : null));
}

// ───────────────────────────── MFD: engine indication (EIS) ─────────────────────────────

function arcGauge(g: G, x: number, y: number, r: number, frac: number, value: string, label: string, color: string) {
  g.lineWidth = 7;
  g.strokeStyle = '#3a434d';
  g.beginPath();
  g.arc(x, y, r, Math.PI * 0.75, Math.PI * 2.25);
  g.stroke();
  g.strokeStyle = COL.G;
  g.beginPath();
  g.arc(x, y, r, Math.PI * 0.75, Math.PI * (0.75 + 1.5 * 0.9));
  g.stroke();
  g.strokeStyle = '#d33';
  g.beginPath();
  g.arc(x, y, r, Math.PI * (0.75 + 1.5 * 0.97), Math.PI * 2.25);
  g.stroke();
  const a = Math.PI * (0.75 + 1.5 * clampN(frac, 0, 1));
  g.strokeStyle = '#fff';
  g.lineWidth = 3;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x + Math.cos(a) * (r - 2), y + Math.sin(a) * (r - 2));
  g.stroke();
  text(g, label, x, y - r - 12, '#fff', 13, 'center');
  text(g, value, x, y + r * 0.55, color, 22, 'center');
}

/** A horizontal bar gauge with a pointer. */
function bar(g: G, x: number, y: number, w: number, frac: number, label: string, value: string, color = COL.G) {
  text(g, label, x, y - 10, '#fff', 12);
  text(g, value, x + w, y - 10, color, 15, 'right');
  g.fillStyle = '#3a434d';
  g.fillRect(x, y, w, 5);
  g.fillStyle = COL.G;
  g.fillRect(x + w * 0.2, y, w * 0.65, 5);
  const p = x + w * clampN(frac, 0, 1);
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(p, y - 1);
  g.lineTo(p - 5, y - 8);
  g.lineTo(p + 5, y - 8);
  g.closePath();
  g.fill();
}

/** Crew alerting (CAS) messages: [text, colour]. */
function casMessages(s: SimState): [string, string][] {
  const e = s.eng[0];
  const t = s.sys.pt6!;
  const el = s.sys.srcElec!;
  const out: [string, string][] = [];
  if (!e.running) out.push(['OIL PRESS', '#ff3b30']);
  if (!e.running || el.gen === 0) out.push(['MAIN GEN', COL.A]);
  if (!e.running) out.push(['FUEL PRESS', COL.A]);
  if (s.flight.onGround && s.parkBrake) out.push(['PARK BRAKE', COL.A]);
  if (!t.fuelAuto && e.running) out.push(['FUEL SEL', COL.A]);
  if (t.auxBp === 2) out.push(['AUX BOOST PMP ON', '#fff']);
  if (t.starter) out.push(['STARTER', '#fff']);
  if (e.ign) out.push(['IGNITION', '#fff']);
  if (t.inertSep) out.push(['INERT SEP ON', '#fff']);
  if (!t.apTrims) out.push(['AP TRIMS OFF', '#fff']);
  return out;
}

function drawEis(g: G, x0: number, w: number, H: number, s: SimState) {
  const e = s.eng[0];
  const t = s.sys.pt6!;
  g.fillStyle = '#05080b';
  g.fillRect(x0, 0, w, H);
  g.strokeStyle = '#333';
  g.beginPath();
  g.moveTo(x0 + w, 0);
  g.lineTo(x0 + w, H);
  g.stroke();
  const cx = x0 + w / 2;
  arcGauge(g, cx, 78, 52, e.n1 / 110, `${Math.round(e.n1)}`, 'TRQ %', e.n1 > 100 ? COL.A : COL.G);
  text(g, leverLabel(s, s.levers[0]), cx, 150, COL.C, 13, 'center');
  const row = (y: number, label: string, frac: number, value: string, color = COL.G) => bar(g, x0 + 14, y, w - 28, frac, label, value, color);
  row(190, 'ITT °C', e.itt / 1000, `${Math.round(e.itt)}`, e.itt > 840 ? '#ff3b30' : e.itt > 790 ? COL.A : COL.G);
  row(228, 'PROP RPM', t.np / 2200, `${Math.round(t.np / 10) * 10}`);
  row(266, 'NG %', e.n2 / 110, e.n2.toFixed(1));
  const oilP = e.running ? 90 + e.n1 * 0.2 : e.n2 * 1.2;
  row(304, 'OIL PSI', oilP / 160, `${Math.round(oilP)}`, oilP < 60 ? '#ff3b30' : COL.G);
  row(342, 'OIL °C', 0.45, e.running || e.n2 > 5 ? '68' : '15');
  row(380, 'FUEL FLOW GPH', t.ff / 90, `${Math.round(t.ff)}`);
  const gal = s.flight.fuelLb / 6.7;
  text(g, 'FUEL QTY GAL', cx, 410, '#fff', 12, 'center');
  text(g, `L ${Math.round(gal / 2)}`, x0 + 20, 430, COL.G, 15);
  text(g, `R ${Math.round(gal / 2)}`, x0 + w - 20, 430, COL.G, 15, 'right');
  text(g, `FLAPS ${s.flaps === 0 ? 'UP' : s.flaps === 10 ? 'TO' : 'LDG'}`, x0 + 14, 456, '#fff', 13);
  text(g, s.trim === 'TO' ? 'TRIM T/O' : 'TRIM ---', x0 + w - 14, 456, s.trim === 'TO' ? COL.G : COL.D, 13, 'right');
  // CAS window.
  g.strokeStyle = '#333';
  g.strokeRect(x0 + 6, 470, w - 12, H - 500);
  casMessages(s)
    .slice(0, 6)
    .forEach(([m, c], i) => text(g, m, x0 + 14, 486 + i * 16, c, 13));
}

// ───────────────────────────── MFD: map ─────────────────────────────

function drawMap(g: G, x0: number, y0: number, w: number, h: number, s: SimState) {
  const f = s.flight;
  g.save();
  g.beginPath();
  g.rect(x0, y0, w, h);
  g.clip();
  g.fillStyle = '#0b1a10';
  g.fillRect(x0, y0, w, h);
  const leg = activeLeg(s.fms);
  const legs = leg?.legs ?? [];
  const range = mapRange(s);
  const map = s.sys.map!;
  const northUp = TBM_MAP.formats[map.format] === 'NORTH UP';
  const ox = x0 + w / 2;
  const oy = y0 + h * (northUp ? 0.5 : 0.68);
  const rpx = h * 0.42;
  const scale = rpx / range;
  const up = northUp ? 0 : f.hdg;
  const toXY = (p: { lat: number; lon: number }) => {
    const { e, n } = localEN(f, p);
    const a = rad(up);
    const ex = (e / 1852) * scale;
    const ny = (n / 1852) * scale;
    return { x: ox + ex * Math.cos(a) - ny * Math.sin(a), y: oy - (ex * Math.sin(a) + ny * Math.cos(a)) };
  };
  g.strokeStyle = '#3d5546';
  g.lineWidth = 1.5;
  g.beginPath();
  g.arc(ox, oy, rpx, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([5, 7]);
  g.beginPath();
  g.arc(ox, oy, rpx / 2, 0, Math.PI * 2);
  g.stroke();
  g.setLineDash([]);
  for (let a = 0; a < 360; a += 30) {
    const rel = a - up;
    const sx = Math.sin(rad(rel));
    const sy = -Math.cos(rad(rel));
    text(g, a % 90 ? String(a / 10) : 'NESW'[a / 90], ox + sx * (rpx + 12), oy + sy * (rpx + 12), '#c3ccd6', 13, 'center');
  }
  text(g, `${range}NM`, ox + rpx * 0.72, oy - rpx * 0.72, '#fff', 13, 'center');
  if (map.airports) {
    const route = currentRoute();
    for (const a of AIRPORTS) {
      const own = a === route.origin || a === route.dest;
      if (!own && (range > 100 || distanceNm(f, a) > range * 1.6)) continue;
      const p = toXY(a);
      g.strokeStyle = own ? COL.C : '#5aa';
      g.beginPath();
      g.arc(p.x, p.y, own ? 7 : 5, 0, Math.PI * 2);
      g.stroke();
      text(g, a.ident, p.x + 10, p.y + 12, own ? COL.C : '#5aa', own ? 14 : 12);
    }
  }
  const line = (a: { x: number; y: number }, b: { x: number; y: number }, active: boolean) => {
    g.strokeStyle = active ? COL.M : '#fff';
    g.lineWidth = active ? 4 : 2;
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
    g.strokeStyle = c;
    g.lineWidth = 2;
    g.strokeRect(p.x - 5, p.y - 5, 10, 10);
    text(g, l.ident, p.x + 9, p.y - 10, c, 13);
    if (map.data && l.alt) text(g, `${l.alt.ft}${l.alt.kind === '@' ? '' : l.alt.kind}`, p.x + 9, p.y + 6, COL.C, 11);
  }
  // Top of descent: a circle on the track with its label (the FMS core's T/D).
  const tod = legs.length ? topOfDescent(s.fms, f, legs) : null;
  if (tod) {
    const p = toXY(tod);
    g.strokeStyle = COL.C;
    g.lineWidth = 2;
    g.beginPath();
    g.arc(p.x, p.y, 6, 0, Math.PI * 2);
    g.stroke();
    text(g, 'TOD', p.x + 9, p.y - 10, COL.C, 13);
  }
  const me = toXY(f);
  g.save();
  g.translate(me.x, me.y);
  g.rotate(rad(f.hdg - up));
  g.fillStyle = '#fff';
  g.beginPath();
  g.moveTo(0, -16);
  g.lineTo(-11, 10);
  g.lineTo(0, 5);
  g.lineTo(11, 10);
  g.closePath();
  g.fill();
  g.restore();
  text(g, northUp ? 'NORTH UP' : 'HDG UP', x0 + w - 10, y0 + 14, '#fff', 13, 'right');
  text(g, map.range ? '' : 'AUTO RANGE', x0 + w - 10, y0 + 32, COL.C, 12, 'right');
  text(g, navDataLabel(), x0 + 10, y0 + h - 12, COL.Y, 11);
  g.restore();
}

export function drawMfd(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = BG;
  g.fillRect(0, 0, W, H);
  const eisW = 210;
  drawEis(g, 0, eisW, H - 22, s);
  // Navigation data bar.
  const f = s.flight;
  const leg = activeLeg(s.fms);
  g.fillStyle = '#0d1014';
  g.fillRect(eisW + 1, 0, W - eisW, 30);
  const field = (i: number, label: string, value: string, c: string = COL.M) => {
    const x = eisW + 16 + i * 180;
    text(g, label, x, 15, '#fff', 13);
    text(g, value, x + 44, 15, c, 15);
  };
  field(0, 'GS', `${Math.round(f.gs)}KT`, COL.G);
  field(1, 'DTK', leg?.from ? `${hdg3(trackOf(f, leg).course)}°` : '___°');
  field(2, 'TRK', `${hdg3(f.hdg)}°`, COL.G);
  field(3, 'DIS', leg ? `${distanceNm(f, leg.to).toFixed(1)}NM` : '__._NM');
  drawMap(g, eisW + 1, 30, W - eisW - 1, H - 52, s);
  softkeys(g, W, H, MFD_SOFTKEYS, (i) => (i === 2 ? TBM_MAP.formats[s.sys.map!.format] : null));
}

// ───────────────────────────── GTC ─────────────────────────────

const GTC_COLOR: Record<Color, string> = { w: '#fff', g: COL.G, c: COL.C, m: COL.M, y: COL.Y, a: COL.A, d: '#6b7480' };
const segText = (segs?: Seg[]) => (segs ?? []).map((x) => x.t).join('');

export function drawGtc(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#0a0d11';
  g.fillRect(0, 0, W, H);
  const scr = renderFms(s.fms, fmsContext(s));
  const px = (r: Rect) => ({ x: r.x * W, y: r.y * H, w: r.w * W, h: r.h * H });
  // Title bar.
  const t = px(GTC_TITLE);
  g.fillStyle = '#1d2733';
  g.fillRect(t.x, t.y, t.w, t.h);
  text(g, segText(scr.title.left), 12, t.h / 2, '#fff', 20);
  text(g, segText(scr.title.right), W - 12, t.h / 2, '#fff', 16, 'right');
  text(g, 'MFD', W / 2, t.h / 2, COL.C, 14, 'center');
  // Buttons (each row: caption small at top, value below).
  scr.rows.forEach((row, i) => {
    for (const side of ['left', 'right'] as const) {
      const cap = row.label[side];
      const val = row.data[side];
      if (!cap && !val) continue;
      const r = px(gtcButton(side === 'left' ? 'L' : 'R', i + 1));
      const capC = cap?.[0]?.c ?? 'w';
      const sel = capC === 'y';
      const dim = capC === 'd';
      const plain = !cap?.[0]?.t && !!val;
      g.fillStyle = sel ? '#1f4a66' : dim ? '#12161b' : plain ? '#0a0d11' : '#26303b';
      g.fillRect(r.x, r.y, r.w, r.h);
      g.strokeStyle = sel ? COL.C : dim ? '#2a3038' : '#4a5663';
      g.lineWidth = sel ? 3 : 1.5;
      g.strokeRect(r.x, r.y, r.w, r.h);
      text(g, segText(cap), r.x + r.w / 2, r.y + r.h * 0.3, GTC_COLOR[capC], 13, 'center');
      if (val?.length) text(g, segText(val), r.x + r.w / 2, r.y + r.h * 0.68, GTC_COLOR[val[0].c ?? 'w'], 17, 'center');
    }
    const center = row.data.center ?? row.label.center;
    if (center?.length) {
      const r = px(gtcButton('L', i + 1));
      text(g, segText(center), px(gtcButton('R', i + 1)).x - 2, r.y + r.h / 2, GTC_COLOR[center[0].c ?? 'w'], 13, 'center');
    }
  });
  // Entry line and keypad.
  const e = px(GTC_ENTRY);
  g.fillStyle = '#000';
  g.fillRect(e.x, e.y, e.w, e.h);
  g.strokeStyle = COL.C;
  g.lineWidth = 1.5;
  g.strokeRect(e.x, e.y, e.w, e.h);
  g.save();
  g.beginPath();
  g.rect(e.x, e.y, e.w, e.h);
  g.clip();
  let x = e.x + 8;
  for (const seg of scr.scratch) {
    g.font = `600 ${seg.s ? 13 : 18}px ${FONT}`;
    g.fillStyle = GTC_COLOR[seg.c ?? 'w'];
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(seg.t, x, e.y + e.h / 2);
    x += g.measureText(seg.t).width;
  }
  g.restore();
  for (const { key, r } of gtcKeys()) {
    const k = px(r);
    const enter = key === 'ENT';
    g.fillStyle = enter ? '#1f5a3a' : '#26303b';
    g.fillRect(k.x, k.y, k.w, k.h);
    g.strokeStyle = '#4a5663';
    g.lineWidth = 1;
    g.strokeRect(k.x, k.y, k.w, k.h);
    const label = GTC_KEY_LABEL[key] ?? key;
    text(g, label, k.x + k.w / 2, k.y + k.h / 2, '#fff', label.length > 2 ? 12 : 17, 'center');
  }
  if (scr.exec) text(g, 'ACTIVATE?', e.x + e.w - 8, e.y - 10, COL.Y, 12, 'right');
}

// ───────────────────────────── standby ─────────────────────────────

/** Standby attitude (the left backup display). */
export function drawStbyAttitude(g: G, W: number, H: number, s: SimState) {
  const f = s.flight;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  const cx = W / 2;
  const cy = H / 2;
  g.save();
  g.beginPath();
  g.rect(0, 0, W, H);
  g.clip();
  g.translate(cx, cy);
  g.rotate(rad(-f.roll));
  const off = f.pitch * 6;
  g.fillStyle = '#2c6fd6';
  g.fillRect(-500, -700 + off, 1000, 700);
  g.fillStyle = '#7b5527';
  g.fillRect(-500, off, 1000, 700);
  g.strokeStyle = '#fff';
  g.lineWidth = 2;
  for (let p = -20; p <= 20; p += 10) {
    g.beginPath();
    g.moveTo(-(p ? 36 : 500), off - p * 6);
    g.lineTo(p ? 36 : 500, off - p * 6);
    g.stroke();
  }
  g.restore();
  g.fillStyle = COL.Y;
  g.fillRect(cx - 80, cy - 3, 50, 6);
  g.fillRect(cx + 30, cy - 3, 50, 6);
  g.fillRect(cx - 4, cy - 4, 8, 8);
  text(g, `${hdg3(f.hdg)}°`, cx, H - 22, '#fff', 22, 'center');
}

/** Standby airspeed and altitude (the right backup display). */
export function drawStbySpeedAlt(g: G, W: number, H: number, s: SimState) {
  const f = s.flight;
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  text(g, 'KT', W * 0.25, 30, '#9aa4b0', 16, 'center');
  text(g, 'FT', W * 0.75, 30, '#9aa4b0', 16, 'center');
  box(g, 20, H / 2 - 32, W / 2 - 40, 64);
  text(g, f.ias < 20 ? '---' : String(Math.round(f.ias)), W / 2 - 30, H / 2, '#fff', 38, 'right');
  box(g, W / 2 + 10, H / 2 - 32, W / 2 - 30, 64);
  text(g, String(Math.round(f.alt / 10) * 10), W - 30, H / 2, '#fff', 34, 'right');
  text(g, s.fgc.baroStd ? 'STD' : `${s.fgc.baro.toFixed(2)} IN`, W * 0.75, H - 34, COL.C, 18, 'center');
  text(g, `${f.vs > 0 ? '+' : ''}${Math.round(f.vs / 100) * 100}`, W * 0.25, H - 34, '#fff', 18, 'center');
}

/** Everything dark but the standby instruments when the bus is off (they have their own battery here). */
export const standbyPowered = (s: SimState) => busOn(s);
