/**
 * Keyboard bindings: which keys walk the camera and fly the aircraft. Two keys (chords) per action, changed in
 * the menu's Controls page and kept in localStorage (per browser).
 *
 * A chord is written `Mod+Mod+Code`: `Code` is a KeyboardEvent.code (KeyW, ArrowUp, Numpad8…), each `Mod`
 * either a side-less modifier (Shift, Ctrl, Alt, Meta) or one side's own key code (AltRight, ShiftLeft…). A chord
 * may also be a modifier on its own (Shift), held like any key.
 */
import { create } from 'zustand';

export type BindingId =
  | 'walkForward'
  | 'walkBack'
  | 'walkLeft'
  | 'walkRight'
  | 'camUp'
  | 'camDown'
  | 'fast'
  | 'seat'
  | 'pitchDown'
  | 'pitchUp'
  | 'rollLeft'
  | 'rollRight'
  | 'yawLeft'
  | 'yawRight'
  | 'center'
  | 'thrustUp'
  | 'thrustDown'
  | 'brakes'
  | 'simSlower'
  | 'simFaster';

export type Slots = [string | null, string | null];

export interface BindingInfo {
  id: BindingId;
  label: string;
  group: 'Camera' | 'Flying' | 'Simulation';
  defaults: Slots;
}

export const BINDINGS: BindingInfo[] = [
  { id: 'walkForward', group: 'Camera', label: 'Move forward', defaults: ['ArrowUp', null] },
  { id: 'walkBack', group: 'Camera', label: 'Move back', defaults: ['ArrowDown', null] },
  { id: 'walkLeft', group: 'Camera', label: 'Move left', defaults: ['ArrowLeft', null] },
  { id: 'walkRight', group: 'Camera', label: 'Move right', defaults: ['ArrowRight', null] },
  { id: 'camUp', group: 'Camera', label: 'Move up', defaults: ['AltRight+ArrowUp', 'PageUp'] },
  { id: 'camDown', group: 'Camera', label: 'Move down', defaults: ['AltRight+ArrowDown', 'PageDown'] },
  { id: 'fast', group: 'Camera', label: 'Move faster (hold)', defaults: ['Shift', null] },
  { id: 'seat', group: 'Camera', label: 'Back to the seat', defaults: ['Ctrl+Space', null] },
  { id: 'pitchDown', group: 'Flying', label: 'Push the stick (nose down)', defaults: ['KeyW', 'Numpad8'] },
  { id: 'pitchUp', group: 'Flying', label: 'Pull the stick (nose up)', defaults: ['KeyS', 'Numpad2'] },
  { id: 'rollLeft', group: 'Flying', label: 'Bank left', defaults: ['KeyA', 'Numpad4'] },
  { id: 'rollRight', group: 'Flying', label: 'Bank right', defaults: ['KeyD', 'Numpad6'] },
  { id: 'yawLeft', group: 'Flying', label: 'Rudder / steer left', defaults: ['KeyQ', 'Numpad0'] },
  { id: 'yawRight', group: 'Flying', label: 'Rudder / steer right', defaults: ['KeyE', 'NumpadEnter'] },
  { id: 'center', group: 'Flying', label: 'Centre the controls', defaults: ['KeyX', 'Numpad5'] },
  { id: 'thrustUp', group: 'Flying', label: 'More thrust', defaults: ['KeyR', 'NumpadAdd'] },
  { id: 'thrustDown', group: 'Flying', label: 'Less thrust', defaults: ['KeyF', 'NumpadSubtract'] },
  { id: 'brakes', group: 'Flying', label: 'Brakes (hold)', defaults: ['KeyB', null] },
  { id: 'simSlower', group: 'Simulation', label: 'Slower simulation', defaults: ['Comma', null] },
  { id: 'simFaster', group: 'Simulation', label: 'Faster simulation', defaults: ['Period', null] },
];

const INFO = Object.fromEntries(BINDINGS.map((b) => [b.id, b])) as Record<BindingId, BindingInfo>;
export const DEFAULT_BINDINGS = Object.fromEntries(BINDINGS.map((b) => [b.id, [...b.defaults]])) as Record<BindingId, Slots>;

const KEY = 'cockpit-trainer-keys-v1';

