import Foundation
import Capacitor
import CoreHaptics
import UIKit

/// Production-ready iOS Core Haptics plugin for HK Drive Sim clutch feedback.
///
/// Registration (Capacitor 7, SPM): see apps/mobile/README.md for exact Xcode
/// project / Package.swift wiring. This file lives under `native/ios/` so
/// `cap sync` never overwrites it before `cap add ios`.
@objc(HkDriveHapticsPlugin)
public class HkDriveHapticsPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "HkDriveHapticsPlugin"
    public let jsName = "HkDriveHaptics"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getCapabilities", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "applyCommand", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stop", returnType: CAPPluginReturnPromise),
    ]

    private let hapticsQueue = DispatchQueue(
        label: "hk.drive.sim.haptics",
        qos: .userInitiated
    )

    private var hapticEngine: CHHapticEngine?
    private var continuousPlayer: CHHapticAdvancedPatternPlayer?
    private var continuousActive = false

    override public func load() {
        super.load()
        hapticsQueue.async { [weak self] in
            self?.configureEngine()
            self?.observeAppLifecycle()
        }
    }

    deinit {
        NotificationCenter.default.removeObserver(self)
        continuousPlayer = nil
        continuousActive = false
    }

    // MARK: - Capacitor bridge methods

    @objc func getCapabilities(_ call: CAPPluginCall) {
        hapticsQueue.async {
            let supported = CHHapticEngine.capabilitiesForHardware().supportsHaptics
            let tier = supported ? "ios_core_haptics" : "audio_visual_only"
            call.resolve([
                "tier": tier,
                "supported": supported,
                "hasAmplitudeControl": supported,
                "platform": "ios",
            ])
        }
    }

    @objc func applyCommand(_ call: CAPPluginCall) {
        guard let mode = call.getString("mode") else {
            call.resolve()
            return
        }
        let intensity = clamp01(call.getFloat("intensity") ?? 0.0)
        let sharpness = clamp01(call.getFloat("sharpness") ?? 0.5)
        hapticsQueue.async { [weak self] in
            guard let self else {
                call.resolve()
                return
            }
            switch mode {
            case "bite_continuous":
                self.startOrUpdateContinuous(intensity: intensity, sharpness: sharpness)
            case "stall_shudder":
                self.playStallShudder()
            case "kerb_impact":
                self.playKerbImpact(intensity: intensity, sharpness: sharpness)
            case "off":
                self.stopContinuous()
            default:
                self.stopContinuous()
            }
            call.resolve()
        }
    }

    @objc func stop(_ call: CAPPluginCall) {
        hapticsQueue.async { [weak self] in
            self?.stopContinuous()
            call.resolve()
        }
    }

    // MARK: - Engine setup (must run on hapticsQueue)

    private func configureEngine() {
        guard CHHapticEngine.capabilitiesForHardware().supportsHaptics else {
            hapticEngine = nil
            return
        }
        if hapticEngine != nil {
            return
        }
        do {
            let engine = try CHHapticEngine()
            engine.resetHandler = { [weak self] in
                guard let self else { return }
                self.hapticsQueue.async { [weak self] in
                    guard let self else { return }
                    self.continuousPlayer = nil
                    self.continuousActive = false
                    do {
                        try self.hapticEngine?.start()
                    } catch {
                        // Best-effort restart; next command will recreate if needed.
                    }
                }
            }
            engine.stoppedHandler = { [weak self] _ in
                guard let self else { return }
                self.hapticsQueue.async { [weak self] in
                    self?.continuousPlayer = nil
                    self?.continuousActive = false
                    self?.hapticEngine = nil
                }
            }
            try engine.start()
            hapticEngine = engine
        } catch {
            hapticEngine = nil
        }
    }

    private func observeAppLifecycle() {
        NotificationCenter.default.removeObserver(self)
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleWillResignActive),
            name: UIApplication.willResignActiveNotification,
            object: nil
        )
        NotificationCenter.default.addObserver(
            self,
            selector: #selector(handleDidBecomeActive),
            name: UIApplication.didBecomeActiveNotification,
            object: nil
        )
    }

    @objc private func handleWillResignActive() {
        hapticsQueue.async { [weak self] in
            self?.stopContinuous()
        }
    }

    @objc private func handleDidBecomeActive() {
        hapticsQueue.async { [weak self] in
            self?.configureEngine()
        }
    }

    // MARK: - Continuous bite (single looping player + dynamic parameters)

    /// Starts a single looping continuous event on first use. Subsequent
    /// 15-20 Hz calls only send CHHapticDynamicParameter updates -- never recreating players.
    private func startOrUpdateContinuous(intensity: Float, sharpness: Float) {
        configureEngine()
        guard let engine = hapticEngine else {
            return
        }
        if continuousActive, let player = continuousPlayer {
            sendDynamicParameters(to: player, intensity: intensity, sharpness: sharpness)
            return
        }

        // Base intensity = 1.0 (multiplicative target for .hapticIntensityControl),
        // Base sharpness = 0.0 (additive base for .hapticSharpnessControl in [0, 1]).
        let baseEvent = CHHapticEvent(
            eventType: .hapticContinuous,
            parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: 1.0),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.0),
            ],
            relativeTime: 0.0,
            duration: 1.0
        )
        do {
            let pattern = try CHHapticPattern(events: [baseEvent], parameters: [])
            let player = try engine.makeAdvancedPlayer(with: pattern)
            player.loopEnabled = true
            player.loopEnd = 1.0
            try player.start(atTime: CHHapticTimeImmediate)
            continuousPlayer = player
            continuousActive = true
            sendDynamicParameters(to: player, intensity: intensity, sharpness: sharpness)
        } catch {
            continuousPlayer = nil
            continuousActive = false
        }
    }

    private func sendDynamicParameters(
        to player: CHHapticAdvancedPatternPlayer,
        intensity: Float,
        sharpness: Float
    ) {
        let clampedIntensity = clamp01(intensity)
        let clampedSharpness = clamp01(sharpness)
        let params: [CHHapticDynamicParameter] = [
            CHHapticDynamicParameter(
                parameterID: .hapticIntensityControl,
                value: clampedIntensity,
                relativeTime: 0.0
            ),
            CHHapticDynamicParameter(
                parameterID: .hapticSharpnessControl,
                value: clampedSharpness,
                relativeTime: 0.0
            ),
        ]
        do {
            try player.sendParameters(params, atTime: CHHapticTimeImmediate)
        } catch {
            // Never crash the driving loop; mark inactive so next call recreates.
            continuousActive = false
            continuousPlayer = nil
        }
    }

    private func stopContinuous() {
        guard continuousActive, let player = continuousPlayer else {
            continuousPlayer = nil
            continuousActive = false
            return
        }
        try? player.stop(atTime: CHHapticTimeImmediate)
        continuousPlayer = nil
        continuousActive = false
    }

    // MARK: - Transients

    /// Plays a 250 ms multi-transient + decaying continuous engine-stall shudder pattern.
    private func playStallShudder() {
        stopContinuous()
        configureEngine()
        guard let engine = hapticEngine else { return }

        let events: [CHHapticEvent] = [
            CHHapticEvent(
                eventType: .hapticContinuous,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: 1.0),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.85),
                ],
                relativeTime: 0.0,
                duration: 0.25
            ),
            CHHapticEvent(
                eventType: .hapticTransient,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: 1.0),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.95),
                ],
                relativeTime: 0.0
            ),
            CHHapticEvent(
                eventType: .hapticTransient,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.9),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.85),
                ],
                relativeTime: 0.09
            ),
            CHHapticEvent(
                eventType: .hapticTransient,
                parameters: [
                    CHHapticEventParameter(parameterID: .hapticIntensity, value: 0.75),
                    CHHapticEventParameter(parameterID: .hapticSharpness, value: 0.75),
                ],
                relativeTime: 0.18
            ),
        ]
        let decayCurve = CHHapticParameterCurve(
            parameterID: .hapticIntensityControl,
            controlPoints: [
                CHHapticParameterCurve.ControlPoint(relativeTime: 0.0, value: 1.0),
                CHHapticParameterCurve.ControlPoint(relativeTime: 0.15, value: 0.7),
                CHHapticParameterCurve.ControlPoint(relativeTime: 0.25, value: 0.1),
            ],
            relativeTime: 0.0
        )
        do {
            let pattern = try CHHapticPattern(events: events, parameterCurves: [decayCurve])
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            // No-op: driving loop must never crash.
        }
    }

    private func playKerbImpact(intensity: Float, sharpness: Float) {
        configureEngine()
        guard let engine = hapticEngine else { return }
        let clampedIntensity = max(0.5, clamp01(intensity))
        let clampedSharpness = max(0.7, clamp01(sharpness))
        let event = CHHapticEvent(
            eventType: .hapticTransient,
            parameters: [
                CHHapticEventParameter(parameterID: .hapticIntensity, value: clampedIntensity),
                CHHapticEventParameter(parameterID: .hapticSharpness, value: clampedSharpness),
            ],
            relativeTime: 0.0
        )
        do {
            let pattern = try CHHapticPattern(events: [event], parameters: [])
            let player = try engine.makePlayer(with: pattern)
            try player.start(atTime: CHHapticTimeImmediate)
        } catch {
            // No-op.
        }
    }

    private func clamp01(_ value: Float) -> Float {
        return min(1.0, max(0.0, value))
    }
}
