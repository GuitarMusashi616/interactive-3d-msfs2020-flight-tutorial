/**
 * Helpers for the lessons' template variables (src/data/vars.ts and each aircraft's lessonVars): where the
 * route's runway, SID, STAR, approach and their transitions are in the FMS lists, and the route entries
 * to type, so the FMS lessons work for any route the route builder picks.
 */
import { standardPlan, type RouteInfo } from '../sim/route';
import { distanceNm } from '../sim/navdb';
import { approachesFor, fixChoices, lastLegBefore, sidsFor, starsFor } from './plan';
import type { Plan } from './types';

/** A template variable: text, number, flag, key list, or a list of variable sets (for `each` steps). */
export type VarValue = string | number | boolean | string[] | LessonVars[];
export type LessonVars = { [name: string]: VarValue };

/** The keys that choose item `index` of a list shown `per` a page from line `first`, turning pages with `next`. */
export function pagedKeys(index: number, side: 'L' | 'R', per = 5, first = 1, next = 'NEXT'): string[] {
  const i = Math.max(0, index);
  return [...Array<string>(Math.floor(i / per)).fill(next), `${side}${first + (i % per)}`];
}

/** The keys that choose item `index` of an Airbus DEPARTURE / ARRIVAL list (rows 2–5, scrolled with UP). */
export function scrolledKeys(index: number): string[] {
  const i = Math.max(0, index);
  return i < 4 ? [`L${i + 2}`] : [...Array<string>(i - 3).fill('UP'), 'L5'];
}

/** The line-select key a key list ends on, as a control id (the step's target). */
export const lskTarget = (keys: string[]) => `cdu.${(keys.filter((k) => /^[LR]\d$/.test(k)).pop() ?? keys[keys.length - 1]).toLowerCase()}`;

/** Where the route's procedures are in the lists (0-based; -1 when the route has none). */
export function procIndexes(r: RouteInfo) {
  const plan = standardPlan(r);
  const dep: Plan = { ...plan, sid: null, sidTrans: null };
  const arr: Plan = { ...plan, star: null, starTrans: null };
  return {
    rwy: r.depRwyIndex,
    sid: r.sid ? sidsFor(dep).findIndex((s) => s.name === r.sid!.name) : -1,
    sidTrans: r.sid && r.sidTrans ? r.sid.transitions.findIndex((t) => t.name === r.sidTrans) : -1,
    appr: approachesFor(plan).findIndex((a) => a.name === r.approach.name),
    appTrans: r.approach.transitions.findIndex((t) => t.name === r.appTrans),
    star: r.star ? starsFor(arr).findIndex((s) => s.name === r.star!.name) : -1,
    starTrans: r.star && r.starTrans ? r.star.transitions.findIndex((t) => t.name === r.starTrans) : -1,
  };
}

/** One en-route entry of the route, as the lessons type it. */
export interface LessonEntry {
  i: number;
  via: string;
  to: string;
  awy: boolean;
  /** Keys that pick the fix on the SELECT DESIRED WPT page when its name is not unique ([] if it is). */
  sel: string[];
}

export function lessonEntries(r: RouteInfo): LessonEntry[] {
  const plan = standardPlan(r);
  const ctx = [r.origin.ident, r.dest.ident];
  return r.route.map((e, i) => {
    const awy = e.via !== 'DIRECT';
    let sel: string[] = [];
    if (!awy) {
      const choices = fixChoices(e.to, lastLegBefore(plan, i), ctx);
      if (choices.length > 1) {
        const at = e.lat !== undefined && e.lon !== undefined ? { lat: e.lat, lon: e.lon } : choices[0];
        let k = 0;
        choices.forEach((c, j) => {
          if (distanceNm(c, at) < distanceNm(choices[k], at)) k = j;
        });
        sel = pagedKeys(k, 'L', 5, 1, 'R6');
      }
    }
    return { i, via: e.via, to: e.to, awy, sel };
  });
}

/** Text for an entry whose fix name is not unique. */
export const selText = (e: LessonEntry) =>
  e.sel.length ? ` Several fixes are called ${e.to}: on the SELECT DESIRED WPT page pick the one ${e.sel.length > 1 ? 'listed on a later page' : `on line ${e.sel[0].slice(1)}`} (nearest the route).` : '';

/**
 * Key variables of the units with two-column procedure pages, five lines a page and NEXT to turn pages
 * (CJ4 CDU, G3X, GTC): runways / approaches on the right, SIDs / STARs on the left; once one is chosen
 * its list shows it first, then its transitions. Route entries: `rows` route lines a page from line
 * `firstRow`, plus `before` rows (the SID line on the CJ4) and a first page with fewer lines (`firstPage`).
 */
export function columnListVars(r: RouteInfo, route: { rows: number; firstRow: number; before?: number; firstPage?: { rows: number; firstRow: number } }): LessonVars {
  const idx = procIndexes(r);
  const keys = {
    rwyKeys: pagedKeys(idx.rwy, 'R'),
    sidKeys: pagedKeys(idx.sid, 'L'),
    sidTransKeys: pagedKeys(idx.sidTrans + 1, 'L'),
    apprKeys: pagedKeys(idx.appr, 'R'),
    appTransKeys: pagedKeys(idx.appTrans + 1, 'R'),
    starKeys: pagedKeys(idx.star, 'L'),
    starTransKeys: pagedKeys(idx.starTrans + 1, 'L'),
  };
  const out: LessonVars = { ...keys };
  for (const [k, v] of Object.entries(keys)) {
    out[k.replace('Keys', 'Target')] = lskTarget(v);
    out[k.replace('Keys', 'KeyText')] = keyText(v);
  }
  const fp = route.firstPage;
  const place = (row: number) => {
    if (fp && row < fp.rows) return { page: 1, lsk: fp.firstRow + row };
    const r2 = row - (fp?.rows ?? 0);
    return { page: (fp ? 2 : 1) + Math.floor(r2 / route.rows), lsk: route.firstRow + (r2 % route.rows) };
  };
  out.route = lessonEntries(r).map((e) => {
    const row = e.i + (route.before ?? 0);
    const at = place(row);
    const nav = e.i > 0 && at.page > place(row - 1).page ? ['NEXT'] : [];
    const viaKeys = [...nav, e.via, `L${at.lsk}`];
    const toKeys = [...(e.awy ? [] : nav), e.to, `R${at.lsk}`, ...e.sel];
    const nextText = nav.length ? 'Press NEXT for the next page of the plan, then t' : 'T';
    // After an airway the TO goes on the line its VIA just went on: no NEXT (as in toKeys).
    const toNextText = e.awy ? 'T' : nextText;
    return { viaKeys, toKeys, viaTarget: `cdu.l${at.lsk}`, toTarget: `cdu.r${at.lsk}`, viaLsk: `${at.lsk}L`, toLsk: `${at.lsk}R`, nextText, toNextText };
  });
  return out;
}

/** "LSK 3L", or "NEXT, then LSK 2R". */
export function keyText(keys: string[]): string {
  const last = keys[keys.length - 1];
  const lsk = /^([LR])(\d)$/.exec(last);
  const name = lsk ? `LSK ${lsk[2]}${lsk[1]}` : last;
  const pre = keys.slice(0, -1);
  if (!pre.length) return name;
  const n = pre.length;
  return `${pre[0]}${n > 1 ? ` ×${n}` : ''}, then ${name}`;
}