function load(): Record<BindingId, Slots> {
  const out = structuredClone(DEFAULT_BINDINGS);
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Record<BindingId, Slots>> | null;
    for (const b of BINDINGS) {
      const v = raw?.[b.id];
      if (Array.isArray(v) && v.length === 2 && v.every((c) => c === null || typeof c === 'string')) out[b.id] = [v[0], v[1]];
    }
  } catch {
    /* storage blocked or corrupt: the defaults */
  }
  return out;
}

interface KeyState {
  bindings: Record<BindingId, Slots>;
  /** Puts `chord` in a slot; another action using it loses it (one key, one action). Returns that action. */
  bind: (id: BindingId, slot: 0 | 1, chord: string | null) => BindingId | null;
  reset: () => void;
}

const save = (b: Record<BindingId, Slots>) => {
  try {
    localStorage.setItem(KEY, JSON.stringify(b));
  } catch {
    /* storage blocked: kept for this visit */
  }
};

export const useKeys = create<KeyState>((set, get) => ({
  bindings: load(),
  bind(id, slot, chord) {
    const bindings = structuredClone(get().bindings);
    let taken: BindingId | null = null;
    if (chord)
      for (const b of BINDINGS)
        for (const s of [0, 1] as const)
          if (bindings[b.id][s] === chord && !(b.id === id && s === slot)) {
            bindings[b.id][s] = null;
            if (b.id !== id) taken = b.id;
          }
    bindings[id][slot] = chord;
    save(bindings);
    set({ bindings });
    return taken;
  },
  reset() {
    const bindings = structuredClone(DEFAULT_BINDINGS);
    save(bindings);
    set({ bindings });
  },
}));

// ───────────────────────────── chords ─────────────────────────────

const GENERIC: Record<string, string[]> = {
  Shift: ['ShiftLeft', 'ShiftRight'],
  Ctrl: ['ControlLeft', 'ControlRight'],
  Alt: ['AltLeft', 'AltRight'],
  Meta: ['MetaLeft', 'MetaRight'],
};
const MODIFIER_CODES = new Set(Object.values(GENERIC).flat());
export const isModifierCode = (code: string) => MODIFIER_CODES.has(code);

interface Chord {
  code: string;
  mods: string[];
}
const parse = (chord: string): Chord => {
  const parts = chord.split('+');
  return { code: parts[parts.length - 1], mods: parts.slice(0, -1) };
};

/** Keys held down now, by code (kept by the listeners below). */
const held = new Set<string>();
const isHeld = (k: string) => (GENERIC[k] ? GENERIC[k].some((c) => held.has(c)) : held.has(k));
const modOf = (k: string) => Object.keys(GENERIC).find((g) => g === k || GENERIC[g].includes(k));

if (typeof window !== 'undefined') {
  window.addEventListener(
    'keydown',
    (e) => {
      // Keys typed into a form field (the arrows in a select) do not walk.
      if (!isField(e.target) || isModifierCode(e.code)) held.add(e.code);
      // Alt on its own would move the focus to the browser's menu (Windows): not while it is part of a binding.
      if (e.code.startsWith('Alt') && !isField(e.target) && usedAsModifier(e.code)) e.preventDefault();
    },
    true,
  );
  window.addEventListener(
    'keyup',
    (e) => {
      held.delete(e.code);
      if (e.code.startsWith('Alt') && !isField(e.target) && usedAsModifier(e.code)) e.preventDefault();
    },
    true,
  );
  window.addEventListener('blur', () => held.clear());
}

function usedAsModifier(code: string) {
  return Object.values(useKeys.getState().bindings).some((slots) =>
    slots.some((c) => c && parse(c).mods.some((m) => m === code || GENERIC[m]?.includes(code))),
  );
}

export const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement && (/^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName) || el.isContentEditable);

