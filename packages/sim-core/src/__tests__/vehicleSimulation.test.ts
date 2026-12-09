import {
  PHASE1_VEHICLE_SPECS,
  TELEMETRY_BUFFER_FLOAT_COUNT,
  decodeTelemetryFromBuffer,
  type ControlFrame,
  type HapticClutchCommand,
  type VehicleArchetypeId,
} from '@hk-drive/contracts';
import { PART_B_SPAWN_PRESETS } from '@hk-drive/world-hk/spec';
import { describe, expect, it } from 'vitest';
import {
  FIXED_PHYSICS_HZ,
  HapticClutchEmitter,
  STALL_SHUDDER_DURATION_MS,
  VehicleSimulation,
} from '../index.js';

function makeControl(overrides: Partial<ControlFrame> = {}): ControlFrame {
  return {
    timestampMs: 0,
    seq: 1,
    steer: 0,
    throttle: 0,
    brake: 0,
    clutch: 1,
    handbrake: false,
    gear: 'D',
    signal: 'off',
    horn: false,
    glance: 'center',
    source: 'keyboard',
    ...overrides,
  };
}

/**
 * Fits circle radius to a sequence of 2D XZ points along a steady full-lock turn
 * using diameter / chord measurement across ~180 deg of yaw travel.
 */
async function measureFullLockTurnRadius(vehicleId: VehicleArchetypeId): Promise<number> {
  const sim = await VehicleSimulation.create(vehicleId, {
    spawn: { position: { x: 0, y: 0, z: 0 }, yawRad: 0 },
  });
  try {
    const isManual = PHASE1_VEHICLE_SPECS[vehicleId].transmission === 'manual';
    // Gently accelerate straight up to ~3 m/s first, then hold full right lock
    sim.applyControl(
      makeControl({
        gear: isManual ? '1' : 'D',
        throttle: 0.35,
        clutch: isManual ? 0.55 : 1,
        steer: 0,
      }),
    );
    for (let i = 0; i < 60; i += 1) {
      sim.step();
    }

    // Now lock steering full right (+1.0) at steady low speed until yaw advances by PI rad (180 deg)
    sim.applyControl(
      makeControl({
        gear: isManual ? '1' : 'D',
        throttle: isManual ? 0.25 : 0.12,
        clutch: isManual ? 0.85 : 1,
        steer: 1.0,
      }),
    );

    // Wait 12 ticks for steer actuator smoothing to reach exact 1.0
    let startPos = { x: 0, z: 0 };
    let startYaw = 0;
    for (let i = 0; i < 20; i += 1) {
      const f = sim.step();
      startPos = { x: f.pose.position.x, z: f.pose.position.z };
      startYaw = f.pose.yawRad;
    }

    let cumYaw = 0;
    let prevYaw = startYaw;
    let endPos = startPos;
    for (let i = 0; i < 600; i += 1) {
      const f = sim.step();
      let dYaw = f.pose.yawRad - prevYaw;
      if (dYaw > Math.PI) dYaw -= Math.PI * 2;
      if (dYaw < -Math.PI) dYaw += Math.PI * 2;
      cumYaw += Math.abs(dYaw);
      prevYaw = f.pose.yawRad;
      endPos = { x: f.pose.position.x, z: f.pose.position.z };
      if (cumYaw >= Math.PI) {
        break;
      }
    }

    expect(cumYaw).toBeGreaterThanOrEqual(Math.PI * 0.99);
    // For chord subtending angle theta: chord = 2 * R * sin(theta / 2)
    const chord = Math.hypot(endPos.x - startPos.x, endPos.z - startPos.z);
    return chord / (2 * Math.sin(cumYaw * 0.5));
  } finally {
    sim.dispose();
  }
}

