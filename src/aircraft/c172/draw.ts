import { drawCdu } from '../../displays/cdu';
import { box, COL, rad, text, type G } from '../../displays/lib';
import { activeLeg, activeLegs, trackOf } from '../../sim/lnav';
import { localEN } from '../../sim/navdb';
import { ilsGeometry, type SimState } from '../../sim/sim';
import { clamp } from '../../sim/state';
import { mapRange } from '../../systems/map';
import { piston } from './systems';

const W = 800;
const H = 600;
const trimHdg = (v: number) => String((Math.round(v) + 360) % 360).padStart(3, '0');
const black = '#11191f';
const white = '#eef5f9';

function line(g: G, x: number, y: number, x2: number, y2: number, color: string, width = 2) {
  g.strokeStyle = color;
  g.lineWidth = width;
  g.beginPath();
  g.moveTo(x, y);
  g.lineTo(x2, y2);
  g.stroke();
}

function top(g: G, s: SimState) {
  const data = s.fms.g1000!;
  g.fillStyle = black;
  g.fillRect(0, 0, W, 43);
  text(g, `NAV1 ${s.fms.nav1}   ${(data.navStandby / 100).toFixed(2)}`, 10, 19, COL.G, 18);
  text(g, `${(data.comStandby / 1000).toFixed(3)}   ${s.fms.com1} COM1`, W - 10, 19, COL.G, 18, 'right');
}

function softkeys(g: G, labels: Record<number, string>) {
  for (let i = 0; i < 12; i++) {
    const x = i * W / 12;
    box(g, x, 566, W / 12, 34, '#53616b', black);
    if (labels[i + 1]) text(g, labels[i + 1], x + W / 24, 582, white, 13, 'center');
  }
}

function tape(g: G, x: number, value: number, step: number, label: string, bugs: number[] = []) {
  const y = 242;
  g.save();
  g.beginPath();
  g.rect(x, 100, 94, 282);
  g.clip();
  g.fillStyle = '#182630';
  g.fillRect(x, 100, 94, 282);
  for (let v = Math.round(value / step) * step - step * 4; v <= value + step * 4; v += step) {
    if (v < 0 && label === 'KTS') continue;
    const yy = y + ((value - v) / step) * 44;
    line(g, x + 78, yy, x + 94, yy, white);
    text(g, String(v), x + 72, yy, white, 17, 'right');
  }
  for (const valueBug of bugs) {
    const yy = y + ((value - valueBug) / step) * 44;
    line(g, x, yy, x + 20, yy, COL.C, 4);
  }
  g.restore();
  box(g, x, y - 17, 99, 34, white, '#0b0e11');
  text(g, String(Math.round(value)), x + 49, y, white, 24, 'center');
  text(g, label, x + 47, 399, white, 14, 'center');
}