/** The chord typed in this key event (for the Controls page): modifiers held, then the key. */
export function chordOf(e: KeyboardEvent): string {
  const mods: string[] = [];
  // Right Alt is its own modifier (AltGr on many keyboards); the others are side-less. AltGr also reports Ctrl.
  const altRight = held.has('AltRight') || e.code === 'AltRight';
  if (e.ctrlKey && !altRight && !isModifierCode(e.code)) mods.push('Ctrl');
  if (altRight && e.code !== 'AltRight') mods.push('AltRight');
  else if (e.altKey && !isModifierCode(e.code)) mods.push('Alt');
  if (e.metaKey && !isModifierCode(e.code)) mods.push('Meta');
  if (e.shiftKey && !isModifierCode(e.code)) mods.push('Shift');
  // A modifier alone (Shift for "faster") is bound side-less, except Right Alt.
  const code = isModifierCode(e.code) && e.code !== 'AltRight' ? modOf(e.code)! : e.code;
  return [...mods, code].join('+');
}

const slotsOf = (id: BindingId) => useKeys.getState().bindings[id];

/**
 * A held action (walking): one of its chords is down, and no other binding with the same key and more
 * modifiers is (Right Alt + ↑ moves up, not forward as well). Shift held besides does not count against it.
 */
export function actionHeld(id: BindingId): boolean {
  const all = useKeys.getState().bindings;
  return slotsOf(id).some((c) => {
    if (!c) return false;
    const { code, mods } = parse(c);
    if (!isHeld(code) || !mods.every(isHeld)) return false;
    return !Object.values(all).some((slots) =>
      slots.some((o) => {
        if (!o || o === c) return false;
        const p = parse(o);
        return p.code === code && p.mods.length > mods.length && mods.every((m) => p.mods.includes(m)) && p.mods.every(isHeld);
      }),
    );
  });
}

/** This key event is one of the action's chords (extra Shift is allowed: it changes the step size). */
export function matches(e: KeyboardEvent, id: BindingId): boolean {
  return slotsOf(id).some((c) => {
    if (!c) return false;
    const { code, mods } = parse(c);
    if (e.code !== code && !(GENERIC[code]?.includes(e.code))) return false;
    if (!mods.every((m) => (m === 'Shift' ? e.shiftKey : m === 'Ctrl' ? e.ctrlKey : m === 'Alt' ? e.altKey : m === 'Meta' ? e.metaKey : isHeld(m))))
      return false;
    const altRight = mods.includes('AltRight');
    // No Ctrl / Alt / Meta the chord does not ask for (AltGr reports Ctrl as well).
    if (e.ctrlKey && !mods.includes('Ctrl') && !altRight) return false;
    if (e.altKey && !mods.includes('Alt') && !altRight) return false;
    if (e.metaKey && !mods.includes('Meta')) return false;
    return true;
  });
}

/** Is `code` the key (not a modifier) of one of these actions' chords? */
export function isKeyOf(code: string, ids: BindingId[]): boolean {
  return ids.some((id) => slotsOf(id).some((c) => !!c && parse(c).code === code));
}

const NAMES: Record<string, string> = {
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  PageUp: 'Page Up',
  PageDown: 'Page Down',
  AltRight: 'Right Alt',
  AltLeft: 'Left Alt',
  ShiftLeft: 'Left Shift',
  ShiftRight: 'Right Shift',
  ControlLeft: 'Left Ctrl',
  ControlRight: 'Right Ctrl',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Semicolon: ';',
  Quote: "'",
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Minus: '-',
  Equal: '=',
  Backquote: '`',
  Space: 'Space',
  NumpadAdd: 'Num +',
  NumpadSubtract: 'Num −',
  NumpadMultiply: 'Num *',
  NumpadDivide: 'Num /',
  NumpadEnter: 'Num Enter',
  NumpadDecimal: 'Num .',
};

/** How a chord is shown: "Right Alt + ↑", "W", "Num 8". */
export function chordLabel(chord: string | null): string {
  if (!chord) return '';
  return chord
    .split('+')
    .map((k) => NAMES[k] ?? k.replace(/^Key/, '').replace(/^Digit/, '').replace(/^Numpad(\d)$/, 'Num $1'))
    .join(' + ');
}

/** The first key of an action, for hints ("W"); empty when it has none. */
export const keyLabel = (id: BindingId) => chordLabel(slotsOf(id)[0] ?? slotsOf(id)[1]);

/** React: the label of an action's first key, kept up to date. */
export const useKeyLabel = (id: BindingId) => useKeys((s) => chordLabel(s.bindings[id][0] ?? s.bindings[id][1]));

export const bindingInfo = (id: BindingId) => INFO[id];
