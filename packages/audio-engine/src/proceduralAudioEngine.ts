import {
  TURN_SIGNAL_EDGE_INTERVAL_MS,
  computeAudioSynthParams,
  type AudioEngineUpdateInput,
  type AudioSynthParams,
} from './synthParams.js';

export interface AudioParamLike {
  value: number;
  setTargetAtTime(target: number, startTime: number, timeConstant: number): unknown;
  setValueAtTime(value: number, startTime: number): unknown;
  exponentialRampToValueAtTime(value: number, endTime: number): unknown;
  linearRampToValueAtTime(value: number, endTime: number): unknown;
}

export interface AudioNodeLike {
  connect(destination: AudioNodeLike | AudioParamLike): unknown;
  disconnect(): void;
}

export interface GainNodeLike extends AudioNodeLike {
  readonly gain: AudioParamLike;
}

export interface OscillatorNodeLike extends AudioNodeLike {
  type: OscillatorType;
  readonly frequency: AudioParamLike;
  start(when?: number): void;
  stop(when?: number): void;
}

export interface BiquadFilterNodeLike extends AudioNodeLike {
  type: BiquadFilterType;
  readonly frequency: AudioParamLike;
  readonly Q: AudioParamLike;
}

export interface AudioContextLike {
  readonly state: AudioContextState;
  readonly currentTime: number;
  readonly destination: AudioNodeLike;
  createGain(): GainNodeLike;
  createOscillator(): OscillatorNodeLike;
  createBiquadFilter(): BiquadFilterNodeLike;
  resume(): Promise<void>;
  suspend(): Promise<void>;
  close(): Promise<void>;
}

export interface ProceduralAudioEngineOptions {
  /** Optional injected AudioContext factory for deterministic Node/Vitest testing. */
  readonly createContext?: () => AudioContextLike | null;
  readonly initialMuted?: boolean;
  readonly initialMasterVolume?: number;
}

export interface ProceduralAudioEngineState {
  readonly unlocked: boolean;
  readonly available: boolean;
  readonly muted: boolean;
  readonly masterVolume: number;
  readonly lastParams: AudioSynthParams | null;
}

function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

