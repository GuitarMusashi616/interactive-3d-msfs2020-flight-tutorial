import { fmsContext, type SimState } from '../../sim/sim';
import { ARR_TABS, DEP_TABS, abProcList, mcduOf, renderMcdu } from '../airbus/mcdu';
import { abSys } from '../airbus/sys';
import { abWeights } from '../airbus/spec';
import { findAirport } from '../../sim/navdb';
import { workingPlan } from '../../fms/plan';
import type { Seg } from '../../fms/types';
import { A380_PERF } from './sim';
import { inputLength, menus, phases, selectors } from './fms';

type G = CanvasRenderingContext2D;
const white = '#e2e1df',
  cyan = '#3de3e1',
  green = '#55ed67',
  amber = '#ff9b49',
  yellow = '#fff23c';
const grey = '#858696',
  ink = '#050513',
  blue = '#6482ef';
const colors = { w: white, c: cyan, g: green, a: amber, y: yellow, m: '#f385ea', d: grey };
const names: Record<string, string> = {
  DATA: 'STATUS',
  INITB: 'FUEL&LOAD',
  AFPLN: 'F-PLN',
  RADNAV: 'NAVAIDS',
  APROG: 'PROGRESS',
  DEPARTURE: 'F-PLN/DEPARTURE',
  ARRIVALA: 'F-PLN/ARRIVAL',
  SECFPLN: 'SEC F-PLN',
  ADIR: 'DIR TO',
  LATREV: 'F-PLN/LAT REV',
  AIRWAYS: 'F-PLN/AIRWAYS',
  FUELPRED: 'FUEL PRED',
};
const options = [
  [
    ['INIT', 'INIT'],
    ['F-PLN', 'FPLN'],
    ['FUEL&LOAD', 'MFD_FUEL'],
    ['PERF', 'PERF'],
    ['DIR TO', 'DIR'],
  ],
  [
    ['NAVAIDS', 'RADNAV'],
    ['IRS', 'MFD_IRS'],
    ['PROGRESS', 'PROG'],
  ],
  [['SEC F-PLN', 'SECFPLN']],
  [
    ['STATUS', 'DATA'],
    ['AIRPORT', 'AIRPORT'],
  ],
];
const join = (parts?: Seg[]) =>
  parts
    ?.map((p) => p.t)
    .join('')
    .trim() ?? '';

