import type { SimState } from '../../sim/sim';
import { abWeights } from '../airbus/spec';
import { abSys } from '../airbus/sys';
import { planLegs } from '../../fms/plan';
import { distanceNm } from '../../sim/navdb';
import { drawAbNd, drawAbPfd, drawSd } from '../airbus/draw';
import { A380_PERF } from './sim';

type G = CanvasRenderingContext2D;
const white = '#e0dfe4',
  cyan = '#30dedd',
  green = '#55ee68',
  amber = '#ff9942';
const kg = 0.45359237;
function panel(g: G, W: number, H: number, bg: string) {
  g.save();
  g.scale(W / 800, H / 800);
  g.fillStyle = bg;
  g.fillRect(0, 0, 800, 800);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.lineWidth = 2;
  return (str: string, x: number, y: number, c = white, size = 21) => {
    g.font = size + 'px "DejaVu Sans Mono",monospace';
    g.fillStyle = c;
    g.fillText(str, x, y);
  };
}

export function drawSystem(g: G, W: number, H: number, s: SimState) {
  const sys = abSys(s),
    page = sys.ecam.page;
  const preflight = !sys.ecam.manual && page === 'DOOR' && s.fms.mcdu?.phase === 'PREFLIGHT';
  if (page !== 'ENG' && !preflight) return drawSd(g, W, H, s);
  const text = panel(g, W, H, '#060613');
  text('ENGINE', 72, 28, white, 29);
  g.strokeStyle = white;
  g.beginPath();
  g.moveTo(16, 46);
  g.lineTo(128, 46);
  g.stroke();
  const labels = ['N2 %', 'N3 %', 'FF KG/H', 'OIL QT', '°C', 'PSI', 'VIB N1', 'N2', 'N3', 'NAC °C'];
  const ys = [79, 111, 143, 211, 246, 311, 374, 405, 436, 498];
  labels.forEach((label, i) => text(label, 400, ys[i], i < 6 || i === 9 ? cyan : white, 18));
  s.eng.forEach((e, i) => {
    const x = [79, 238, 562, 721][i];
    const on = e.n2 > 1;
    // Keep the same illustrative oil and fuel indications as the family displays.
    const flow = e.running ? (300 + (e.n1 - 19.5) * 38) * 2.6 : e.starting && e.n2 > 22 ? 468 : 0;
    const data = [
      e.n2.toFixed(1),
      null,
      String(Math.round(flow / 20) * 20),
      (12 + e.n2 / 5).toFixed(1),
      null,
      String(Math.round(40 + e.n2 * 0.5)),
      e.running ? '0.8' : '0.0',
      null,
      null,
      null,
    ];
    data.forEach((value, j) => {
      if ([3, 5, 9].includes(j)) {
        g.beginPath();
        g.arc(x, ys[j] + 5, 49, Math.PI, 2 * Math.PI);
        g.stroke();
      }
      text(on ? (value ?? '--') : 'XX', x, ys[j], on ? green : amber, 24);
    });
    if (e.starting) text(e.ign ? 'IGN' : 'START', x, 539, cyan, 18);
  });
  const w = abWeights(s.fms, s.flight.fuelLb, A380_PERF);
  const sat = 15 - s.flight.alt * 0.00198;
  g.strokeRect(2, 565, 796, 93);
  g.strokeRect(220, 565, 310, 93);
  text('TAT ' + Math.round(sat + (s.flight.ias / 100) ** 2) + ' °C', 110, 592, green);
  text('SAT ' + Math.round(sat) + ' °C', 110, 630, green);
  text(new Date().toISOString().slice(11, 19) + ' GPS', 375, 612, green, 24);
  text('GW  ' + (w.gw == null ? '------' : Math.round(w.gw * 1000)) + ' KG', 665, 587, green, 19);
  text('FOB ' + Math.round(s.flight.fuelLb * kg) + ' KG', 665, 627, green, 19);
  g.strokeRect(127, 658, 546, 140);
  text('RECALL', 63, 776, white, 18);
  text('CLOSE', 737, 681, white, 18);
  g.restore();
}

