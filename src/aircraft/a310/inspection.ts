import { box, COL as C, text, type G } from '../../displays/lib';
import type { SimState } from '../../sim/state';
import { acPower, dcPower } from '../../systems/power';
import { drawSd } from '../airbus/draw';
import { abSys } from '../airbus/sys';

const titles = { ELEC: 'ELEC AC', DC: 'ELEC DC', BLEED: 'AIR BLEED', COND: 'AIR COND', PRESS: 'CAB PRESS' };

/** Right CRT. Bus and duct diagrams follow the trainer's simplified sources and pack switches. */
export function drawInspection(g: G, W: number, H: number, s: SimState) {
  const { ecam, elec, apu, air } = abSys(s);
  const page = ecam.page;
  if (!(page in titles)) return drawSd(g, W, H, s);
  g.fillStyle = '#000';
  g.fillRect(0, 0, W, H);
  g.scale(W / 768, H / 768);
  const label = (value: string, x: number, y: number, color = C.W) => text(g, value, x, y, color, 28, 'center');
  const pipe = (x: number, y: number, x2: number, y2: number, on: boolean) => {
    g.strokeStyle = on ? C.G : C.W;
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x2, y2);
    g.stroke();
  };
  const unit = (x: number, y: number, name: string, value: string, on: boolean) => {
    box(g, x - 86, y - 48, 172, 96);
    label(name, x, y - 18);
    label(value, x, y + 19, on ? C.G : C.A);
  };
  label(titles[page as keyof typeof titles], 384, 58);
  pipe(304, 84, 464, 84, false);
  if (page === 'DC' || page === 'ELEC') {
    const dc = page === 'DC';
    const live = dc ? dcPower(s) : acPower(s);
    const sources: [string, boolean][] = dc
      ? elec.bat.map((on, i) => ['BAT ' + (i + 1), on])
      : [['GEN 1', s.eng[0].running], ['EXT PWR', elec.extAvail && elec.extOn], ['APU GEN', apu.avail], ['GEN 2', s.eng[1].running]];
    const bus = dc ? 'DC' : 'AC';
    pipe(108, 320, 660, 320, live);
    [108, 384, 660].forEach((x, i) => {
      pipe(x, 220, x, 320, live);
      unit(x, 178, bus + [' 1', ' ESS', ' 2'][i], live ? 'ON' : 'OFF', live);
    });
    sources.forEach(([name, on], i) => {
      const x = 108 + i * 552 / (sources.length - 1);
      pipe(x, 320, x, 530, on);
      unit(x, 530, name, on ? (dc ? '28 V' : '115 V') : 'OFF', on);
    });
    if (dc) label('AC / DC', 384, 652, acPower(s) ? C.G : C.W);
    return;
  }
  if (page === 'PRESS') {
    // No pressure controller in the trainer. Show only the ground approximation.
    label('CAB ALT', 188, 190);
    label('ΔP', 580, 190);
    label(s.flight.onGround ? Math.round(s.flight.alt) + ' FT' : '---', 188, 246, C.G);
    label(s.flight.onGround ? '0.0 PSI' : '---', 580, 246, C.G);
    pipe(108, 354, 108, 580, false);
    pipe(108, 580, 660, 580, false);
    pipe(660, 580, 660, 354, false);
    label('CABIN', 384, 442);
    label(s.flight.onGround ? 'GROUND' : '---', 384, 500, C.G);
    return;
  }
  const apuAir = apu.avail && apu.bleed;
  const supplied = apuAir || s.eng.some(e => e.running);
  pipe(166, 390, 602, 390, supplied);
  air.packs.forEach((on, i) => {
    const x = i ? 602 : 166;
    pipe(x, 390, x, 206, supplied && on);
    unit(x, 206, 'PACK ' + (i + 1), on ? 'ON' : 'OFF', on);
    if (page === 'BLEED') {
      pipe(x, 390, x, 604, s.eng[i].running);
      unit(x, 604, 'ENG ' + (i + 1), s.eng[i].running ? '42 PSI' : '---', s.eng[i].running);
    } else {
      pipe(x, 390, x, 604, supplied && on);
      unit(x, 604, i ? 'CABIN' : 'COCKPIT', supplied && on ? 'FLOW' : 'NO FLOW', supplied && on);
    }
  });
  if (page === 'BLEED') {
    pipe(384, 390, 384, 510, apuAir);
    unit(384, 510, 'APU', apuAir ? 'OPEN' : 'CLOSED', apuAir);
  }
}
