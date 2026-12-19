import { AIRBUS_MCDU, mcduOf, pressMcdu, renderMcdu } from '../airbus/mcdu';
import { screenRows, sg } from '../../fms/unit';
import type { CduKey, FmsFrontEnd } from '../../fms/types';
import { findAirport } from '../../sim/navdb';

function coordinate(value: number, latitude: boolean) {
  const hemisphere = latitude ? (value < 0 ? 'S' : 'N') : (value < 0 ? 'W' : 'E');
  const tenths = Math.round(Math.abs(value) * 600);
  return hemisphere + String(Math.floor(tenths / 600)).padStart(latitude ? 2 : 3, '0')
    + ((tenths % 600) / 10).toFixed(1).padStart(4, '0');
}

// The video never opens MENU. Offer shortcuts only to working trainer pages.
const menu: [CduKey, CduKey, string][] = [
  ['L1', 'INIT', 'INIT'], ['L2', 'FPLN', 'F-PLN'], ['L3', 'PERF', 'TO/APPR'],
  ['L4', 'PROG', 'PROG'], ['L5', 'DIR', 'DIR'], ['L6', 'DATA', 'REF'],
];
// Route INIT entries through the matching family validators.
const initKeys: Record<string, CduKey> = { L4: 'L5', L5: 'L6', L6: 'L3' };
export const A310_MCDU: FmsFrontEnd<'mcdu'> = {
  ...AIRBUS_MCDU,
  phosphor: { background: '#03180e', foreground: '#adffb6' },
  pad: {
    ...AIRBUS_MCDU.pad,
    fn: AIRBUS_MCDU.pad.fn.map(row => row.map(([key, label]) => [key, key === 'DATA' ? 'REF' : key === 'PERF' ? 'TO/APPR' : label])),
  },
  press(f, key, ctx) {
    if (!ctx.powered) return f;
    const page = (name: string) => ({ ...f, page: name, pageNum: 1, msg: null });
    if (f.page === 'MENU') key = menu.find(([lsk]) => lsk === key)?.[1] ?? key;
    if (key === 'DATA') return page('STATUS');
    if (f.page === 'ROUTES' && key === 'R6') return page('INIT');
    if (f.page === 'INIT') {
      if (key === 'R1') {
        const next = pressMcdu(f, key, ctx);
        if (next.msg) return next;
        // Rechecking the same pair must not erase a programmed departure.
        if (next.act.origin === f.act.origin && next.act.dest === f.act.dest)
          return { ...page('ROUTES'), scratch: '' };
        return { ...next, page: 'ROUTES' };
      }
      if (key === 'R4') {
        if (!f.act.origin || !ctx.irsNav || !ctx.onGround || ctx.gsKt > 1)
          return { ...f, msg: 'CHECK IRS POSITION' };
        return { ...f, msg: null, mcdu: { ...mcduOf(f), irsAccepted: true } };
      }
      if (key === 'L3') return { ...f, msg: 'NOT ALLOWED' };
      key = initKeys[key] ?? key;
    }
    return pressMcdu(f, key, ctx);
  },
  render(f, ctx) {
    const { rows, set } = screenRows();
    const ab = mcduOf(f);
    const field = (i: number, side: 'left' | 'right', label: string, value: string) =>
      set(i, side, [sg(label, 'g', true)], [sg(value, 'g')]);
    let title = '';
    if (f.page === 'MENU') {
      title = 'A310 MENU';
      for (const [key, , label] of menu) field(Number(key[1]), 'left', '', '<' + label);
    } else if (f.page === 'STATUS') {
      title = 'A310-300';
      field(1, 'left', 'ENG', 'CF6-80-C2A2');
      field(2, 'left', 'ACTIVE DATA BASE', 'TRAINER');
      field(2, 'right', '', 'EXAMPLE');
      field(3, 'left', 'SECOND DATA BASE', 'NONE');
      field(4, 'left', 'OP PROGRAM', 'OS10607');
      field(6, 'left', 'PERF FACTORS', '0.0');
    } else if (f.page === 'ROUTES') {
      field(1, 'left', '', 'NONE');
      field(6, 'right', '', 'RETURN>');
    } else if (f.page === 'INIT') {
      title = 'INIT';
      const origin = findAirport(f.act.origin ?? '');
      field(1, 'left', 'CO RTE', '□□□□□□□/□□□□');
      field(1, 'right', 'FROM/TO', origin ? origin.ident + '/' + f.act.dest : '□□□□/□□□□');
      field(2, 'left', 'ALTN RTE', '--------');
      field(2, 'right', 'ALTN', ab.alternate ?? '----');
      field(3, 'left', 'LAT', origin ? coordinate(origin.lat, true) : '----.-');
      field(3, 'right', 'LONG', origin ? coordinate(origin.lon, false) : '-----.-');
      // Entries not made yet show dashes, not a value the crew never typed.
      field(4, 'left', 'COST INDEX', ab.ci == null ? '---' : String(ab.ci));
      if (origin && !ab.irsAccepted) field(4, 'right', '', 'ALIGN IRS>');
      field(5, 'left', 'CRZ FL', f.crzAlt ? 'FL' + f.crzAlt / 100 : '-----');
      field(5, 'right', 'TEMP/TROPO', (ab.crzTemp ?? '---') + '/-----');
      field(6, 'left', 'FLT ID', ab.fltNbr ?? '□□□□□□□');
      field(6, 'right', 'CRZ WIND', '---/---');
    } else return renderMcdu(f, ctx);
    const prompt = !ab.irsAccepted && ctx.irsNav && f.page !== 'ROUTES' ? 'ALIGN IRS' : '';
    return { title: { center: [sg(title, 'g')] }, rows, scratch: [sg(f.msg || f.scratch || prompt, 'g')], exec: false };
  },
};
