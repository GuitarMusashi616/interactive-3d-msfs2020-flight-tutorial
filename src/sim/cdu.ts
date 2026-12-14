/** CDU (CJ4) / MCDU (A320) dispatch: one entry point for key presses and rendering. */
import { pressKey, renderCdu, type CduKey, type CduScreen, type FmsContext, type FmsState } from './fms';
import { pressMcdu, renderMcdu } from './mcdu';

export function pressAny(f: FmsState, key: CduKey, ctx: FmsContext): FmsState {
  return ctx.aircraft === 'a320' ? pressMcdu(f, key, ctx) : pressKey(f, key, ctx);
}

export function renderAny(f: FmsState, ctx: FmsContext): CduScreen {
  return ctx.aircraft === 'a320' ? renderMcdu(f, ctx) : renderCdu(f, ctx);
}
