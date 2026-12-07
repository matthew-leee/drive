import type { HapticCapabilityTier } from '../haptics/definitions.js';

export type ThermalSoakGpuTier = 'high' | 'medium' | 'low' | string;
export type ThermalSoakMirrorCadence = 'every_frame' | 'every_nth' | string;

export interface ThermalSoakSample {
  readonly timestampMs: number;
  readonly fps: number;
  readonly avgFrameMs: number;
  readonly rollingP95FrameMs: number;
  readonly gpuTier: ThermalSoakGpuTier;
  readonly mirrorCadence: ThermalSoakMirrorCadence;
  readonly thermalThrottled: boolean;
  readonly recommendedMaxDpr: number;
  readonly hapticTier: HapticCapabilityTier;
}

export interface ThermalSoakSummary {
  readonly elapsedSec: number;
  readonly targetDurationSec: number;
  readonly sampleCount: number;
  readonly minFps: number;
  readonly avgFps: number;
  readonly maxP95FrameMs: number;
  readonly avgP95FrameMs: number;
  readonly throttleEventCount: number;
  readonly totalThrottledSec: number;
  readonly passKillCriteria: boolean;
}

export interface ThermalSoakThresholds {
  readonly minAvgFps: number;
  readonly maxP95FrameMs: number;
}

export interface ThermalSoakBucket {
  readonly startSec: number;
  readonly sampleCount: number;
  readonly avgFps: number;
  readonly minFps: number;
  readonly avgFrameMs: number;
  readonly avgP95FrameMs: number;
  readonly maxP95FrameMs: number;
  readonly throttledSamples: number;
  readonly thermalThrottled: boolean;
  readonly gpuTier: ThermalSoakGpuTier | null;
  readonly mirrorCadence: ThermalSoakMirrorCadence | null;
  readonly recommendedMaxDpr: number | null;
  readonly hapticTier: HapticCapabilityTier | null;
}

export interface ThermalSoakDeviceMetadata {
  readonly platform?: string | undefined;
  readonly model?: string | undefined;
  readonly osVersion?: string | undefined;
  readonly deviceLabel?: string | undefined;
  readonly [key: string]: unknown;
}

export interface ThermalSoakLoggerOptions {
  readonly targetDurationSec?: number | undefined;
  readonly thresholds?: Partial<ThermalSoakThresholds> | undefined;
  readonly device?: ThermalSoakDeviceMetadata | undefined;
  readonly bucketSec?: number | undefined;
}

const DEFAULT_TARGET_DURATION_SEC = 600;
const DEFAULT_MIN_AVG_FPS = 50;
const DEFAULT_MAX_P95_FRAME_MS = 22;
const DEFAULT_BUCKET_SEC = 5;

export class ThermalSoakLogger {
  private readonly targetDuration: number;
  private readonly minAvgFps: number;
  private readonly maxP95FrameMs: number;
  private readonly device: ThermalSoakDeviceMetadata;
  private readonly bucketSecValue: number;

  private samples: ThermalSoakSample[] = [];
  private startTimestampMs: number | null = null;
  private stopTimestampMs: number | null = null;

  constructor(options: ThermalSoakLoggerOptions = {}) {
    this.targetDuration = options.targetDurationSec ?? DEFAULT_TARGET_DURATION_SEC;
    this.minAvgFps = options.thresholds?.minAvgFps ?? DEFAULT_MIN_AVG_FPS;
    this.maxP95FrameMs = options.thresholds?.maxP95FrameMs ?? DEFAULT_MAX_P95_FRAME_MS;
    this.device = options.device ?? {};
    this.bucketSecValue = options.bucketSec ?? DEFAULT_BUCKET_SEC;
  }

  start(atTimestampMs?: number): void {
    this.startTimestampMs = atTimestampMs ?? Date.now();
    this.stopTimestampMs = null;
  }

  stop(atTimestampMs?: number): void {
    const fallback =
      this.samples.length > 0
        ? (this.samples[this.samples.length - 1]?.timestampMs ?? Date.now())
        : Date.now();
    this.stopTimestampMs = atTimestampMs ?? fallback;
    if (this.startTimestampMs === null && this.samples.length > 0) {
      const first = this.samples[0];
      this.startTimestampMs = first !== undefined ? first.timestampMs : this.stopTimestampMs;
    }
  }

  reset(): void {
    this.samples = [];
    this.startTimestampMs = null;
    this.stopTimestampMs = null;
  }

  get isRunning(): boolean {
    return this.startTimestampMs !== null && this.stopTimestampMs === null;
  }

  get targetDurationSec(): number {
    return this.targetDuration;
  }

  get sampleCount(): number {
    return this.samples.length;
  }

  recordSample(sample: ThermalSoakSample): void {
    if (this.stopTimestampMs !== null) {
      return;
    }
    if (this.startTimestampMs === null) {
      this.startTimestampMs = sample.timestampMs;
    }
    this.samples.push(sample);
    if ((sample.timestampMs - this.startTimestampMs) / 1000 >= this.targetDuration) {
      this.stopTimestampMs = sample.timestampMs;
    }
  }

  getElapsedSec(): number {
    if (this.startTimestampMs === null) {
      return 0;
    }
    if (this.stopTimestampMs !== null) {
      return Math.max(0, (this.stopTimestampMs - this.startTimestampMs) / 1000);
    }
    if (this.samples.length > 0) {
      const last = this.samples[this.samples.length - 1];
      if (last !== undefined) {
        return Math.max(0, (last.timestampMs - this.startTimestampMs) / 1000);
      }
    }
    return 0;
  }