function heading(g: G, s: SimState) {
  const x = 400, y = 464, r = 87;
  g.fillStyle = black;
  g.beginPath();
  g.arc(x, y, r + 12, 0, Math.PI * 2);
  g.fill();
  for (let hdg = 0; hdg < 360; hdg += 10) {
    const a = rad(hdg - s.flight.hdg);
    const X = Math.sin(a), Y = -Math.cos(a);
    const mark = hdg % 30 === 0;
    line(g, x + X * r, y + Y * r, x + X * (r - (mark ? 12 : 6)), y + Y * (r - (mark ? 12 : 6)), white);
    if (mark) text(g, ({ 0: 'N', 90: 'E', 180: 'S', 270: 'W' } as Record<number, string>)[hdg] ?? String(hdg / 10), x + X * 64, y + Y * 64, white, 14, 'center');
  }
  const bug = rad(s.fgc.hdgBug - s.flight.hdg);
  line(g, x + Math.sin(bug) * 78, y - Math.cos(bug) * 78, x + Math.sin(bug) * 94, y - Math.cos(bug) * 94, COL.C, 5);
  const gps = s.fgc.navSource === 'FMS';
  const leg = activeLeg(s.fms);
  const track = leg && trackOf(s.flight, leg);
  const ils = gps ? null : ilsGeometry(s);
  const course = gps ? (track?.course ?? s.flight.hdg) : s.fgc.crs1;
  const off = gps ? -(track?.xtk ?? 0) / 2 : (ils?.freqOk ? ils.locDev / 2.5 : 0);
  g.save();
  g.translate(x, y);
  g.rotate(rad(course - s.flight.hdg));
  const color = gps ? COL.M : COL.G;
  line(g, 0, -59, 0, -28, color, 4);
  line(g, -8, -49, 0, -59, color, 4);
  line(g, 8, -49, 0, -59, color, 4);
  line(g, 0, 28, 0, 59, color, 4);
  const dx = clamp(off, -1, 1) * 38;
  line(g, dx, -24, dx, 24, color, 4);
  g.restore();
  box(g, x - 34, y - 105, 68, 25, white, black);
  text(g, `${trimHdg(s.flight.hdg)}°`, x, y - 92, white, 19, 'center');
  text(g, gps ? 'GPS' : ils?.freqOk ? 'LOC1' : 'VLOC1', x, y - 17, color, 15, 'center');
}

export function drawPfd(g: G, s: SimState, reversion: boolean) {
  const f = s.flight;
  g.fillStyle = black;
  g.fillRect(0, 0, W, H);
  g.save();
  g.beginPath();
  g.rect(0, 43, W, 520);
  g.clip();
  g.translate(400, 240);
  g.rotate(rad(-f.roll));
  const offset = f.pitch * 7;
  g.fillStyle = '#2371b3';
  g.fillRect(-1000, -1000 + offset, 2000, 1000);
  g.fillStyle = '#805331';
  g.fillRect(-1000, offset, 2000, 1000);
  line(g, -1000, offset, 1000, offset, white, 3);
  for (let angle = -25; angle <= 25; angle += 5) {
    if (!angle) continue;
    const yy = offset - angle * 7;
    if (yy < -144 || yy > 140) continue;
    const half = angle % 10 === 0 ? 42 : 24;
    line(g, -half, yy, half, yy, white);
    if (angle % 10 === 0) text(g, String(Math.abs(angle)), half + 8, yy, white, 15);
  }
  g.restore();
  line(g, 315, 240, 373, 240, COL.Y, 5);
  line(g, 427, 240, 485, 240, COL.Y, 5);
  box(g, 394, 234, 12, 12, COL.Y, black);
  if (s.fgc.fd) {
    line(g, 339, 256, 400, 246, COL.M, 3);
    line(g, 400, 246, 461, 256, COL.M, 3);
  }
  top(g, s);
  const m = s.fgc;
  if (m.fd || m.ap) text(g, `${m.lat === 'NAV' ? 'GPS' : m.lat}  ${m.latArmed ?? ''}  ${m.ap ? 'AP' : 'FD'}  ${m.vert} ${m.vertArmed.join(' ')}`, 400, 57, COL.G, 19, 'center');
  tape(g, 90, f.ias, 10, 'KTS', s.fms.g1000?.speedBugs ? [55, 62, 76] : []);
  tape(g, 610, f.alt, 100, 'FT', [m.altSel]);
  text(g, `HDG ${trimHdg(m.hdgBug)}°`, 90, 432, COL.C, 17);
  text(g, `${m.altSel} FT`, 705, 91, COL.C, 18, 'right');
  text(g, m.baroStd ? 'STD' : `${m.baro.toFixed(2)} IN`, 705, 422, COL.C, 17, 'right');
  text(g, `${Math.round(f.vs / 10) * 10} FPM`, 787, 461, white, 15, 'right');
  heading(g, s);
  const ils = m.navSource === 'LOC1' ? ilsGeometry(s) : null;
  if (ils?.freqOk && ils.d < 25) {
    line(g, 595, 171, 595, 309, white);
    text(g, '◆', 595, 240 + clamp(-ils.gsDev / 2.5, -1, 1) * 62, COL.G, 20, 'center');
  }
  if (reversion) text(g, `RPM ${Math.round(piston(s).rpm)} · FUEL ${(f.fuelLb / 6).toFixed(1)} GAL`, 12, 540, COL.G, 17);
  softkeys(g, { 6: 'CDI' });
}

