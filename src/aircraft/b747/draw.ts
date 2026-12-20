import { drawMap, drawPfd } from '../cj4/draw';
import { COL, text, type G } from '../../displays/lib';
import type { SimState } from '../../sim/state';
import { irsAligned } from '../../systems/adirs';
import { autoBrakeName } from '../../systems/autobrake';
import { B747_MAP, speeds } from './sim';

function clear(g: G, w: number, h: number) {
  g.fillStyle = '#000';
  g.fillRect(0, 0, w, h);
}

export function drawFlightDisplay(g: G, w: number, h: number, s: SimState, right: boolean) {
  if (!irsAligned(s)) {
    clear(g, w, h);
    text(g, 'IRS ALIGN', w / 2, h / 2, COL.Y, 28, 'center');
    return;
  }
  const f = s.fgc;
  const lat = (mode: string) => ({ NAV: 'LNAV', HDG: 'HDG SEL', TO: 'TO/GA' })[mode] ?? mode;
  const vert = f.vert === 'FLC' ? f.vnav ? 'VNAV SPD' : 'FLCH SPD' : f.vert === 'VPTH' ? 'VNAV PTH' : f.vert === 'TO' ? 'TO/GA' : f.vert;
  drawPfd(g, w, h, s, right, state => {
    const v = speeds(state);
    return { to: v.toSet ? v : null, app: v.appSet ? { vls: v.vapp - 5, vapp: v.vapp } : null };
  }, {
    lat: f.fd ? lat(f.lat) : '',
    latArmed: f.latArmed ? lat(f.latArmed) : '',
    vert: f.fd ? vert : '',
    vertArmed: f.vertArmed.join(' '),
  });
}

export function drawNavigation(g: G, w: number, h: number, s: SimState) {
  if (irsAligned(s)) drawMap(g, 0, 0, w, h, s, B747_MAP.formats);
  else {
    clear(g, w, h);
    text(g, 'MAP', w / 2, h / 2, COL.Y, 28, 'center');
  }
}

export function drawEicas(g: G, w: number, h: number, s: SimState, lower: boolean) {
  clear(g, w, h);
  const page = s.sys.eicas?.page ?? 'ENG';
  const row = (label: string, values: string[], y: number) => {
    text(g, label, w * 0.03, y, COL.W, 17);
    values.forEach((value, i) => text(g, value, w * (0.34 + i * 0.19), y, COL.G, 22, 'center'));
  };
  text(g, lower ? page : 'ENGINE', w / 2, h * 0.08, COL.W, 24, 'center');
  if (!lower || page === 'ENG') {
    row('', ['1', '2', '3', '4'], h * 0.17);
    row(lower ? 'N2' : 'N1', s.eng.map(e => (lower ? e.n2 : e.n1).toFixed(1)), h * 0.28);
    row('EGT', s.eng.map(e => Math.round(e.itt).toString()), h * 0.39);
    row('FUEL', s.eng.map((e, i) => s.sys.eicas?.reverse[i] ? 'REV' : e.runStop ? 'RUN' : 'OFF'), h * 0.5);
    row('START', s.eng.map(e => e.starting ? 'ON' : '–'), h * 0.61);
  } else if (page === 'ELEC') {
    row('GEN', s.eng.map(e => e.running ? 'ON' : 'OFF'), h * 0.27);
    text(g, `APU ${s.sys.apu?.avail ? 'AVAIL' : 'OFF'}   EXT ${s.sys.elec?.extOn ? 'ON' : 'OFF'}`, w / 2, h * 0.42, COL.W, 21, 'center');
  } else if (page === 'GEAR') {
    row('GEAR', Array(4).fill(s.gear === 'DOWN' ? 'DN' : 'UP'), h * 0.29);
    text(g, `AUTOBRAKE ${autoBrakeName(s) || 'OFF'}`, w / 2, h * 0.45, COL.W, 24, 'center');
  }
  const fuel = Math.round(s.flight.fuelLb / 100) / 10;
  text(g, `TOTAL FUEL  ${fuel.toFixed(1)}  ×1000 LB`, w / 2, h * 0.76, COL.W, 20, 'center');
  if (!lower) {
    const status = s.parkBrake ? 'PARKING BRAKE SET' : s.speedbrake ? 'SPEEDBRAKE EXT' : s.sys.spoilers?.arm ? 'SPEEDBRAKE ARMED' : '';
    text(g, status, w / 2, h * 0.85, COL.Y, 22, 'center');
    text(g, `FLAPS ${s.flaps}    GEAR ${s.gear}`, w / 2, h * 0.93, COL.W, 20, 'center');
  }
}
