import {
  TELEMETRY_BUFFER_FLOAT_COUNT,
  decodeTelemetryFromBuffer,
  type ControlFrame,
} from '@hk-drive/contracts';
import { describe, expect, it } from 'vitest';
import { BootPhysicsSimulation, FIXED_PHYSICS_HZ } from '../physics/bootSimulation.js';

describe('BootPhysicsSimulation (Rapier3D WASM 60 Hz)', () => {
  it('boots Rapier3D WASM, settles vehicle on ground plane, and encodes telemetry buffer', async () => {
    const sim = await BootPhysicsSimulation.create('hatchback_1a');
    try {
      const buffer = new Float32Array(TELEMETRY_BUFFER_FLOAT_COUNT);
      for (let i = 0; i < FIXED_PHYSICS_HZ; i += 1) {
        sim.stepToBuffer(buffer);
      }
      const snapshot = decodeTelemetryFromBuffer(buffer);
      expect(snapshot.tick).toBe(60);
      // Center of hatchback (height 1.52m) rests near half-height (0.76m) above y=0 ground
      expect(snapshot.pose.position.y).toBeGreaterThan(0.65);
      expect(snapshot.pose.position.y).toBeLessThan(0.85);
      expect(snapshot.stalled).toBe(false);
    } finally {
      sim.dispose();
    }
  });

  it('accelerates forward (-Z) under throttle and switches to LGV Class 2 van spec cleanly', async () => {
    const sim = await BootPhysicsSimulation.create('van_2');
    try {
      expect(sim.getVehicleSpec().requiresLgvRearBox).toBe(true);
      const ctrl: ControlFrame = {
        timestampMs: 0,
        seq: 1,
        steer: 0,
        throttle: 0.8,
        brake: 0,
        clutch: 1,
        handbrake: false,
        gear: '1',
        signal: 'off',
        horn: false,
        glance: 'center',
        source: 'keyboard',
      };
      sim.applyControl(ctrl);
      let lastZ = 0;
      for (let i = 0; i < 45; i += 1) {
        const snap = sim.step();
        lastZ = snap.pose.position.z;
      }
      // Forward axis is -Z
      expect(lastZ).toBeLessThan(-0.25);
    } finally {
      sim.dispose();
    }
  });

  it('resets Rapier persistent forces every tick so releasing throttle decelerates cleanly', async () => {
    const sim = await BootPhysicsSimulation.create('hatchback_1a');
    try {
      const throttleCtrl: ControlFrame = {
        timestampMs: 0,
        seq: 1,
        steer: 0,
        throttle: 0.8,
        brake: 0,
        clutch: 1,
        handbrake: false,
        gear: 'D',
        signal: 'off',
        horn: false,
        glance: 'center',
        source: 'keyboard',
      };
      sim.applyControl(throttleCtrl);
      let speedAtRelease = 0;
      for (let i = 0; i < 30; i += 1) {
        speedAtRelease = sim.step().speedMps;
      }
      // Bounded acceleration under single-tick 6500N * 0.8 force on 1120kg mass (~2.3 m/s after 0.5s)
      expect(speedAtRelease).toBeGreaterThan(0.5);
      expect(speedAtRelease).toBeLessThan(6.0);

      // Release throttle and coast for 60 ticks: speed must decrease, never keep accelerating
      sim.applyControl({ ...throttleCtrl, seq: 2, throttle: 0 });
      let speedAfterCoast = speedAtRelease;
      for (let i = 0; i < 60; i += 1) {
        speedAfterCoast = sim.step().speedMps;
      }
      expect(speedAfterCoast).toBeLessThan(speedAtRelease);

      // Apply brake and verify rapid deceleration toward rest
      sim.applyControl({ ...throttleCtrl, seq: 3, throttle: 0, brake: 1 });
      let speedAfterBrake = speedAfterCoast;
      for (let i = 0; i < 30; i += 1) {
        speedAfterBrake = sim.step().speedMps;
      }
      expect(speedAfterBrake).toBeLessThan(0.2);
    } finally {
      sim.dispose();
    }
  });
});
