# @hk-drive/mobile — HK Drive Sim (Capacitor 7 shell)

Native iOS/Android shell plus the `HkDriveHaptics` Capacitor plugin and the
real-device thermal soak logger for `apps/web` Perf HUD.

## Layout

- `src/haptics/` — TypeScript plugin definitions, web fallback, tiered bridge.
- `src/perf/thermalSoakLogger.ts` — pure TypeScript 10-minute soak logger.
- `native/ios/Plugin/HkDriveHapticsPlugin.swift` — CoreHaptics native plugin.
- `native/ios/App/ViewController.swift` — Capacitor 7 `CAPBridgeViewController` subclass registering `HkDriveHapticsPlugin`.
- `native/android/src/main/java/hk/drive/sim/haptics/HkDriveHapticsPlugin.kt` — VibrationEffect native plugin.
- `native/android/src/main/java/hk/drive/sim/MainActivity.kt` — registration template.

Native sources live under `native/` so `cap sync` never overwrites them before
`cap add ios` / `cap add android` generate the platform shells.

## iOS registration (Capacitor 7)

1. From `apps/mobile/`, run `npx cap add ios` (first time only). This creates the
   Xcode project under `ios/`.
2. Open `ios/App/App.xcworkspace` (or `ios/App/App.xcodeproj` for SPM) in Xcode.
3. Add both `native/ios/Plugin/HkDriveHapticsPlugin.swift` AND
   `native/ios/App/ViewController.swift` to the `App` target
   (drag into the `App` group in Xcode, check "Copy items if needed" and target `App`).
4. **Register the app-local plugin in Capacitor 7** (required per Capacitor 7 Custom Native iOS Code docs — app-local plugins are NOT auto-discovered from the binary):
   - Open `ios/App/App/Base.lproj/Main.storyboard`.
   - Select the root `Bridge View Controller` scene, open the **Identity Inspector**, and change **Custom Class → Class** from `CAPBridgeViewController` to `ViewController` (with **Module** set to `App` / "Inherit Module From Target").
   - `ViewController.swift` overrides `capacitorDidLoad()` and calls:

     ```swift
     override open func capacitorDidLoad() {
         bridge?.registerPluginInstance(HkDriveHapticsPlugin())
     }
     ```

5. Ensure the `App` target links `CoreHaptics` (`import CoreHaptics` is
   available on iOS 13+ automatically; no extra pod or linker flag needed).
6. Build and run on a physical iPhone (Taptic Engine required). The iOS Simulator
   reports `audio_visual_only` because `CHHapticEngine` hardware is unavailable.

`CapacitorConfig` (`capacitor.config.ts`):
`appId hk.drive.sim`, `webDir ../web/dist`, `ios.contentInset never`,
`ios.preferredContentMode mobile`.

## Android registration (Capacitor 7)

1. From `apps/mobile/`, run `npx cap add android`.
2. Copy `native/android/src/main/java/hk/drive/sim/MainActivity.kt` over the
   generated `android/app/src/main/java/com/getcapacitor/MainActivity.kt`
   (adjust package name to match your `applicationId`), or merge the snippet:

   ```kotlin
   registerPlugin(HkDriveHapticsPlugin::class.java)
   // must appear BEFORE super.onCreate(savedInstanceState)
   ```

3. Add the vibration permission to `android/app/src/main/AndroidManifest.xml`:

   ```xml
   <uses-permission android:name="android.permission.VIBRATE" />
   ```

4. Copy `HkDriveHapticsPlugin.kt` into the app module source set
   (`android/app/src/main/java/hk/drive/sim/haptics/`). No Gradle dependency
   changes are required beyond the Capacitor 7 BOM.

## Haptic tiers

| Tier | Platform | Behaviour |
|------|----------|-----------|
| `ios_core_haptics` | iOS | Single looping `CHHapticAdvancedPatternPlayer`; 20 Hz calls send `CHHapticDynamicParameter` only |
| `android_amplitude` | Android | Looped `VibrationEffect.createWaveform(..., amplitudes, 0)`, amplitude ∈ 1…255 at ~20 Hz |
| `android_pulse_fallback` | Android | Pulse-width/cadence waveform without amplitude control |
| `web_vibration` | Web | `navigator.vibrate` fallback (Android WebView) |
| `audio_visual_only` | Any | No haptics (iOS Safari, no vibrator) — safe no-op |

## Scripts

- `pnpm --filter @hk-drive/mobile build`
- `pnpm --filter @hk-drive/mobile typecheck`
- `pnpm --filter @hk-drive/mobile cap:sync | cap:ios | cap:android`