  getSummary(): ThermalSoakSummary {
    const count = this.samples.length;
    const elapsedSec = this.getElapsedSec();
    if (count === 0) {
      return {
        elapsedSec,
        targetDurationSec: this.targetDuration,
        sampleCount: 0,
        minFps: 0,
        avgFps: 0,
        maxP95FrameMs: 0,
        avgP95FrameMs: 0,
        throttleEventCount: 0,
        totalThrottledSec: 0,
        passKillCriteria: false,
      };
    }

    let minFps = Number.POSITIVE_INFINITY;
    let sumFps = 0;
    let maxP95 = Number.NEGATIVE_INFINITY;
    let sumP95 = 0;
    for (const sample of this.samples) {
      if (sample.fps < minFps) {
        minFps = sample.fps;
      }
      sumFps += sample.fps;
      if (sample.rollingP95FrameMs > maxP95) {
        maxP95 = sample.rollingP95FrameMs;
      }
      sumP95 += sample.rollingP95FrameMs;
    }

    let throttleEventCount = 0;
    let totalThrottledSec = 0;
    let wasThrottled = false;
    for (let i = 0; i < this.samples.length; i++) {
      const current = this.samples[i];
      if (current === undefined) {
        continue;
      }
      const throttled = current.thermalThrottled;
      if (throttled && !wasThrottled) {
        throttleEventCount += 1;
      }
      // Throttled duration accrues over intervals starting at a throttled sample.
      if (wasThrottled) {
        const previous = this.samples[i - 1];
        if (previous !== undefined) {
          const deltaMs = current.timestampMs - previous.timestampMs;
          if (deltaMs > 0) {
            totalThrottledSec += deltaMs / 1000;
          }
        }
      }
      wasThrottled = throttled;
    }

    const avgFps = sumFps / count;
    const avgP95FrameMs = sumP95 / count;
    const passKillCriteria =
      avgFps >= this.minAvgFps &&
      maxP95 <= this.maxP95FrameMs &&
      elapsedSec >= this.targetDuration;

    return {
      elapsedSec,
      targetDurationSec: this.targetDuration,
      sampleCount: count,
      minFps,
      avgFps,
      maxP95FrameMs: maxP95,
      avgP95FrameMs,
      throttleEventCount,
      totalThrottledSec,
      passKillCriteria,
    };
  }

  get summary(): ThermalSoakSummary {
    return this.getSummary();
  }

  getBucketedSamples(bucketSec: number = this.bucketSecValue): ThermalSoakBucket[] {
    if (bucketSec <= 0) {
      throw new Error('bucketSec must be > 0');
    }
    if (this.samples.length === 0) {
      return [];
    }
    const startTimestampMs = this.startTimestampMs ?? (this.samples[0]?.timestampMs ?? 0);
    const bucketMs = bucketSec * 1000;
    const buckets = new Map<number, ThermalSoakSample[]>();
    for (const sample of this.samples) {
      const offset = sample.timestampMs - startTimestampMs;
      const index = Math.max(0, Math.floor(offset / bucketMs));
      const list = buckets.get(index);
      if (list === undefined) {
        buckets.set(index, [sample]);
      } else {
        list.push(sample);
      }
    }
    const result: ThermalSoakBucket[] = [];
    const sortedIndices = Array.from(buckets.keys()).sort((a, b) => a - b);
    for (const index of sortedIndices) {
      const list = buckets.get(index) ?? [];
      let minFps = Number.POSITIVE_INFINITY;
      let sumFps = 0;
      let sumFrame = 0;
      let sumP95 = 0;
      let maxP95 = Number.NEGATIVE_INFINITY;
      let throttledSamples = 0;
      for (const sample of list) {
        if (sample.fps < minFps) {
          minFps = sample.fps;
        }
        sumFps += sample.fps;
        sumFrame += sample.avgFrameMs;
        sumP95 += sample.rollingP95FrameMs;
        if (sample.rollingP95FrameMs > maxP95) {
          maxP95 = sample.rollingP95FrameMs;
        }
        if (sample.thermalThrottled) {
          throttledSamples += 1;
        }
      }
      const last = list[list.length - 1];
      result.push({
        startSec: index * bucketSec,
        sampleCount: list.length,
        avgFps: list.length > 0 ? sumFps / list.length : 0,
        minFps: list.length > 0 ? minFps : 0,
        avgFrameMs: list.length > 0 ? sumFrame / list.length : 0,
        avgP95FrameMs: list.length > 0 ? sumP95 / list.length : 0,
        maxP95FrameMs: list.length > 0 ? maxP95 : 0,
        throttledSamples,
        thermalThrottled: throttledSamples > 0,
        gpuTier: last !== undefined ? last.gpuTier : null,
        mirrorCadence: last !== undefined ? last.mirrorCadence : null,
        recommendedMaxDpr: last !== undefined ? last.recommendedMaxDpr : null,
        hapticTier: last !== undefined ? last.hapticTier : null,
      });
    }
    return result;
  }

  exportJson(): string {
    const summary = this.getSummary();
    const buckets = this.getBucketedSamples(this.bucketSecValue);
    return JSON.stringify(
      {
        device: this.device,
        summary,
        buckets,
        thresholds: {
          minAvgFps: this.minAvgFps,
          maxP95FrameMs: this.maxP95FrameMs,
        },
        targetDurationSec: this.targetDuration,
        bucketSec: this.bucketSecValue,
      },
      null,
      2,
    );
  }
}