describe('DRV-004: Fixed 60 Hz Rapier3D VehicleSimulation', () => {
  it('boots Rapier3D WASM, settles on ground plane (y=0), and encodes compact telemetry buffer', async () => {
    const sim = await VehicleSimulation.create('hatchback_1a');
    try {
      const buffer = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT);
      for (let i = 0; i < FIXED_PHYSICS_HZ; i += 1) {
        sim.stepToBuffer(buffer);
      }
      const snap = decodeTelemetryFromBuffer(buffer);
      expect(snap.tick).toBe(60);
      expect(snap.pose.position.y).toBeCloseTo(0, 3);
      expect(snap.stalled).toBe(false);
    } finally {
      sim.dispose();
    }
  });

  it('matches exact numeric turning circle radii for Hatchback (4.9m), Sedan (5.3m), Van (5.2m), SUV (5.5m)', async () => {
    const targets: readonly VehicleArchetypeId[] = [
      'hatchback_1a',
      'sedan_1a',
      'van_2',
      'suv_1a',
    ];
    for (const id of targets) {
      const measuredR = await measureFullLockTurnRadius(id);
      const expectedR = PHASE1_VEHICLE_SPECS[id].turningRadiusM;
      expect(Math.abs(measuredR - expectedR)).toBeLessThan(0.15);
    }
  });

  it('models 1A Automatic smooth creep torque on brake release, P-gear hold, and zero stalling', async () => {
    const sim = await VehicleSimulation.create('hatchback_1a', {
      spawn: PART_B_SPAWN_PRESETS.free_yard.spawn,
    });
    try {
      // D gear with zero throttle and zero brake -> smooth creep forward (-Z)
      const startZ = PART_B_SPAWN_PRESETS.free_yard.spawn.position.z;
      sim.applyControl(makeControl({ gear: 'D', throttle: 0, brake: 0, handbrake: false }));
      let lastFrame = sim.step();
      for (let i = 0; i < 90; i += 1) {
        lastFrame = sim.step();
      }
      expect(lastFrame.pose.position.z).toBeLessThan(startZ - 0.8);
      expect(lastFrame.speedKph).toBeGreaterThan(2.5);
      expect(lastFrame.speedKph).toBeLessThan(9.0);
      expect(lastFrame.stalled).toBe(false);

      // P gear on 15% slope holds vehicle completely stationary with 0 rollback
      sim.reset(PART_B_SPAWN_PRESETS.slope_start.spawn);
      sim.applyControl(makeControl({ gear: 'P', throttle: 0, brake: 0, handbrake: false }));
      for (let i = 0; i < 60; i += 1) {
        lastFrame = sim.step();
      }
      expect(lastFrame.speedMps).toBeLessThan(0.01);
      expect(lastFrame.rollbackMeters).toBe(0);
      expect(lastFrame.stalled).toBe(false);
    } finally {
      sim.dispose();
    }
  });

  it('models 1/2 Manual clutch free-play, friction bite zone, RPM dip, stall, starter restart & 15-20Hz haptics', async () => {
    const sim = await VehicleSimulation.create('sedan_1', {
      spawn: PART_B_SPAWN_PRESETS.free_yard.spawn,
    });
    try {
      // 1. Free Play (e = 0.15 < 0.25): engine decoupled, zero bite intensity, zero motion
      sim.applyControl(makeControl({ gear: '1', clutch: 0.15, throttle: 0.4, brake: 0 }));
      let frame = sim.step();
      for (let i = 0; i < 30; i += 1) {
        frame = sim.step();
      }
      expect(frame.clutchBiteIntensity).toBe(0);
      expect(frame.speedMps).toBeLessThan(0.02);
      expect(frame.engineRpm).toBeGreaterThan(1500);

      // 2. Friction Bite Zone (e = 0.45 in [0.25, 0.65]): transfers smooth torque + bite intensity > 0
      // Also verify HapticClutchEmitter throttles continuous updates strictly to 15-20 Hz over 1s (60 ticks)
      sim.reset(PART_B_SPAWN_PRESETS.free_yard.spawn);
      sim.applyControl(makeControl({ gear: '1', clutch: 0.45, throttle: 0.0, brake: 0, handbrake: true }));
      const continuousHaptics: HapticClutchCommand[] = [];
      let minRpmInBite = Infinity;
      for (let i = 0; i < FIXED_PHYSICS_HZ; i += 1) {
        const out = sim.stepDetailed();
        if (out.telemetry.engineRpm < minRpmInBite) {
          minRpmInBite = out.telemetry.engineRpm;
        }
        if (out.hapticCommand && out.hapticCommand.mode === 'bite_continuous') {
          continuousHaptics.push(out.hapticCommand);
        }
      }
      // RPM dipped realistically under load in bite zone without stalling
      expect(minRpmInBite).toBeLessThan(PHASE1_VEHICLE_SPECS.sedan_1.idleRpm - 50);
      expect(minRpmInBite).toBeGreaterThan(PHASE1_VEHICLE_SPECS.sedan_1.stallRpm);
      // Haptic rate strictly in [15, 20] Hz (15..20 commands in 60 ticks = 1.0s)
      expect(continuousHaptics.length).toBeGreaterThanOrEqual(15);
      expect(continuousHaptics.length).toBeLessThanOrEqual(20);

      // 3. Dump clutch (e = 1.0 > 0.65) from rest with zero throttle -> STALL + 250ms stall_shudder
      sim.reset(PART_B_SPAWN_PRESETS.free_yard.spawn);
      sim.applyControl(makeControl({ gear: '1', clutch: 1.0, throttle: 0.0, brake: 0 }));
      let stallHaptic: HapticClutchCommand | null = null;
      let stalledFrame = sim.step();
      for (let i = 0; i < 40; i += 1) {
        const out = sim.stepDetailed();
        stalledFrame = out.telemetry;
        if (out.hapticCommand?.mode === 'stall_shudder') {
          stallHaptic = out.hapticCommand;
        }
        if (stalledFrame.stalled) {
          break;
        }
      }
      expect(stalledFrame.stalled).toBe(true);
      expect(stalledFrame.engineRpm).toBe(0);
      expect(stallHaptic).not.toBeNull();
      expect(stallHaptic?.durationMs).toBe(250);

      // 4. Starter restart with clutch depressed (< 0.25) clears stall & restores idleRpm
      sim.applyControl(
        makeControl({ gear: '1', clutch: 0.1, throttle: 0, brake: 1, ignitionStarter: true }),
      );
      const restarted = sim.step();
      expect(restarted.stalled).toBe(false);
      expect(restarted.engineRpm).toBeGreaterThanOrEqual(PHASE1_VEHICLE_SPECS.sedan_1.idleRpm * 0.9);
    } finally {
      sim.dispose();
    }
  });

  it('simulates 15% slope rollback (>0.50m when unbraked/decoupled) and clean manual hill-start via bite point', async () => {
    const sim = await VehicleSimulation.create('van_2', {
      spawn: PART_B_SPAWN_PRESETS.slope_start.spawn,
    });
    try {
      // A. Handbrake holds van_2 motionless on exact 15% slope (0 rollback)
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, brake: 0, handbrake: true }));
      let frame = sim.step();
      for (let i = 0; i < 30; i += 1) {
        frame = sim.step();
      }
      expect(frame.slopeGradeRatio).toBeCloseTo(0.15, 3);
      expect(frame.rollbackMeters).toBe(0);

      // B. Release handbrake & brake with clutch depressed (e = 0) -> rolls back >= 0.50 m
      sim.applyControl(makeControl({ gear: '1', clutch: 0, throttle: 0, brake: 0, handbrake: false }));
      for (let i = 0; i < 70; i += 1) {
        frame = sim.step();
      }
      expect(frame.rollbackMeters).toBeGreaterThanOrEqual(0.5);
      expect(frame.pose.position.z).toBeGreaterThan(PART_B_SPAWN_PRESETS.slope_start.spawn.position.z + 0.5);

      // C. Proper HK manual hill-start (吊極力子): hold bite zone e=0.52 + light gas 0.30 -> climbs 15% ramp!
      sim.reset(PART_B_SPAWN_PRESETS.slope_start.spawn);
      sim.applyControl(
        makeControl({ gear: '1', clutch: 0.52, throttle: 0.3, brake: 0, handbrake: false }),
      );
      let maxRollback = 0;
      for (let i = 0; i < 90; i += 1) {
        frame = sim.step();
        maxRollback = Math.max(maxRollback, frame.rollbackMeters);
      }
      expect(frame.stalled).toBe(false);
      expect(maxRollback).toBeLessThan(0.15);
      // Moved uphill along -Z and gained elevation along 15% grade
      expect(frame.pose.position.z).toBeLessThan(PART_B_SPAWN_PRESETS.slope_start.spawn.position.z - 1.0);
      expect(frame.pose.position.y).toBeGreaterThan(PART_B_SPAWN_PRESETS.slope_start.spawn.position.y + 0.15);
    } finally {
      sim.dispose();
    }
  });

  it('holds off emitting off during the 250 ms stall_shudder window so native haptics are not cancelled early', () => {
    const emitter = new HapticClutchEmitter(18);
    const stallCmd = emitter.evaluate({
      timestampMs: 1000,
      justStalled: true,
      biteIntensity: 0,
      engineRpm: 0,
      idleRpm: 800,
    });
    expect(stallCmd?.mode).toBe('stall_shudder');
    expect(stallCmd?.durationMs).toBe(STALL_SHUDDER_DURATION_MS);

    // Every 16.7 ms tick inside [1000, 1250) must return null (no premature 'off')
    for (let t = 1016; t < 1000 + STALL_SHUDDER_DURATION_MS; t += 16) {
      expect(
        emitter.evaluate({
          timestampMs: t,
          justStalled: false,
          biteIntensity: 0,
          engineRpm: 0,
          idleRpm: 800,
        }),
      ).toBeNull();
    }

    // Once >= 250 ms has elapsed, 'off' is cleanly emitted once
    const offCmd = emitter.evaluate({
      timestampMs: 1000 + STALL_SHUDDER_DURATION_MS,
      justStalled: false,
      biteIntensity: 0,
      engineRpm: 0,
      idleRpm: 800,
    });
    expect(offCmd?.mode).toBe('off');
  });

  it('DRV-012 P1-2: reset() arms one-shot off only when active (no cold-start noise) and handles sim-clock rewind', () => {
    const emitter = new HapticClutchEmitter(18);
    // Cold-start reset while already 'off' must NOT emit spurious 'off' (avoids Chrome vibrate warning)
    emitter.reset();
    expect(
      emitter.evaluate({
        timestampMs: 16,
        justStalled: false,
        biteIntensity: 0,
        engineRpm: 800,
        idleRpm: 800,
      }),
    ).toBeNull();

    // Active continuous bite at high sim timestamp (t = 120,000 ms)
    const biteBefore = emitter.evaluate({
      timestampMs: 120_000,
      justStalled: false,
      biteIntensity: 0.7,
      engineRpm: 1100,
      idleRpm: 800,
    });
    expect(biteBefore?.mode).toBe('bite_continuous');

    // Micro-Drill Retry resets simulation & clock back near 0
    emitter.reset();

    // First zero-bite tick after reset MUST emit one-shot 'off' so looping native players stop
    const offAfterReset = emitter.evaluate({
      timestampMs: 16,
      justStalled: false,
      biteIntensity: 0,
      engineRpm: 800,
      idleRpm: 800,
    });
    expect(offAfterReset?.mode).toBe('off');

    // Second zero-bite tick returns null (no redundant off flood)
    expect(
      emitter.evaluate({
        timestampMs: 32,
        justStalled: false,
        biteIntensity: 0,
        engineRpm: 800,
        idleRpm: 800,
      }),
    ).toBeNull();

    // Subsequent bite_continuous at rewound clock resumes immediately
    const biteAfter = emitter.evaluate({
      timestampMs: 100,
      justStalled: false,
      biteIntensity: 0.6,
      engineRpm: 1000,
      idleRpm: 800,
    });
    expect(biteAfter?.mode).toBe('bite_continuous');
  });

  it('DRV-042: spawns strictly stationary (0.0 km/h after 3s idle) across all Part B presets and enforces HK parking-grade reverse speed curve', async () => {
    // 1. Stationary handbrake-on spawn across every Part B preset for 3 seconds (180 ticks)
    for (const [presetId, preset] of Object.entries(PART_B_SPAWN_PRESETS)) {
      const sim = await VehicleSimulation.create('hatchback_1a', { spawn: preset.spawn });
      try {
        expect(preset.recommendedHandbrake, `${presetId} recommendedHandbrake`).toBe(true);
        // First 15 ticks with NO ControlFrame yet (worker cold-start window) must stay strictly stationary
        for (let i = 0; i < 15; i += 1) {
          const f = sim.step();
          expect(f.handbrakeEngaged, `${presetId} cold-start handbrake`).toBe(true);
          expect(f.speedKph, `${presetId} cold-start speed`).toBe(0);
        }
        // Next 180 ticks (3.0 s) with handbrake ON in D gear must remain strictly 0.0 km/h
        sim.applyControl(makeControl({ gear: 'D', throttle: 0, brake: 0, handbrake: true }));
        let last = sim.step();
        for (let i = 0; i < 180; i += 1) {
          last = sim.step();
        }
        expect(last.speedKph, `${presetId} idle speed after 3s`).toBe(0);
        expect(last.rollbackMeters, `${presetId} rollback`).toBe(0);
      } finally {
        sim.dispose();
      }
    }

    // 2. HK parking-grade reverse speed curve (1A Automatic):
    //    - First ~1.2s full throttle stays in fine 2–5 km/h feathering band
    //    - After 2.0s full reverse throttle with handbrake released: strictly in [3.5, 5.5] km/h
    //    - Sustained 8.0s full reverse throttle stays capped at soft 12 km/h ceiling
    const sim = await VehicleSimulation.create('hatchback_1a', {
      spawn: PART_B_SPAWN_PRESETS.free_yard.spawn,
    });
    try {
      const startZ = PART_B_SPAWN_PRESETS.free_yard.spawn.position.z;
      sim.applyControl(makeControl({ gear: 'R', throttle: 1.0, brake: 0, handbrake: false }));

      let speedAt1_2s = 0;
      let speedAt2_0s = 0;
      let maxSpeedOver8s = 0;
      let lastFrame = sim.step();
      for (let tick = 2; tick <= FIXED_PHYSICS_HZ * 8; tick += 1) {
        lastFrame = sim.step();
        maxSpeedOver8s = Math.max(maxSpeedOver8s, lastFrame.speedKph);
        if (tick === Math.round(FIXED_PHYSICS_HZ * 1.2)) {
          speedAt1_2s = lastFrame.speedKph;
        }
        if (tick === FIXED_PHYSICS_HZ * 2) {
          speedAt2_0s = lastFrame.speedKph;
        }
      }

      // Moving rearward (+Z in canonical coordinates)
      expect(lastFrame.pose.position.z).toBeGreaterThan(startZ + 10);
      expect(speedAt1_2s).toBeGreaterThanOrEqual(2.0);
      expect(speedAt1_2s).toBeLessThanOrEqual(5.0);
      expect(speedAt2_0s).toBeGreaterThanOrEqual(3.5);
      expect(speedAt2_0s).toBeLessThanOrEqual(5.5);
      expect(maxSpeedOver8s).toBeGreaterThan(8.5);
      expect(maxSpeedOver8s).toBeLessThanOrEqual(12.1);
    } finally {
      sim.dispose();
    }
  });
});
