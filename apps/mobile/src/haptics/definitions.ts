import type { HapticClutchCommand } from '@hk-drive/contracts';

export type HapticCapabilityTier =
  | 'ios_core_haptics'
  | 'android_amplitude'
  | 'android_pulse_fallback'
  | 'web_vibration'
  | 'audio_visual_only';

export interface HapticCapabilities {
  readonly tier: HapticCapabilityTier;
  readonly supported: boolean;
  readonly hasAmplitudeControl: boolean;
  readonly platform: 'ios' | 'android' | 'web';
}

export interface HkDriveHapticsPlugin {
  getCapabilities(): Promise<HapticCapabilities>;
  applyCommand(command: HapticClutchCommand): Promise<void>;
  stop(): Promise<void>;
}

export interface HapticClutchBridgeLike {
  readonly tier: HapticCapabilityTier;
  initialize(): Promise<HapticCapabilities>;
  dispatch(command: HapticClutchCommand): void;
  stop(): void;
  dispose(): void;
}
