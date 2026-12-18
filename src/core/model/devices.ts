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
