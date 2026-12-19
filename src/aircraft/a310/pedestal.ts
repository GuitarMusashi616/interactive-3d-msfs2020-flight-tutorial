import { text, type G } from '../../displays/lib';
import type { SimState } from '../../sim/state';
import { mcduOf } from '../airbus/mcdu';
import { A310_SPEC } from './sim';

/** The radio, ADF and transponder windows share the original $RADIOS UV atlas. */
export function drawRadios(g: G, W: number, H: number, s: SimState) {
  g.fillStyle = '#100809';
  g.fillRect(0, 0, W, H);
  g.scale(W / 1000, H / 1000);
  const digits = (x: number, y: number, value: string, size = 58) =>
    text(g, value, x, y, '#ffdec5', size, 'center', 500);
  const radio = mcduOf(s.fms);
  for (const y of [520, 910]) {
    digits(155, y, s.fms.com1);
    digits(455, y, '890.0');
  }
  for (const y of [649, 778]) {
    digits(155, y, radio.com2 ?? '122.800');
    digits(455, y, '890.0');
  }
  digits(737, 652, radio.squawk ?? '2000', 70);
  for (const x of [177, 528]) digits(x, 75, s.fms.nav1);
}

/** Local weight review. No external flight-planning or dispatch service is required. */
export function drawLoadsheet(g: G, W: number, H: number, s: SimState) {
  g.scale(W / 960, H / 640);
  g.fillStyle = '#111215';
  g.fillRect(0, 0, 960, 640);
  const ab = mcduOf(s.fms);
  const kg = Math.round(s.flight.fuelLb * 0.45359237);
  const zfw = Math.round((ab.zfw ?? A310_SPEC.lesson.zfw) * 1000);
  text(g, 'A310-300', 38, 40, '#d7d9dd', 22);
  text(g, 'WEIGHT AND BALANCE', 38, 103, '#fff', 30);
  text(g, 'TRAINER', 910, 40, '#7ee3ca', 19, 'right');
  const rows = [
    ['ZERO FUEL WEIGHT', zfw + ' KG'],
    ['FUEL ON BOARD', kg + ' KG'],
    ['GROSS WEIGHT', (zfw + kg) + ' KG'],
    ['CG', (ab.zfwcg ?? A310_SPEC.lesson.cg).toFixed(1) + '%'],
  ];
  rows.forEach(([k, v], i) => {
    const y = 190 + 86 * i;
    g.fillStyle = '#202226';
    g.fillRect(36, y - 33, 500, 68);
    text(g, k, 55, y, '#bfc5cc', 20);
    text(g, v, 517, y, '#fff', 23, 'right');
  });
  text(g, ab.zfw == null ? 'LESSON WEIGHTS' : 'FMS WEIGHTS', 42, 525, '#7ee3ca', 18);
  g.strokeStyle = '#eef2f3';
  g.lineWidth = 3;
  g.beginPath();
  for (const side of [-1, 1]) {
    g.moveTo(747, 117);
    g.bezierCurveTo(747 + side * 25, 136, 747 + side * 23, 170, 747 + side * 23, 230);
    for (const [x, y] of [[168, 330], [168, 350], [22, 307], [13, 440], [66, 490], [66, 502], [0, 483]])
      g.lineTo(747 + side * x, y);
    g.moveTo(747 + side * 72, 269);
    g.lineTo(747 + side * 72, 219);
    g.lineTo(747 + side * 96, 219);
    g.lineTo(747 + side * 96, 284);
  }
  g.stroke();
  g.fillStyle = '#60d3ce';
  g.fillRect(36, 602, 888, 4);
  text(g, s.fms.act.origin ?? '----', 38, 575, '#fff', 24);
  text(g, s.fms.act.dest ?? '----', 920, 575, '#fff', 24, 'right');
}
