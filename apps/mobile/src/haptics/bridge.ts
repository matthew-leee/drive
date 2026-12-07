import { registerPlugin } from '@capacitor/core';
import type { HapticClutchCommand } from '@hk-drive/contracts';
import type {
  HapticCapabilities,
  HapticCapabilityTier,
  HapticClutchBridgeLike,
  HkDriveHapticsPlugin,
} from './definitions.js';
import { HkDriveHapticsWeb } from './web.js';

function registerHkDriveHaptics(): HkDriveHapticsPlugin {
  try {
    return registerPlugin<HkDriveHapticsPlugin>('HkDriveHaptics', {
      web: () => new HkDriveHapticsWeb(),
    });
  } catch {
    return new HkDriveHapticsWeb();
  }
}

export const HkDriveHaptics: HkDriveHapticsPlugin = registerHkDriveHaptics();

export type CapacitorHapticClutchBridgeOptions = {
  readonly minContinuousIntervalMs?: number | undefined;
  readonly fallbackTier?: HapticCapabilityTier | undefined;
};

export class CapacitorHapticClutchBridge implements HapticClutchBridgeLike {
  private readonly plugin: HkDriveHapticsPlugin;
  private readonly minContinuousIntervalMs: number;

  private activeTier: HapticCapabilityTier = 'audio_visual_only';
  private lastDispatched: HapticClutchCommand | null = null;
  private totalRpcCount = 0;
  private errorCount = 0;
  private lastContinuousDispatchMs = Number.NEGATIVE_INFINITY;
  private disposed = false;

  constructor(
    plugin: HkDriveHapticsPlugin = HkDriveHaptics,
    options: CapacitorHapticClutchBridgeOptions = {},
  ) {
    this.plugin = plugin;
    const requested = options.minContinuousIntervalMs ?? 50;
    const fallback = options.fallbackTier ?? 'audio_visual_only';
    this.activeTier = fallback;
    // Never floods the native bridge at >20 Hz for bite_continuous (50 ms minimum).
    this.minContinuousIntervalMs = Math.max(50, requested);
  }

  get tier(): HapticCapabilityTier {
    return this.activeTier;
  }

  get activeTierLabel(): HapticCapabilityTier {
    return this.activeTier;
  }

  get lastDispatchedCommand(): HapticClutchCommand | null {
    return this.lastDispatched;
  }

  get lastCommand(): HapticClutchCommand | null {
    return this.lastDispatched;
  }

  get rpcCount(): number {
    return this.totalRpcCount;
  }

  get totalRpcCountValue(): number {
    return this.totalRpcCount;
  }

  get swallowedErrorCount(): number {
    return this.errorCount;
  }

  get errorCountValue(): number {
    return this.errorCount;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  async initialize(): Promise<HapticCapabilities> {
    try {
      const capabilities = await this.plugin.getCapabilities();
      this.activeTier = capabilities.tier;
      return capabilities;
    } catch {
      this.errorCount += 1;
      this.activeTier = 'audio_visual_only';
      return {
        tier: 'audio_visual_only',
        supported: false,
        hasAmplitudeControl: false,
        platform: 'web',
      };
    }
  }

  dispatch(command: HapticClutchCommand): void {
    if (this.disposed) {
      return;
    }
    // Client-side safety guard: throttle bite_continuous to <= ~20 Hz.
    // Treat sim-clock rewind (e.g. Micro-Drill Retry / vehicle or spawn reset) as a fresh clock domain.
    if (command.mode === 'bite_continuous') {
      if (command.timestampMs < this.lastContinuousDispatchMs) {
        this.lastContinuousDispatchMs = Number.NEGATIVE_INFINITY;
      }
      if (command.timestampMs - this.lastContinuousDispatchMs < this.minContinuousIntervalMs) {
        return;
      }
      this.lastContinuousDispatchMs = command.timestampMs;
    }
    // stall_shudder, kerb_impact, and off bypass the continuous throttle immediately.
    this.lastDispatched = command;
    this.totalRpcCount += 1;
    try {
      const maybePromise = this.plugin.applyCommand(command);
      void maybePromise.catch(() => {
        this.errorCount += 1;
      });
    } catch {
      this.errorCount += 1;
    }
  }

  stop(): void {
    if (this.disposed) {
      return;
    }
    this.lastContinuousDispatchMs = Number.NEGATIVE_INFINITY;
    try {
      const maybePromise = this.plugin.stop();
      void maybePromise.catch(() => {
        this.errorCount += 1;
      });
    } catch {
      this.errorCount += 1;
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    try {
      const maybePromise = this.plugin.stop();
      void maybePromise.catch(() => {
        this.errorCount += 1;
      });
    } catch {
      this.errorCount += 1;
    }
  }
}