/** Read-only payload overview. Seat blocks show the cabin layout, not occupancy. */
export function drawPayload(g: G, W: number, H: number, s: SimState) {
  const text = panel(g, W, H, '#11191e');
  const teal = '#2ab9bc';
  text('Ground', 105, 56, white, 29);
  text('Services     Fuel     Payload     Pushback', 534, 56, white, 17);
  g.fillStyle = teal;
  g.fillRect(561, 80, 86, 4);
  g.strokeStyle = '#87999e';
  g.beginPath();
  g.moveTo(760, 134);
  g.lineTo(196, 134);
  g.bezierCurveTo(15, 134, 15, 310, 196, 310);
  g.lineTo(760, 310);
  g.stroke();
  g.fillStyle = teal;
  for (const [x, count] of [
    [131, 7],
    [236, 12],
    [410, 12],
    [586, 9],
  ]) {
    for (let col = 0; col < count; col++)
      for (let row = 0; row < 10; row++) {
        g.fillRect(x + col * 13, 155 + row * 12 + (row > 2 ? 10 : 0) + (row > 6 ? 10 : 0), 10, 9);
      }
  }
  text('Main deck    /    Cabin layout', 236, 355, teal, 19);
  const ab = s.fms.mcdu,
    w = abWeights(s.fms, s.flight.fuelLb, A380_PERF);
  const mass = (t: number | null | undefined) => (t == null ? '---' : Math.round(t * 1000).toLocaleString('en-US') + ' KG');
  text('Load summary', 174, 426, white, 24);
  ['ZFW', 'ZFWCG', 'Block', 'Fuel on board', 'Gross weight'].forEach((label, i) => {
    text(label, 140, 488 + i * 54, white, 18);
    text(
      [mass(ab?.zfw), (ab?.zfwcg ?? '--') + ' %', mass(ab?.block), mass((s.flight.fuelLb * kg) / 1000), mass(w.gw)][i],
      355,
      488 + i * 54,
      teal,
      19,
    );
  });
  text('ZFWCG', 616, 426, white);
  g.strokeStyle = teal;
  g.strokeRect(487, 515, 258, 16);
  [20, 30, 40, 50].forEach((n, i) => text(n + '%', 487 + i * 86, 482, white, 16));
  if (ab?.zfwcg != null) {
    g.fillStyle = teal;
    g.fillRect(487 + Math.max(0, Math.min(30, ab.zfwcg - 20)) * 8.6 - 3, 505, 6, 36);
  }
  text('FMS LOAD DATA', 617, 662, teal, 18);
  g.restore();
}

// The upper square shares the family flight instruments. The A380 portrait glass
// continues below it with configuration indications or a vertical display.
export function drawFlightDisplay(g: G, W: number, H: number, s: SimState, nd: boolean, fo = false) {
  const top = Math.min(W, H * 0.8);
  g.save();
  if (nd) drawAbNd(g, W, top, s, fo);
  else drawAbPfd(g, W, top, s);
  g.restore();
  g.save();
  g.translate(0, top);
  g.scale(W / 800, (H - top) / 200);
  g.fillStyle = '#060613';
  g.fillRect(0, 0, 800, 200);
  g.fillStyle = white;
  g.fillRect(0, 0, 800, 2);
  g.textBaseline = 'middle';
  g.textAlign = 'center';
  g.font = '22px monospace';
  if (nd) {
    const range = abSys(s).map.range;
    const base = Math.max(0, Math.floor(s.flight.alt / 1000) * 1000 - 2000);
    const y = (ft: number) => 173 - (ft - base) * 0.036;
    for (let i = 0; i <= 4; i++) {
      g.fillStyle = '#4a4b60';
      g.fillRect(111 + i * 164, 4, 1.5, 170);
      g.fillRect(111, y(base + i * 1000), 656, 1);
      g.fillStyle = white;
      g.fillText(String(base + i * 1000), 54, y(base + i * 1000));
      g.fillText(String((i * range) / 4), 111 + i * 164, 187);
    }
    if (abSys(s).adirs.align >= 1) {
      g.fillStyle = '#ffec29';
      g.fillText('▷', 99, y(s.flight.alt));
      const legs = planLegs(s.fms.act);
      let distance = 0;
      for (let i = s.fms.activeLeg; i < legs.length; i++) {
        const leg = legs[i];
        distance += distanceNm(i === s.fms.activeLeg ? s.flight : legs[i - 1], leg);
        if (distance > range) break;
        if (!leg.alt || leg.alt.ft < base || leg.alt.ft > base + 4000) continue;
        g.fillStyle = '#f385ea';
        g.fillText('◇', 111 + (656 * distance) / range, y(leg.alt.ft));
      }
    }
  } else {
    g.fillRect(339, 1, 2, 199);
    g.fillRect(607, 1, 2, 199);
    g.fillText('S                  F', 169, 38);
    g.fillText('GEAR', 473, 38);
    g.fillText('SPLRS', 703, 38);
    g.strokeStyle = white;
    g.strokeRect(83, 82, 170, 12);
    g.fillStyle = green;
    g.fillRect(79 - 14 * Math.min(s.flaps, 3), 79, 9, 19);
    g.fillRect(250 + 14 * s.flaps, 79, 9, 19);
    g.fillText(['0', '1', '2', '3', 'FULL'][s.flaps] ?? '', 169, 144);
    g.fillText(s.gear === 'DOWN' ? '▼   ▼   ▼' : 'UP', 473, 111);
    g.fillText(abSys(s).spoilers.up ? 'EXT' : abSys(s).spoilers.arm ? 'ARM' : 'RET', 703, 111);
  }
  g.restore();
}
