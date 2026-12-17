/** The simulation runs in SI units (meters, seconds). These convert for display. */
export const MS_PER_MPH = 0.44704;
export const M_PER_FT = 0.3048;

export const mphToMs = (mph: number): number => mph * MS_PER_MPH;
export const msToMph = (ms: number): number => ms / MS_PER_MPH;
export const mToFt = (m: number): number => m / M_PER_FT;
export const ftToM = (ft: number): number => ft * M_PER_FT;

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const smoothstep = (t: number): number => {
  const u = clamp(t, 0, 1);
  return u * u * (3 - 2 * u);
};
