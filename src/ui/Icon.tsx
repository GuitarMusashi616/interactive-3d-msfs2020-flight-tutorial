/** Line icons for the touch layout (drawn here: phone fonts miss or recolour many symbols). */
const PATHS = {
  menu: 'M4 7h16M4 12h16M4 17h16',
  zoomIn: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-5.5-5.5M10 7.5v5M7.5 10h5',
  zoomOut: 'M10 4a6 6 0 1 0 0 12 6 6 0 0 0 0-12zM20 20l-5.5-5.5M7.5 10h5',
  seat: 'M4 11l8-7 8 7M6 10v10h12V10',
  plane: 'M21 12.5 13 10V5.5a1.5 1.5 0 0 0-3 0V10l-8 2.5V15l8-1.5V18l-2 1.5V21l3.5-1 3.5 1v-1.5L13 18v-4.5l8 1.5z',
  move: 'M12 3v18M3 12h18M12 3 9.500 5.500M12 3l2.500 2.500M12 21l-2.500-2.500M12 21l2.500-2.500M3 12l2.500-2.500M3 12l2.500 2.500M21 12l-2.500-2.500M21 12l-2.500 2.500',
  stick: 'M12 15V6M12 6a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM5 21c0-4 3-6 7-6s7 2 7 6z',
  keypad: 'M4 4h16v16H4zM8 8h8M8 12h.01M12 12h.01M16 12h.01M8 16h.01M12 16h.01M16 16h.01',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  eyeOff: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM4 4l16 16',
  expand: 'M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5',
  target: 'M12 5a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM12 2v5M12 17v5M2 12h5M17 12h5',
  drag: 'M7 12H2m0 0 3-3m-3 3 3 3M17 12h5m0 0-3-3m3 3-3 3M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  pinch: 'M14 10l7-7M21 3h-5M21 3v5M10 14l-7 7M3 21h5M3 21v-5',
  tap: 'M9 11V5a2 2 0 0 1 4 0v6l5 1.500a2 2 0 0 1 1.500 2.300L18.500 21H11l-5-6a1.500 1.500 0 0 1 2.300-2z',
  knob: 'M12 5a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 13V7M12 1v1M3 4l1 1M21 4l-1 1',
} as const;

export function Icon({ name, size = 20 }: { name: keyof typeof PATHS; size?: number }) {
  return (
    <svg className="m-icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}
