/**
 * Intelligent Driver Model acceleration.
 *
 * gap: bumper-to-bumper distance to whatever is ahead (Infinity for open road).
 * dv:  own speed minus the speed of what is ahead (positive when closing in).
 *
 * Above the desired speed v0 it uses the "improved IDM" free-road term, so a
 * driver entering a slower stretch eases off instead of slamming the brakes.
 */
export function idmAccel(
  v: number,
  v0: number,
  T: number,
  s0: number,
  a: number,
  b: number,
  gap: number,
  dv: number,
): number {
  const free = freeAccel(v, v0, a, b);
  if (gap === Infinity) return free;
  const sStar = s0 + Math.max(0, v * T + (v * dv) / (2 * Math.sqrt(a * b)));
  const g = Math.max(gap, 0.01);
  return free - a * (sStar / g) * (sStar / g);
}

function freeAccel(v: number, v0: number, a: number, b: number): number {
  if (v0 <= 0.01) return -b;
  if (v <= v0) {
    const r = v / v0;
    return a * (1 - r * r * r * r);
  }
  return -b * (1 - Math.pow(v0 / v, (a * 4) / b));
}
