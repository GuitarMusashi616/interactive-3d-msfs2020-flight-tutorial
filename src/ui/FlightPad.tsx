import { useEffect, useRef, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { leverLabel, PROFILES, profileOf } from '../aircraft';
import { useConfig } from '../config';
import { meanN1 } from '../sim/state';
import { useMobile } from '../mobile';
import { byHand, STEER_MAX, STICK_MAX } from '../sim/flying';
import { useShallow } from 'zustand/react/shallow';
import { modelOf, useSim, type SimState } from '../sim/sim';
import { APRON, connectors, RWY_WIDTH, standPoint, taxiInfo, TWY_WIDTH, TWY_X } from '../sim/taxi';
import { currentStep, useTrainer } from '../store';
import { cduKeyboardOn } from './CduPopout';
import { stepSpeed } from './SimControls';
import { actionHeld, isField, isKeyOf, keyLabel, matches, useKeys, type BindingId } from '../keybindings';

const fly = (action: string, dir?: 1 | -1, value?: number) => useTrainer.getState().fly(action, dir, value);

/** On screen when the user wants it, and by itself on the steps that are flown or taxied. */
export function useFlightPad(): boolean {
  const on = useTrainer((s) => s.flightPad);
  const step = useTrainer(currentStep);
  const closedFor = useTrainer((s) => s.padClosedFor);
  return on || (!!step?.fly && closedFor !== step.id);
}

function close() {
  const t = useTrainer.getState();
  if (t.flightPad) t.toggleFlightPad();
  useTrainer.setState({ padClosedFor: currentStep(t)?.id ?? null });
}
export function toggleFlightPad(shown: boolean) {
  if (shown) close();
  else useTrainer.getState().toggleFlightPad();
}

/**
 * Keyboard (defaults; the menu's Controls page changes them): W / S push and pull, A / D bank, Q / E rudder and
 * nose wheel (10° per press, 2° with Shift), X centres, R / F thrust (Shift: next detent), B brakes while held,
 * , / . slower / faster simulation (1×, 2×, 4× … 256×). The number pad works as in the simulator. Off while the
 * keyboard types on the CDU.
 */
export function useFlightKeys() {
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const t = useTrainer.getState();
      if (t.modelStatus !== 'ready' || useConfig.getState().menuOpen || cduKeyboardOn() || isField(e.target)) return;
      const amount = e.shiftKey ? 2 : 10;
      const thrust = (dir: 1 | -1) => (e.shiftKey ? !e.repeat && fly('detent', dir) : fly('thrust', dir, 0.1));
      const once = (fn: () => void) => () => void (!e.repeat && fn());
      const speed = (dir: 1 | -1) => {
        const n = stepSpeed(dir);
        useTrainer.setState({ feedback: { kind: 'info', text: `Simulation speed ${n}× (${keyLabel('simSlower')} slower · ${keyLabel('simFaster')} faster)`, at: Date.now() } });
      };
      const keys: [BindingId, () => void][] = [
        ['pitchUp', once(() => fly('pitch', 1, amount))],
        ['pitchDown', once(() => fly('pitch', -1, amount))],
        ['rollLeft', once(() => fly('roll', -1, amount))],
        ['rollRight', once(() => fly('roll', 1, amount))],
        ['yawLeft', once(() => fly('yaw', -1, amount))],
        ['yawRight', once(() => fly('yaw', 1, amount))],
        ['center', once(() => fly('center'))],
        ['thrustUp', () => thrust(1)],
        ['thrustDown', () => thrust(-1)],
        ['brakes', once(() => fly('brake', undefined, 1))],
        ['simSlower', once(() => speed(-1))],
        ['simFaster', once(() => speed(1))],
      ];
      const act = keys.find(([id]) => matches(e, id))?.[1];
      if (!act) return;
      e.preventDefault();
      act();
    };
    const release = () => useSim.getState().input.brake && fly('brake', undefined, 0);
    const onUp = (e: KeyboardEvent) => void (isKeyOf(e.code, ['brakes']) && !actionHeld('brakes') && release());
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', release);
    };
  }, []);
}

/** A button that repeats while it is held. */
function Repeat({ onFire, children, label, className }: { onFire: () => void; children: ReactNode; label: string; className?: string }) {
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const stop = () => clearTimeout(timer.current);
  useEffect(() => stop, []);
  const start = (e: ReactPointerEvent<HTMLButtonElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const run = (delay: number) => {
      onFire();
      timer.current = setTimeout(() => run(130), delay);
    };
    stop();
    run(400);
  };
  return (
    <button className={className} aria-label={label} title={label} onPointerDown={start} onPointerUp={stop} onPointerCancel={stop} onLostPointerCapture={stop} onContextMenu={(e) => e.preventDefault()} onClick={(e) => e.detail === 0 && onFire()}>
      {children}
    </button>
  );
}