function createBrowserAudioContext(): AudioContextLike | null {
  if (typeof window === 'undefined') {
    return null;
  }
  const win = window as unknown as {
    AudioContext?: new () => AudioContextLike;
    webkitAudioContext?: new () => AudioContextLike;
  };
  const Ctor = win.AudioContext ?? win.webkitAudioContext;
  if (!Ctor) {
    return null;
  }
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/**
 * Pure Procedural Web Audio Engine (DRV-006).
 *
 * Synthesizes:
 * - Smooth RPM-linked engine fundamental + 2nd harmonic through dynamic low-pass filter
 * - Manual clutch bite-point & near-stall low-frequency lugging rumble + amplitude tremor
 * - Engine stall sputter/cutout cue on stall transition
 * - Rhythmic starter motor crank cue
 * - Authentic 1.6 Hz HK turn-signal click-clack relay cadence
 * - Dual-tone vehicle horn (car vs deeper LGV van pitch)
 *
 * Zero external copyrighted audio assets; safe autoplay gesture unlock & graceful no-op fallback.
 */
export class ProceduralAudioEngine {
  private readonly createContext: () => AudioContextLike | null;
  private ctx: AudioContextLike | null = null;
  private disposed = false;
  private muted: boolean;
  private masterVolume: number;
  private unlocked = false;
  private lastParams: AudioSynthParams | null = null;

  // Persistent continuous graph nodes
  private masterGain: GainNodeLike | null = null;
  private engineOsc1: OscillatorNodeLike | null = null;
  private engineOsc2: OscillatorNodeLike | null = null;
  private engineFilter: BiquadFilterNodeLike | null = null;
  private engineGain: GainNodeLike | null = null;

  private lugOsc: OscillatorNodeLike | null = null;
  private lugTremorOsc: OscillatorNodeLike | null = null;
  private lugTremorDepth: GainNodeLike | null = null;
  private lugGain: GainNodeLike | null = null;

  private hornOscA: OscillatorNodeLike | null = null;
  private hornOscB: OscillatorNodeLike | null = null;
  private hornGain: GainNodeLike | null = null;

  // Event edge trackers
  private prevStalled = false;
  private lastSignalBucket = -1;

  constructor(options?: ProceduralAudioEngineOptions) {
    this.createContext = options?.createContext ?? createBrowserAudioContext;
    this.muted = options?.initialMuted ?? false;
    this.masterVolume = clamp01(options?.initialMasterVolume ?? 0.65);
  }

  /**
   * Lazily constructs and resumes the AudioContext inside a user gesture (pointerdown/keydown).
   * Safe to call repeatedly; never throws when Web Audio is unavailable.
   */
  async unlock(): Promise<boolean> {
    if (this.disposed) {
      return false;
    }
    if (!this.ctx) {
      this.ctx = this.createContext();
      if (!this.ctx) {
        return false;
      }
      this.buildPersistentGraph(this.ctx);
    }

    try {
      if (this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      this.unlocked = this.ctx.state === 'running';
      this.applyMasterGain();
      return this.unlocked;
    } catch {
      return false;
    }
  }

  private buildPersistentGraph(ctx: AudioContextLike): void {
    const now = ctx.currentTime;

    const masterGain = ctx.createGain();
    masterGain.gain.setValueAtTime(this.muted ? 0 : this.masterVolume, now);
    masterGain.connect(ctx.destination);
    this.masterGain = masterGain;

    // 1. Engine fundamental (sawtooth) + 2nd harmonic (triangle) -> resonant low-pass -> engineGain
    const engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.setValueAtTime(280, now);
    engineFilter.Q.setValueAtTime(1.4, now);

    const engineGain = ctx.createGain();
    engineGain.gain.setValueAtTime(0, now);
    engineFilter.connect(engineGain);
    engineGain.connect(masterGain);

    const engineOsc1 = ctx.createOscillator();
    engineOsc1.type = 'sawtooth';
    engineOsc1.frequency.setValueAtTime(30, now);
    engineOsc1.connect(engineFilter);

    const engineOsc2 = ctx.createOscillator();
    engineOsc2.type = 'triangle';
    engineOsc2.frequency.setValueAtTime(60, now);
    const harmonicTrim = ctx.createGain();
    harmonicTrim.gain.setValueAtTime(0.45, now);
    engineOsc2.connect(harmonicTrim);
    harmonicTrim.connect(engineFilter);

    engineOsc1.start(now);
    engineOsc2.start(now);

    this.engineOsc1 = engineOsc1;
    this.engineOsc2 = engineOsc2;
    this.engineFilter = engineFilter;
    this.engineGain = engineGain;

    // 2. Manual clutch bite-point / lugging sub-bass oscillator + LFO amplitude tremor
    const lugGain = ctx.createGain();
    lugGain.gain.setValueAtTime(0, now);
    lugGain.connect(masterGain);

    const lugOsc = ctx.createOscillator();
    lugOsc.type = 'triangle';
    lugOsc.frequency.setValueAtTime(32, now);
    lugOsc.connect(lugGain);

    const lugTremorOsc = ctx.createOscillator();
    lugTremorOsc.type = 'sine';
    lugTremorOsc.frequency.setValueAtTime(15, now);
    const lugTremorDepth = ctx.createGain();
    lugTremorDepth.gain.setValueAtTime(0, now);
    lugTremorOsc.connect(lugTremorDepth);
    lugTremorDepth.connect(lugGain.gain);

    lugOsc.start(now);
    lugTremorOsc.start(now);

    this.lugOsc = lugOsc;
    this.lugTremorOsc = lugTremorOsc;
    this.lugTremorDepth = lugTremorDepth;
    this.lugGain = lugGain;

    // 3. Dual-tone HK horn oscillators
    const hornGain = ctx.createGain();
    hornGain.gain.setValueAtTime(0, now);
    hornGain.connect(masterGain);

    const hornOscA = ctx.createOscillator();
    hornOscA.type = 'sawtooth';
    hornOscA.frequency.setValueAtTime(400, now);
    const hornOscB = ctx.createOscillator();
    hornOscB.type = 'sawtooth';
    hornOscB.frequency.setValueAtTime(500, now);

    const hornFilter = ctx.createBiquadFilter();
    hornFilter.type = 'bandpass';
    hornFilter.frequency.setValueAtTime(900, now);
    hornFilter.Q.setValueAtTime(0.9, now);

    hornOscA.connect(hornFilter);
    hornOscB.connect(hornFilter);
    hornFilter.connect(hornGain);

    hornOscA.start(now);
    hornOscB.start(now);

    this.hornOscA = hornOscA;
    this.hornOscB = hornOscB;
    this.hornGain = hornGain;
  }

  private applyMasterGain(): void {
    if (!this.ctx || !this.masterGain) {
      return;
    }
    const target = this.muted ? 0 : this.masterVolume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.025);
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyMasterGain();
  }

  setMasterVolume(volume: number): void {
    this.masterVolume = clamp01(volume);
    this.applyMasterGain();
  }

  getState(): ProceduralAudioEngineState {
    return {
      unlocked: this.unlocked,
      available: this.ctx !== null,
      muted: this.muted,
      masterVolume: this.masterVolume,
      lastParams: this.lastParams,
    };
  }

  /**
   * Updates continuous engine/lugging/horn synthesis and triggers discrete stall/signal cues.
   * Zero allocations on steady ticks when no one-shot cue fires.
   */
  update(input: AudioEngineUpdateInput): AudioSynthParams {
    const params = computeAudioSynthParams(input);
    this.lastParams = params;

    // Detect stall rising edge
    const justStalled = input.stalled && !this.prevStalled;
    this.prevStalled = input.stalled;

    // Detect turn-signal click-clack relay cadence edge
    let signalClickTick: 'tick' | 'tock' | null = null;
    if (input.signal !== 'off') {
      const bucket = Math.floor(input.timestampMs / TURN_SIGNAL_EDGE_INTERVAL_MS);
      if (bucket !== this.lastSignalBucket) {
        this.lastSignalBucket = bucket;
        signalClickTick = bucket % 2 === 0 ? 'tick' : 'tock';
      }
    } else {
      this.lastSignalBucket = -1;
    }

    if (!this.ctx || !this.unlocked || this.disposed) {
      return params;
    }

    const now = this.ctx.currentTime;
    const smoothTau = 0.035;

    this.engineOsc1?.frequency.setTargetAtTime(params.engineFundamentalHz, now, smoothTau);
    this.engineOsc2?.frequency.setTargetAtTime(params.engineHarmonicHz, now, smoothTau);
    this.engineFilter?.frequency.setTargetAtTime(params.engineFilterCutoffHz, now, smoothTau);
    this.engineGain?.gain.setTargetAtTime(params.engineGain, now, smoothTau);

    this.lugOsc?.frequency.setTargetAtTime(params.luggingRumbleHz, now, smoothTau);
    this.lugTremorOsc?.frequency.setTargetAtTime(params.luggingTremorHz, now, smoothTau);
    this.lugTremorDepth?.gain.setTargetAtTime(params.luggingGain * 0.42, now, smoothTau);
    this.lugGain?.gain.setTargetAtTime(params.luggingGain, now, smoothTau);

    this.hornOscA?.frequency.setTargetAtTime(params.hornFrequenciesHz[0], now, 0.01);
    this.hornOscB?.frequency.setTargetAtTime(params.hornFrequenciesHz[1], now, 0.01);
    this.hornGain?.gain.setTargetAtTime(params.hornGain, now, 0.015);

    if (justStalled) {
      this.triggerStallSputter();
    }
    if (signalClickTick) {
      this.triggerSignalRelay(signalClickTick);
    }

    return params;
  }

  /**
   * Procedural 280 ms stall sputter + engine cutout thump.
   */
  triggerStallSputter(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked || this.disposed) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(58, now);
    osc.frequency.exponentialRampToValueAtTime(22, now + 0.26);

    env.gain.setValueAtTime(0.32, now);
    env.gain.linearRampToValueAtTime(0.14, now + 0.09);
    env.gain.linearRampToValueAtTime(0.24, now + 0.16);
    env.gain.linearRampToValueAtTime(0.0001, now + 0.28);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.29);
  }

  /**
   * Procedural 420 ms rhythmic starter motor crank cue.
   */
  triggerStarterCrank(): void {
    if (!this.ctx || !this.masterGain || !this.unlocked || this.disposed) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(110, now);
    osc.frequency.linearRampToValueAtTime(145, now + 0.1);
    osc.frequency.linearRampToValueAtTime(105, now + 0.2);
    osc.frequency.linearRampToValueAtTime(155, now + 0.32);
    osc.frequency.linearRampToValueAtTime(125, now + 0.42);

    env.gain.setValueAtTime(0.001, now);
    env.gain.linearRampToValueAtTime(0.16, now + 0.04);
    env.gain.linearRampToValueAtTime(0.06, now + 0.13);
    env.gain.linearRampToValueAtTime(0.16, now + 0.22);
    env.gain.linearRampToValueAtTime(0.0001, now + 0.42);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.43);
  }

  /**
   * Crisp 18 ms relay click ("tick") or clack ("tock") for HK indicator stalk.
   */
  triggerSignalRelay(phase: 'tick' | 'tock'): void {
    if (!this.ctx || !this.masterGain || !this.unlocked || this.disposed) {
      return;
    }
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();
    osc.type = 'triangle';
    const startFreq = phase === 'tick' ? 1180 : 840;
    osc.frequency.setValueAtTime(startFreq, now);
    osc.frequency.exponentialRampToValueAtTime(startFreq * 0.45, now + 0.018);

    env.gain.setValueAtTime(0.14, now);
    env.gain.exponentialRampToValueAtTime(0.0001, now + 0.02);

    osc.connect(env);
    env.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.022);
  }

  async suspend(): Promise<void> {
    if (this.ctx && this.ctx.state === 'running') {
      try {
        await this.ctx.suspend();
      } catch {
        // Ignore suspend errors
      }
    }
  }

  async resume(): Promise<void> {
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
        this.unlocked = true;
      } catch {
        // Ignore resume errors
      }
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.unlocked = false;

    const oscs = [
      this.engineOsc1,
      this.engineOsc2,
      this.lugOsc,
      this.lugTremorOsc,
      this.hornOscA,
      this.hornOscB,
    ];
    for (const o of oscs) {
      try {
        o?.stop();
        o?.disconnect();
      } catch {
        // Ignore already-stopped oscillators
      }
    }
    this.engineFilter?.disconnect();
    this.engineGain?.disconnect();
    this.lugTremorDepth?.disconnect();
    this.lugGain?.disconnect();
    this.hornGain?.disconnect();
    this.masterGain?.disconnect();

    if (this.ctx && this.ctx.state !== 'closed') {
      void this.ctx.close().catch(() => {});
    }
    this.ctx = null;
  }
}