// The drawing and pointer tests use the same 640 × 800 coordinate system.
interface Target {
  x: number;
  y: number;
  w: number;
  h: number;
  key?: string;
}
function layout(s: SimState, g?: G) {
  const f = s.fms,
    ab = mcduOf(f),
    page = f.page,
    plan = workingPlan(f);
  const ctx = fmsContext(s),
    screen = renderMcdu(f, ctx);
  const rows = screen.rows;
  const targets: Target[] = [];
  function area(x: number, y: number, w: number, h: number, key?: string) {
    if (!g) targets.push({ x, y, w, h, key });
  }
  function rect(x: number, y: number, w: number, h: number, fill?: string, stroke?: string) {
    if (!g) return;
    if (fill) {
      g.fillStyle = fill;
      g.fillRect(x, y, w, h);
    }
    if (stroke) {
      g.strokeStyle = stroke;
      g.lineWidth = 1.5;
      g.strokeRect(x, y, w, h);
    }
  }
  function text(t: string, x: number, y: number, c = white, size = 20, width = 620, align: CanvasTextAlign = 'left') {
    if (!g || !t) return;
    g.font = size + 'px "DejaVu Sans Mono", monospace';
    g.textAlign = align;
    g.textBaseline = 'middle';
    g.fillStyle = c;
    g.fillText(t, x, y, width);
  }
  function button(t: string, x: number, y: number, w: number, key?: string, on = false, color = white, h = 34) {
    rect(x, y, w, h, on ? '#656776' : '#29292e', key ? '#b6b6bc' : '#585863');
    rect(x + 1, y + 1, w - 2, 1, on ? white : '#82828a');
    text(t, x + w / 2, y + h / 2, key ? color : grey, 19, w - 10, 'center');
    area(x, y, w, h, key);
  }
  /** `computed`: a value the FMS worked out itself (small font, as on the real MFD) rather than one the crew entered. */
  function field(x: number, y: number, w: number, value: string | number | null, key?: string, unit = '', empty = '□□□', computed = false) {
    const editing = !!key && ab.mfdEdit?.key === key;
    if (editing) value = ab.mfdEdit!.text + '▏';
    rect(x, y, w, 33, editing ? '#083939' : ink, editing ? cyan : '#9898a5');
    text(
      value == null ? empty : String(value),
      x + w / 2 - (unit ? 12 : 0),
      y + 17,
      value == null ? amber : cyan,
      computed && !editing ? 18 : 23,
      w - (unit ? 34 : 8),
      'center',
    );
    text(unit, x + w - 4, y + 18, blue, 15, 28, 'right');
    area(x, y, w, 34, key);
  }
  const rule = (y: number) => rect(9, y, 622, 1, '#888896');
  const phase = phases.indexOf(page);
  const tab =
    page === 'DATA' || page === 'AIRPORTPG' ? 3 : page === 'SECFPLN' ? 2 : page === 'RADNAV' || page === 'IRS' || page === 'APROG' ? 1 : 0;
  rect(0, 0, 640, 800, ink);
  rect(4, 3, 159, 32, ink, grey);
  text('FMS 1', 12, 20, cyan, 23);
  text('▼', 139, 19);
  area(4, 3, 159, 32, 'DATA');
  text(ab.fltNbr ?? '--------', 535, 20, white, 20, 160, 'center');
  menus.forEach((m, i) => {
    button(m + ' ▼', 4 + 158 * i, 37, 157, selectors[i], ab.mfdMenu === i);
    if (tab === i) rect(12 + 158 * i, 42, 117, 24, undefined, white);
  });
  rect(4, 73, 632, 31, '#9899aa');
  text(menus[tab] + '/' + (phase >= 0 ? 'PERF' : (names[page] ?? page)), 9, 89, ink, 23, 520);
  if (f.mod) {
    rect(548, 74, 87, 29, yellow);
    text('TMPY', 564, 89, ink);
  }
  if (page === 'DATA') {
    button('ACFT STATUS', 6, 110, 313, 'DATA', true);
    button('FMS P/N', 321, 110, 313);
    rect(6, 145, 628, 523, undefined, grey);
    text('A380-800', 320, 198, green, 29, 300, 'center');
    text('ENGINE', 23, 260);
    text('TRENT 972', 150, 260, green, 26);
    rect(468, 220, 155, 82, undefined, grey);
    text('IDLE   ----', 478, 246);
    text('PERF   ----', 478, 280);
    button('MODIFY', 484, 314, 128);
    rule(368);
    text('NAV DATABASE', 21, 396);
    text('TRAINER', 220, 396, green);
    text('ACTIVE', 65, 447);
    text('SECOND', 472, 447);
    text('SIM DATA', 53, 487, green);
    text('--------', 460, 487, green);
    button('SWAP *', 257, 454, 115);
    rule(525);
    text('PILOT STORED ELEMENTS', 20, 555);
    text('WAYPOINTS --    ROUTES --', 20, 601);
    text('NAVAIDS   --    RUNWAYS --', 20, 637);
    button('DELETE ALL *', 455, 595, 164);
  } else if (page === 'INIT') {
    text('FLT NBR', 53, 133);
    field(152, 116, 164, ab.fltNbr, 'L3', '', '□□□□□□□□');
    button('ACFT STATUS', 322, 116, 158, 'DATA');
    button('CPNY F-PLN REQ', 490, 116, 141);
    text('FROM', 60, 180);
    field(119, 163, 91, f.act.origin, 'R1', '', '□□□□');
    text('TO', 220, 180);
    field(253, 163, 91, f.act.dest, 'R2', '', '□□□□');
    text('ALTN', 359, 180);
    field(424, 163, 95, ab.alternate ?? '----', 'R3');
    for (let i = 0; i < 2; i++) {
      text(i ? 'ALTN RTE' : 'CPNY RTE', 24, 228 + i * 38);
      button('NONE', 142, 211 + i * 38, 173);
      button(i ? 'ALTN RTE SEL' : 'RTE SEL', 320, 211 + i * 38, 168);
    }
    rule(298);
    text('CRZ FL', 42, 336);
    field(133, 319, 98, f.crzAlt ? f.crzAlt / 100 : null, 'L6', 'FL');
    text('CRZ TEMP', 252, 336);
    field(365, 319, 114, ab.crzTemp, 'R4', '°C');
    text('CI', 91, 380);
    field(133, 363, 90, ab.ci, 'L5');
    text('TROPO', 284, 380);
    field(365, 363, 114, '36090', undefined, 'FT');
    text('TRIP WIND', 13, 466);
    field(137, 449, 130, '-----');
    button('WIND', 310, 449, 100);
    button('CPNY WIND REQ', 466, 433, 160);
    rule(508);
    ['IRS', 'DEPARTURE', 'NAVAIDS', 'FUEL&LOAD', 'T.O. PERF'].forEach((label, i) =>
      button(label, 120, 522 + 40 * i, 160, ['MFD_IRS', plan.origin ? 'MFD_DEP' : undefined, 'RADNAV', 'NEXT', 'PERFTO'][i]),
    );
    button('RTE SUMMARY', 321, 562, 162);
    button('CPNY T.O. REQ', 464, 681, 160);
  } else if (page === 'INITB') {
    const w = abWeights(f, ctx.fuelLb, A380_PERF);
    const tons = (n: number | null) => n?.toFixed(1) ?? '---.-';
    text('GW ' + tons(w.gw) + ' T', 22, 137, green);
    text('CG --.- %', 245, 137);
    text('FOB ' + tons(ctx.fuelLb * 0.00045359237) + ' T', 447, 137, green);
    text('ZFW', 77, 188);
    field(137, 171, 139, ab.zfw?.toFixed(1) ?? null, 'R1', 'T');
    text('ZFWCG', 340, 188);
    field(421, 171, 137, ab.zfwcg?.toFixed(1) ?? null, 'R3', '%');
    text('BLOCK', 53, 241);
    field(137, 224, 139, ab.block?.toFixed(1) ?? null, 'R2', 'T');
    button('FUEL PLANNING', 394, 224, 176);
    rule(279);
    field(133, 303, 140, tons(ab.taxiFuel ?? A380_PERF.taxi ?? null), 'L1', 'T');
    field(468, 303, 124, ab.passengers ?? '---', 'L2');
    ['TAXI', 'TRIP', 'RTE RSV', 'ALTN', 'FINAL'].forEach((label, i) => {
      text(label, 112, 320 + i * 51, white, 19, 105, 'right');
      if (i === 0) return;
      text(
        [tons(A380_PERF.taxi ?? null), tons(w.trip), '---.-  5.0 %', '---.-  --:--', '---.-  --:--'][i],
        140,
        320 + i * 51,
        i === 1 ? green : grey,
      );
    });
    ['PAX NBR', 'CI', 'JTSN GW', 'TOW', 'LW'].forEach((label, i) => {
      text(label, 455, 320 + i * 51, white, 19, 115, 'right');
      if (i === 0) return;
      text(['---', String(ab.ci ?? '---'), '---.-', tons(w.tow), tons(w.lw)][i], 483, 320 + i * 51, i >= 3 ? green : cyan);
    });
    rule(554);
    text('DEST     UTC     EFOB', 18, 594);
    text('MIN FUEL AT DEST', 410, 594, white, 18);
    text((plan.dest ?? '----') + '    --:--   ---.- T', 18, 637, green);
    text('---.- T', 468, 637, cyan);
    text('ALTN   ' + (ab.alternate ?? '----'), 18, 678, green);
    button('RETURN', 9, 703, 115, 'PREV');
  } else if (page === 'IRS') {
    const ir = abSys(s).adirs;
    ir.modes.forEach((mode, i) => {
      text('IRS ' + (i + 1), 35, 183 + i * 105);
      text(['OFF', 'NAV', 'ATT'][mode], 198, 183 + i * 105, cyan);
      text(!mode ? 'OFF' : ir.align >= 1 ? 'ALIGNED' : 'ALIGN ' + Math.round(ir.align * 100) + '%', 360, 183 + i * 105, mode ? green : amber);
      rule(233 + i * 105);
    });
    button('RETURN', 9, 703, 115, 'INIT');
  } else if (page === 'RADNAV') {
    button('TUNED FOR DISPLAY', 6, 110, 313, 'RADNAV', true);
    button('SELECTED FOR FMS NAV', 321, 110, 313);
    text('VOR1', 154, 180);
    text('VOR2', 435, 180);
    ['IDENT', 'FREQ', 'CRS', 'CLASS'].forEach((label, i) => {
      const y = 221 + i * 47;
      text(label, 320, y, white, 18, 92, 'center');
      for (const x of [107, 390])
        if (i < 3) field(x, y - 17, 147, i === 1 ? '---.--' : '---');
        else text('---', x + 50, y, green);
    });
    rule(403);
    text('LS', 304, 448);
    const [ident, freq] = join(rows[2].data.left).split('/');
    ['IDENT', 'FREQ/CHAN', 'CRS', 'CLASS'].forEach((label, i) => {
      text(label, 203, 498 + i * 49, white, 19, 160, 'right');
      field(
        221,
        481 + i * 49,
        151,
        [ident, freq, join(rows[3].data.left), freq?.includes('[') ? '---' : 'ILS'][i] || '---',
        i === 1 ? 'L3' : undefined,
      );
    });
    button('DESELECT GLIDE', 391, 549, 188);
    button('RETURN', 9, 703, 115, 'INIT');
  } else if (page === 'AFPLN') {
    text('FROM       TIME     SPD     ALT      TRK  DIST FPA', 12, 131, white, 19, 612);
    rule(153);
    rows.slice(0, 5).forEach((r, i) => {
      const y = 196 + i * 88,
        id = join(r.data.left);
      if (!id) {
        text(join(r.data.center), 314, y, white, 20, 580, 'center');
        return;
      }
      const color = colors[r.data.left?.[0].c ?? 'g'];
      const [speed, alt] = join(r.data.right).split('/');
      const [via, track, dist] =
        join(r.label.left)
          .match(/^(.*?)(?:\s*(\d{3}°)\s+(\d+))?$/)
          ?.slice(1) ?? [];
      text(id, 14, y, color, 26, 169);
      text(via, 81, y + 31, white, 17, 157);
      text(speed, 248, y, color, 21, 67);
      text(alt, 334, y, r.data.right?.[0].c === 'm' ? colors.m : color, 21, 102);
      text('◇', 455, y, color, 29);
      if (i < 4 && rows[i + 1].data.left) rect(463, y + 13, 2, 62, color);
      text(track ?? '', 478, y + 29, color, 18);
      text(dist ?? '', 551, y + 29, color, 18);
      area(8, y - 30, 623, 80, 'L' + (i + 1));
    });
    rule(614);
    button(join(rows[5].data.left) || 'DEST', 9, 630, 164, 'L6', false, f.mod ? yellow : white);
    if (f.mod) button('INSERT*', 470, 630, 155, 'R6', false, yellow);
    else {
      text(join(rows[5].data.right), 195, 648, green, 19, 195);
      button('▼', 408, 630, 62, 'DOWN');
      button('▲', 476, 630, 62, 'UP');
      button('DEST', 543, 630, 84, 'L6');
    }
    button('INIT', 10, 694, 112, 'INIT');
    button('F-PLN INFO', 228, 694, 160);
    button('DIR TO', 501, 694, 126, 'DIR');
  } else if (page === 'DEPARTURE' || page === 'ARRIVALA') {
    const dep = page === 'DEPARTURE',
      selected = dep ? ab.depTab : ab.arrTab;
    const list: readonly string[] = dep ? DEP_TABS : ARR_TABS;
    const index = list.indexOf(selected);
    const w = Math.floor(624 / list.length);
    text('SELECTED ' + (dep ? 'DEPARTURE' : 'ARRIVAL'), 15, 129);
    text(dep ? 'FROM ' + plan.origin : 'TO ' + plan.dest, 13, 171, yellow);
    text(join(rows[0].label.left), 190, 151, white, 17, 398);
    text(join(rows[0].data.left), 190, 187, yellow, 22, rows[0].data.right ? 250 : 410);
    if (rows[0].data.right) {
      text(join(rows[0].label.right), 450, 151, white, 17, 180);
      text(join(rows[0].data.right), 450, 187, yellow, 22, 180);
    }
    rule(217);
    list.forEach((t, i) => button(t + ' ▼', 9 + i * w, 235, w - 6, 'MFD_TAB' + i, i === index));
    rows.slice(1, 5).forEach((r, i) => {
      const t = join(r.data.left) || join(r.data.right);
      if (t) button(t.replace(/[<>]/g, ''), 9 + Math.min(index * w, 624 - 260), 271 + i * 48, Math.max(w - 6, 254), (r.data.left ? 'L' : 'R') + (i + 2), false, white, 47);
    });
    if (abProcList(plan, page, selected).length > 4) {
      button('▼', 12, 478, 85, 'UP');
      button('▲', 112, 478, 85, 'DOWN');
    }
    button(f.mod ? 'ERASE' : 'RETURN', 9, 693, 130, 'L6');
    if (f.mod) button('INSERT*', 468, 693, 158, 'R6', false, yellow);
  } else {
    if (phase >= 0) {
      text('CRZ', 14, 141);
      field(73, 124, 114, f.crzAlt ? f.crzAlt / 100 : null, undefined, 'FL');
      text('OPT FL ---', 245, 141, green);
      text('REC MAX FL ---', 443, 141, green);
      ['T.O', 'CLB', 'CRZ', 'DES', 'APPR', 'GA'].forEach((p, i) => button(p, 6 + i * 105, 177, 104, phases[i], phase === i));
    }
    if (page === 'PERFTO') {
      text('RWY ' + (plan.depRwy ?? '---'), 16, 241, green);
      text('T.O SHIFT', 374, 241);
      field(499, 224, 119, ab.takeoffShift ?? '----', 'R1', 'M');
      rule(266);
      [ab.v1, ab.vr, ab.v2].forEach((speed, i) => {
        text(['V1', 'VR', 'V2'][i], 17, 299 + 46 * i);
        field(63, 282 + 46 * i, 109, speed, 'L' + (i + 1), 'KT');
        text(join(rows[i].data.center), 231, 299 + 46 * i, green);
      });
      text(ab.flex == null ? '◉ TOGA' : '○ TOGA', 390, 299, cyan);
      text(ab.flex == null ? '○ FLEX' : '◉ FLEX', 390, 345, cyan);
      field(492, 328, 123, ab.flex, 'R4', '°C');
      area(385, 327, 231, 37, 'R4');
      text('○ DERATED', 390, 391, grey);
      rule(426);
      text('FLAPS   THS FOR      PACKS          ANTI ICE', 16, 453);
      field(15, 473, 74, ab.toConf, 'R3', '', '□');
      field(104, 473, 126, ab.takeoffCg?.toFixed(1) ?? null, 'R5', '%');
      button((abSys(s).air.packs.every(Boolean) ? 'ON' : abSys(s).air.packs.some(Boolean) ? 'MIX' : 'OFF') + ' ▼', 265, 473, 143);
      button('--- ▼', 446, 473, 170);
      rule(526);
      const defaultAltitude = (findAirport(plan.origin ?? '')?.elevFt ?? 0) + 1500;
      text('THR RED', 34, 560);
      field(151, 543, 141, ab.thrustReduction ?? defaultAltitude, 'L4', 'FT', undefined, ab.thrustReduction == null);
      text('ACCEL', 58, 607);
      field(151, 590, 141, ab.acceleration ?? defaultAltitude, 'L5', 'FT', undefined, ab.acceleration == null);
      text('EO ACCEL', 345, 560);
      field(464, 543, 139, ab.engineOutAccel ?? defaultAltitude, 'R2', 'FT', undefined, ab.engineOutAccel == null);
      text('TRANS', 58, 653);
      field(151, 636, 141, ab.transitionAlt ?? 18000, 'L6', 'FT');
      button('RETURN', 9, 702, 115, 'INIT');
      button('POS MONITOR', 212, 702, 173, 'PROG');
      button('CLB ►', 488, 702, 138, 'R6');
    } else {
      if (phase < 0) text(join(screen.title.center), 320, 144, white, 23, 600, 'center');
      rows.forEach((r, i) => {
        const y = (phase >= 0 ? 236 : 185) + i * (phase >= 0 ? 84 : 93);
        for (const side of ['left', 'right', 'center'] as const) {
          const triple = !!r.data.center && !!(r.data.left || r.data.right);
          const x = side === 'left' ? 12 : side === 'right' ? (triple ? 438 : 337) : triple ? 225 : 185;
          const width = triple ? 180 : 277;
          const value = join(r.data[side]),
            label = join(r.label[side]);
          text(label, x, y, white, 17, width);
          if (!value) continue;
          const key = (side === 'left' ? 'L' : 'R') + (i + 1);
          const color = colors[r.data[side]?.[0].c ?? 'w'];
          if (side !== 'center' && inputLength(page, key)) field(x, y + 16, width, value, key);
          else if (/[<>*]/.test(value)) button(value, x, y + 16, width, key, false, color);
          else {
            text(value, x, y + 34, color, 23, width);
            if (side !== 'center') area(x, y - 10, width, 67, key);
          }
        }
      });
    }
  }
  rule(748);
  button('MSG LIST', 8, 756, 114, 'MSG');
  text(f.msg ?? '', 141, 775, amber, 22, 482);
  if (ab.mfdMenu != null) {
    const menu = ab.mfdMenu;
    area(0, 105, 640, 695, menu === 4 ? 'MSG' : selectors[menu]);
    if (menu === 4) {
      rect(7, 669, 624, 76, '#262632', grey);
      text(f.msg ?? 'NO MESSAGES', 26, 707, f.msg ? amber : white);
    } else options[menu].forEach(([t, k], i) => button(t, Math.min(428, 4 + 158 * menu), 72 + i * 46, 208, k, false, white, 46));
  }
  return targets;
}

export function mfdHit(s: SimState, u: number, v: number) {
  return layout(s)
    .reverse()
    .find(({ x, y, w, h }) => u * 640 >= x && u * 640 < x + w && v * 800 >= y && v * 800 < y + h)?.key;
}
export function mfdFields(s: SimState) {
  const fields = new Map<string, Target>();
  for (const t of layout(s)) if (t.key && /^[LR][1-6]$/.test(t.key) && !fields.has(t.key)) fields.set(t.key, t);
  return fields;
}
export function drawMfdFms(g: G, W: number, H: number, s: SimState) {
  g.save();
  g.scale(W / 640, H / 800);
  layout(s, g);
  g.restore();
}
