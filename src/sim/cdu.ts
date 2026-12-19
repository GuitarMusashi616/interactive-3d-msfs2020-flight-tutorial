/** CDU (CJ4) / MCDU (A320) / MFD FMS pages (A380) dispatch: one entry point for key presses and rendering. */
import { PROFILES } from '../aircraft';
import { pressKey, renderCdu, type CduKey, type CduScreen, type FmsContext, type FmsState } from './fms';
import { pressMcdu, renderMcdu } from './mcdu';

export function pressAny(f: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  return PROFILES[ctx.aircraft ?? 'cj4'].fms.kind === 'airbus' ? pressMcdu(f, key, ctx) : pressKey(f, key, ctx);
}

export function renderAny(f: FmsState, ctx: FmsContext): CduScreen {
  return PROFILES[ctx.aircraft ?? 'cj4'].fms.kind === 'airbus' ? renderMcdu(f, ctx) : renderCdu(f, ctx);
}
