import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { useTouch, walkStick } from '../mobile';
import { useKeyLabel } from '../keybindings';

/**
 * On-screen camera movement (the Move button): a stick to walk (forward / back / sideways), ▲ / ▼ to move up and
 * down, and Fast (the keyboard's "faster" key). On phones under the left thumb; on a computer it is dragged with
 * the mouse and has a close button.
 */
export function WalkPad({ desktop = false }: { desktop?: boolean }) {
  const knob = useRef<HTMLDivElement>(null);
  const active = useRef<number | null>(null);
  const [fast, setFast] = useState(walkStick.fast);
  const upKey = useKeyLabel('camUp');
  const downKey = useKeyLabel('camDown');
  const fastKey = useKeyLabel('fast');
  const R = 42;
  const set = (x: number, y: number) => {
    walkStick.x = x;
    walkStick.y = y;
    if (knob.current) knob.current.style.transform = `translate(${x * R}px, ${-y * R}px)`;
  };
  useEffect(() => {
    const stop = () => Object.assign(walkStick, { x: 0, y: 0, z: 0 });
    window.addEventListener('blur', stop);
    return () => {
      window.removeEventListener('blur', stop);
      stop();
    };
  }, []);
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current !== e.pointerId) return;
    const r = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - r.left - r.width / 2) / R;
    const y = -(e.clientY - r.top - r.height / 2) / R;
    const len = Math.hypot(x, y);
    if (len < 0.15) return set(0, 0);
    const k = len > 1 ? 1 / len : 1;
    set(x * k, y * k);
  };
  const end = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (active.current !== e.pointerId) return;
    active.current = null;
    set(0, 0);
  };
  const lift = (z: number) => ({
    onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => {
      e.currentTarget.setPointerCapture(e.pointerId);
      walkStick.z = z;
    },
    onPointerUp: () => void (walkStick.z = 0),
    onPointerCancel: () => void (walkStick.z = 0),
    onLostPointerCapture: () => void (walkStick.z = 0),
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  });
  const toggleFast = () => {
    walkStick.fast = !walkStick.fast;
    setFast(walkStick.fast);
  };
  return (
    <div className={`m-walk ${desktop ? 'walk-desktop' : ''}`}>
      <div
        className="m-stick"
        role="application"
        aria-label="Walk: drag to move"
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          active.current = e.pointerId;
          move(e);
        }}
        onPointerMove={move}
        onPointerUp={end}
        onPointerCancel={end}
      >
        <div ref={knob} />
      </div>
      <div className="m-lift">
        <button aria-label="Move up" title={desktop && upKey ? `Move up (${upKey})` : undefined} {...lift(1)}>
          ▲
        </button>
        <button className={`m-fast ${fast ? 'on' : ''}`} aria-pressed={fast} onClick={toggleFast} title={desktop && fastKey ? `Move faster (or hold ${fastKey})` : undefined}>
          Fast
        </button>
        <button aria-label="Move down" title={desktop && downKey ? `Move down (${downKey})` : undefined} {...lift(-1)}>
          ▼
        </button>
      </div>
      {desktop && (
        <button className="icon walk-close" onClick={() => useTouch.setState({ joystick: false })} aria-label="Hide the move controls" title="Hide (the keys keep working)">
          ×
        </button>
      )}
    </div>
  );
}
