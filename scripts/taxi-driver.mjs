// One control update along the painted route. Used by free flight and the opt-in lesson sweep.
export function steerTaxi(s, inbound, taxi, derived, idle, fly) {
  const i = taxi.taxiInfo(s);
  const ahead = taxi.pointAhead(i.route, i.pos, 14 + s.flight.gs * 0.9);
  const want = (Math.atan2(-(ahead.x - i.pos.x), ahead.z - i.pos.z) * 180) / Math.PI;
  const err = ((want - i.rel + 540) % 360) - 180;
  const yaw = Math.max(-60, Math.min(60, Math.round((err * 1.6) / 10) * 10));
  if (yaw !== s.input.yaw) fly('yaw', Math.sign(yaw - s.input.yaw), Math.abs(yaw - s.input.yaw));
  const d = derived(s).taxi;
  const goalKt = d.toGo < 40 ? (inbound && d.toGo < 12 ? 0 : 4) : Math.abs(err) > 12 ? 8 : 18;
  fly('throttle', null, s.flight.gs < goalKt - 2 ? idle + 0.2 : idle);
  fly('brake', null, s.flight.gs > goalKt + 2 || goalKt === 0 ? 0.6 : 0);
  return d;
}
