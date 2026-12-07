package hk.drive.sim

import android.os.Bundle
import com.getcapacitor.BridgeActivity
import hk.drive.sim.haptics.HkDriveHapticsPlugin

/**
 * Template MainActivity for HK Drive Sim (Capacitor 7).
 *
 * Add to `android/app/src/main/AndroidManifest.xml`:
 *
 * ```xml
 * <uses-permission android:name="android.permission.VIBRATE" />
 * ```
 */
class MainActivity : BridgeActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        registerPlugin(HkDriveHapticsPlugin::class.java)
        super.onCreate(savedInstanceState)
    }
}