function engine(g: G, s: SimState) {
  const p = piston(s);
  g.fillStyle = black;
  g.fillRect(0, 43, 165, 523);
  const values: [string, string, string][] = [
    ['ENGINE RPM', String(Math.round(p.rpm)), COL.G],
    ['FUEL QTY GAL', (s.flight.fuelLb / 6).toFixed(1), COL.G],
    ['FUEL FLOW GPH', (s.eng[0].running ? (2.1 + s.levers[0] * 3.25) * p.mixture : 0).toFixed(1), COL.G],
    ['OIL TEMP °C', String(Math.round(s.eng[0].itt * 0.42 + 15)), white],
    ['BUS VOLTS', p.alternator && s.eng[0].running ? '28.0' : '24.0', white],
  ];
  values.forEach(([label, value, color], i) => {
    text(g, label, 82, 79 + i * 76, white, 15, 'center');
    text(g, value, 82, 105 + i * 76, color, 26, 'center');
  });
  if (!p.alternator || !s.eng[0].running) text(g, 'LOW VOLTS', 82, 497, COL.Y, 18, 'center');
  if (p.pump) text(g, 'FUEL PUMP', 82, 526, COL.C, 17, 'center');
}

function map(g: G, s: SimState) {
  const range = mapRange(s);
  const center = { x: 482, y: 305 };
  const scale = 245 / (range * 1852);
  const rot = s.sys.map?.format === 1 ? rad(s.flight.hdg) : 0;
  const project = (p: { lat: number; lon: number }) => {
    const { e, n } = localEN(s.flight, p);
    return {
      x: center.x + (e * Math.cos(rot) - n * Math.sin(rot)) * scale,
      y: center.y - (n * Math.cos(rot) + e * Math.sin(rot)) * scale,
    };
  };
  g.fillStyle = '#14261f';
  g.fillRect(165, 43, 635, 523);
  g.save();
  g.beginPath();
  g.rect(165, 43, 635, 523);
  g.clip();
  g.strokeStyle = '#47675a';
  for (const r of [122, 245]) {
    g.beginPath();
    g.arc(center.x, center.y, r, 0, 2 * Math.PI);
    g.stroke();
  }
  const legs = activeLegs(s.fms);
  for (let i = 0; i < legs.length; i++) {
    const p = project(legs[i]);
    const color = i === s.fms.activeLeg ? COL.M : '#b5c9e6';
    if (i > 0) {
      const prev = project(legs[i - 1]);
      line(g, prev.x, prev.y, p.x, p.y, color, 2.5);
    }
    if (p.x >= 170 && p.x <= 792 && p.y >= 50 && p.y <= 550) {
      text(g, '◇', p.x, p.y, color, 15, 'center');
      text(g, legs[i].ident, p.x + 7, p.y - 9, color, 14);
    }
  }
  g.translate(center.x, center.y);
  g.rotate(rad(s.flight.hdg) - rot);
  line(g, 0, -15, 0, 13, white, 3);
  line(g, -13, 3, 13, 3, white, 3);
  line(g, -6, 11, 6, 11, white);
  g.restore();
  text(g, `${s.sys.map?.format === 1 ? 'HDG' : 'N'} UP  ${range} NM`, 178, 63, white, 15);
}

export function drawMfd(g: G, s: SimState) {
  map(g, s);
  if (s.fms.page !== 'MAP') {
    g.save();
    g.translate(389, 80);
    drawCdu(g, 404, 442, s);
    g.restore();
  }
  engine(g, s);
  top(g, s);
  softkeys(g, { 3: 'ORIENT' });
}
