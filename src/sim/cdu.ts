/** The aircraft's FMS front end (CDU, MCDU or MFD pages): one entry point for key presses and rendering. */
import { definitionOf } from '../aircraft/definitions';
import type { CduKey, CduScreen, FmsContext, FmsState } from './fms';

export function pressAny(f: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  return definitionOf(ctx.aircraft).fms.press(f, key, ctx);
}

export function renderAny(f: FmsState, ctx: FmsContext): CduScreen {
  return definitionOf(ctx.aircraft).fms.render(f, ctx);
}
