/** Phone / tablet support: detection, the touch UI state, and mouse → touch wording. */
import { useSyncExternalStore } from 'react';
import { create } from 'zustand';

const QUERY = '(pointer: coarse)';

/** A touch-first device (`?ui=mobile` / `?ui=desktop` in the URL forces either layout). */
export function isMobile(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  const forced = new URLSearchParams(window.location.search).get('ui');
  if (forced === 'mobile') return true;
  if (forced === 'desktop') return false;
  return window.matchMedia(QUERY).matches || /Android|iPhone|iPad|iPod/i.test(navigator.userAgent);
}

export function useMobile(): boolean {
  return useSyncExternalStore((cb) => {
    const m = window.matchMedia(QUERY);
    m.addEventListener('change', cb);
    return () => m.removeEventListener('change', cb);
  }, isMobile);
}

interface TouchState {
  /** Knob / lever being operated: its pad is open and dragging it on screen turns it. */
  selected: string | null;
  /** Only the 3D view: every panel hidden. */
  bare: boolean;
  /** The step card shows just its title line. */
  compact: boolean;
  joystick: boolean;
  guide: boolean;
  /** Quick zoom (see scene/quickZoom.ts): zoomed in, or waiting for the tap that picks the spot. */
  zoomed: boolean;
  zoomPick: boolean;
  select: (id: string | null) => void;
}

export const useTouch = create<TouchState>((set) => ({
  selected: null,
  bare: false,
  compact: false,
  joystick: false,
  guide: false,
  zoomed: false,
  zoomPick: false,
  select: (selected) => set({ selected }),
}));

/**
 * Joystick deflection, −1…1 (x: right, y: forward, z: up), and its Fast toggle (the on-screen "hold Shift").
 * Read every frame by the camera rig.
 */
export const walkStick = { x: 0, y: 0, z: 0, fast: false };

/** Screen px covered at the top / bottom, so the camera can centre targets in what is left. */
export const insets = { top: 0, bottom: 0 };

export const buzz = () => {
  try {
    navigator.vibrate?.(8);
  } catch {
    /* not allowed yet */
  }
};

/** Lesson texts are written for a mouse: reword them for touch. */
export function touchText(s: string): string {
  return s
    .replace(/\s*\((?:left-click|right-click|scroll|click it|click the yoke)[^)]*\)/gi, '')
    .replace(/: left-click the SPEED BRAKE lever \(it pulls up\)/i, ' with the SPEED BRAKE lever (it pulls up)')
    .replace(/,? or type on your keyboard[^.]*(?=\.)/gi, '')
    .replace(/,? or click the CDU screen and type[^.]*(?=\.)/gi, '')
    .replace(/Click the M?CDU screen to type with your keyboard( instead)?\.?/gi, '')
    .replace(/(?:Shift \+ scroll =|Spin the wheel quickly \(or hold Shift\) for) 1,000 ft steps\./gi, 'Use ++ / −− for 1,000 ft steps.')
    .replace(/Three left-clicks on either lever( \([^)]*\))?, or scroll up\./i, 'Tap ▲ Forward three times$1.')
    .replace(/\s*\(keyboard:[^)]*\)/gi, '')
    .replace(/\bScroll (?=the )/g, 'Turn ')
    .replace(/\s*\([^)]*\bkeyboard default[^)]*\)/gi, '')
    .replace(/\s*\(left-click\)/gi, '')
    .replace(/\b(?:left-)?click(s?)\b/g, 'tap$1')
    .replace(/\b(?:Left-)?Click(s?)\b/g, 'Tap$1')
    .trim();
}