/** Seen from above with the nose up: the pavement around the aircraft and the route in green. */
function TaxiMap() {
  const s = useSim();
  const t = taxiInfo(s);
  if (!t) return null;
  const { len, pos } = t;
  const r = (t.rel * Math.PI) / 180;
  const [c, n] = [Math.cos(r), Math.sin(r)];
  const m = [-c, n, -n, -c, c * pos.x + n * pos.z, -n * pos.x + c * pos.z];
  const stand = standPoint(len);
  const box = (x: number, z: number, w: number, h: number, cls: string, key?: number) => <rect key={key} className={cls} x={x - w / 2} y={z - h / 2} width={w} height={h} />;
  return (
    <svg className="fp-map" viewBox="-170 -230 340 300" role="img" aria-label="Taxi map">
      <g transform={`matrix(${m.join(' ')})`}>
        {box(APRON.x, (len * (APRON.from + APRON.to)) / 2, APRON.width, len * (APRON.to - APRON.from), 'apron')}
        {connectors(len).map((z, i) => box(TWY_X / 2, z, -TWY_X, TWY_WIDTH, 'twy', i))}
        {box(TWY_X, len / 2, TWY_WIDTH, len, 'twy')}
        {box(0, len / 2, RWY_WIDTH, len, 'rwy')}
        <line className="centre" x1={0} x2={0} y1={60} y2={len - 60} />
        <polyline className="route" points={t.route.map((p) => `${p.x},${p.z}`).join(' ')} />
        <circle className="stand" cx={stand.x} cy={stand.z} r={14} />
      </g>
      <path className="plane" d="M0 -26 5 -12 5 -4 24 8 24 13 5 8 3 20 9 25 9 28 0 26 -9 28 -9 25 -3 20 -5 8 -24 13 -24 8 -5 -4 -5 -12z" />
    </svg>
  );
}

/** Where the stick is: the dot moves down when you pull. */
function StickDot({ pitch, roll }: { pitch: number; roll: number }) {
  return (
    <svg className="fp-dot" viewBox="-34 -34 68 68" aria-hidden="true">
      <path d="M-30 0H30M0-30V30" />
      <circle r="30" />
      <circle className="dot" cx={(roll / STICK_MAX) * 24} cy={(pitch / STICK_MAX) * 24} r="6" />
    </svg>
  );
}

const deg = (v: number, plus: string, minus: string) => (v ? `${Math.abs(v)}° ${v > 0 ? plus : minus}` : 'centred');

/** Who sets the speed now. */
function thrustNote(s: SimState): string {
  if (!profileOf(s).autothrust || s.flight.onGround || s.fgc.athr !== 'ACTIVE') return 'your thrust sets the speed';
  return modelOf(s).athrNote?.(s) ?? 'your thrust sets the speed';
}

/** What the pad shows, rounded as shown: the pad re-renders only when one of these changes. */
function padView(s: SimState) {
  const f = s.flight;
  const lever = Math.max(...s.levers);
  return {
    aircraft: s.aircraft,
    stickPitch: s.input.pitch,
    stickRoll: s.input.roll,
    yaw: s.input.yaw,
    brake: s.input.brake,
    ground: f.onGround,
    gs: Math.round(f.gs),
    ias: Math.round(f.ias),
    alt: Math.round(f.alt),
    vs: Math.round(f.vs / 50) * 50,
    hdg: Math.round(f.hdg),
    pitch: Math.round(f.pitch),
    roll: Math.round(f.roll),
    ap: s.fgc.ap,
    manual: s.manual,
    parkBrake: s.parkBrake,
    lever,
    n1: Math.round(meanN1(s)),
    byHand: byHand(s),
    leverText: leverLabel(s, lever),
    thrustNote: thrustNote(s),
  };
}

