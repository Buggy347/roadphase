/** Channelizing devices a line can be made of. Cones are the default and cost nothing extra. */
export type DeviceKind = 'cone' | 'drum' | 'barrier';

export const DEVICE_KINDS: DeviceKind[] = ['cone', 'drum', 'barrier'];

export interface DeviceInfo {
  label: string;
  /** Extra room (m) drivers keep on each side of the line; cones use the sim's own setting. */
  pad: number | null;
  /** How much of the danger to workers still gets through: 1 = none stopped, 0 = all stopped. */
  shield: number;
}

export const DEVICES: Record<DeviceKind, DeviceInfo> = {
  cone: { label: 'Cones', pad: null, shield: 1 },
  drum: { label: 'Drums', pad: 0.4, shield: 0.85 },
  barrier: { label: 'Concrete barrier', pad: 0.6, shield: 0.1 },
};

export const deviceOf = (line: { device?: DeviceKind }): DeviceKind => line.device ?? 'cone';

/** Workers closer than this (m) to a lane are exposed to its traffic. */
export const EXPOSURE_REACH = 3.0;

/** Signs and boards that stand at one spot and face one direction of traffic. */
export type SignKind = 'warning' | 'arrow' | 'speed';

export const SIGN_KINDS: SignKind[] = ['warning', 'arrow', 'speed'];

export interface SignInfo {
  label: string;
  help: string;
  /** Drivers who have passed it notice a lane closure this many times earlier (1 = no change). */
  perceive: number;
}

export const SIGNS: Record<SignKind, SignInfo> = {
  warning: { label: 'Road work ahead sign', help: 'Drivers past it start moving over earlier.', perceive: 1.4 },
  arrow: { label: 'Arrow board', help: 'Shows which way to merge. Drivers past it move over much earlier.', perceive: 1.7 },
  speed: { label: 'Reduced speed sign', help: 'Starts the phase\'s reduced speed limit here, upstream of the work.', perceive: 1 },
};

/** Where a sign stands sideways when the plan does not say (older plans): beyond the shoulder. */
export const SIGN_OFFSET = 19.5;

/** A sign's offset from the centerline. */
export const signD = (sign: { d?: number; dir: 1 | -1 }): number => sign.d ?? sign.dir * SIGN_OFFSET;

/** Farthest upstream (m) of a lane closure that a sign still helps. */
export const SIGN_REACH = 1500;
