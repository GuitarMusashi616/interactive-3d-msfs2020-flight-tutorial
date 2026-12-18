/** CDU (CJ4) / MCDU (A320) / MFD FMS pages (A380) dispatch: one entry point for key presses and rendering. */
import { isAirbus } from '../config';
import { pressKey, renderCdu, type CduKey, type CduScreen, type FmsContext, type FmsState } from './fms';
import { pressMcdu, renderMcdu } from './mcdu';

export function pressAny(f: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  return isAirbus(ctx.aircraft ?? 'cj4') ? pressMcdu(f, key, ctx) : pressKey(f, key, ctx);
}

export function renderAny(f: FmsState, ctx: FmsContext): CduScreen {
  return isAirbus(ctx.aircraft ?? 'cj4') ? renderMcdu(f, ctx) : renderCdu(f, ctx);
}