export function FlightPad() {
  const v = useSim(useShallow(padView));
  const free = useTrainer((t) => t.mode === 'free');
  const step = useTrainer(currentStep);
  const mobile = useMobile();
  const p = PROFILES[v.aircraft];
  const { lever, ground } = v;
  // In a lesson the trainer follows the flight director until the stick is moved.
  const flown = !ground && !v.ap && !free && !v.byHand;
  const status = ground
    ? v.parkBrake
      ? 'Parking brake is set'
      : `On the ground · ${v.gs} kt`
    : v.ap
      ? 'Autopilot is flying · move the stick to take over'
      : flown
        ? 'Following the flight director · move the stick to take over'
        : 'You have control';
  // Little room on a phone: steering while taxiing, the stick for the rest.
  const taxiing = ground && v.gs < 40;
  useKeys((k) => k.bindings); // the key hints follow the Controls page
  const key = (id: BindingId) => (mobile || !keyLabel(id) ? null : <kbd>{keyLabel(id)}</kbd>);
  return (
    <section className={`flight-pad ${mobile ? 'm-card' : ''}`} aria-label="Flight controls">
      <header>
        <strong>Flight controls</strong>
        <span className="muted">{status}</span>
        {!free && v.manual && !ground && (
          <button onClick={() => fly('release')} title="The trainer follows the flight director again">
            Fly it for me
          </button>
        )}
        <button className="icon" onClick={close} aria-label="Hide the flight controls" title="Hide (the keyboard keeps working)">
          ×
        </button>
      </header>
      {!mobile && step?.fly && (
        <p className="fp-step">
          <b>{step.title}:</b> {step.instruction}
        </p>
      )}
      <div className="fp-body">
        {ground && <TaxiMap />}
        {!ground && (
          <dl className="fp-data">
            <div><dt>Speed</dt><dd>{v.ias} kt</dd></div>
            <div><dt>Altitude</dt><dd>{v.alt.toLocaleString('en-US')} ft</dd></div>
            <div><dt>Climb</dt><dd>{v.vs} fpm</dd></div>
            <div><dt>Heading</dt><dd>{String(v.hdg % 360 || 360).padStart(3, '0')}°</dd></div>
            <div><dt>Pitch</dt><dd>{v.pitch}°</dd></div>
            <div><dt>Bank</dt><dd>{Math.abs(v.roll)}°{v.roll ? (v.roll > 0 ? ' R' : ' L') : ''}</dd></div>
          </dl>
        )}

        {(!mobile || !taxiing) && <div className="fp-group">
          <div className="fp-stick">
            <button className="n" onClick={() => fly('pitch', -1)} title="Push forward 10°: nose down">▲ <small>Push</small>{key('pitchDown')}</button>
            <button className="w" onClick={() => fly('roll', -1)} title="Bank left 10°">◀{key('rollLeft')}</button>
            <button className="c" onClick={() => fly('center_stick')} title="Centre the stick: straight and level">
              <StickDot pitch={v.stickPitch} roll={v.stickRoll} />
            </button>
            <button className="e" onClick={() => fly('roll', 1)} title="Bank right 10°">▶{key('rollRight')}</button>
            <button className="s" onClick={() => fly('pitch', 1)} title="Pull back 10°: nose up">▼ <small>Pull</small>{key('pitchUp')}</button>
          </div>
          <small>{v.stickPitch || !v.stickRoll ? deg(v.stickPitch, 'back', 'forward') : ''}{v.stickPitch && v.stickRoll ? ' · ' : ''}{v.stickRoll ? deg(v.stickRoll, 'right', 'left') : ''}</small>
        </div>}

        {(!mobile || ground) && <div className="fp-group fp-yaw">
          <div className="fp-bar" aria-hidden="true"><i style={{ left: `${50 + (v.yaw / (ground ? STEER_MAX : STICK_MAX)) * 46}%` }} /></div>
          <div className="fp-row">
            <button onClick={() => fly('yaw', -1)} title={ground ? 'Steer left 10°' : 'Left rudder 10°'}>↶{key('yawLeft')}</button>
            <button onClick={() => fly('center_yaw')} title="Centre the rudder and nose wheel">●</button>
            <button onClick={() => fly('yaw', 1)} title={ground ? 'Steer right 10°' : 'Right rudder 10°'}>↷{key('yawRight')}</button>
          </div>
          <small>{ground ? 'Nose wheel' : 'Rudder'}: {deg(v.yaw, 'right', 'left')}</small>
          <button
            className={`fp-brake ${v.brake ? 'on' : ''}`}
            onPointerDown={(e) => {
              e.currentTarget.setPointerCapture(e.pointerId);
              fly('brake', undefined, 1);
            }}
            onPointerUp={() => fly('brake', undefined, 0)}
            onLostPointerCapture={() => fly('brake', undefined, 0)}
            onContextMenu={(e) => e.preventDefault()}
            title="Wheel brakes, while held"
          >
            Hold: brakes{key('brakes')}
          </button>
        </div>}

        <div className="fp-group fp-thrust">
          <div className="fp-detents">
            {p.detents
              .map((name, k) => ({ name, k }))
              .filter(({ k }) => ground || k >= p.idleDetent)
              .reverse()
              .map(({ name, k }) => (
                <button key={k} className={Math.abs(lever - k) < 0.01 ? 'on' : ''} onClick={() => fly('throttle', undefined, k)} title={`Both throttles to ${name}`}>
                  {name}
                </button>
              ))}
          </div>
          <div className="fp-fine">
            <Repeat label="A little more thrust" onFire={() => fly('thrust', 1, 0.1)}>＋{key('thrustUp')}</Repeat>
            <b>{v.n1}%<small>N1</small></b>
            <Repeat label="A little less thrust" onFire={() => fly('thrust', -1, 0.1)}>−{key('thrustDown')}</Repeat>
          </div>
          <small>{v.leverText} · {v.thrustNote}</small>
        </div>
      </div>
    </section>
  );
}
