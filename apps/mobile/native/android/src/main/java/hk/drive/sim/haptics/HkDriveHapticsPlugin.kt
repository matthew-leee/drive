package hk.drive.sim.haptics

import android.content.Context
import android.os.Build
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import kotlin.math.roundToInt

@CapacitorPlugin(name = "HkDriveHaptics")
class HkDriveHapticsPlugin : Plugin() {

    private var vibrator: Vibrator? = null
    private var hasAmplitudeControlCached = false
    private var hasVibratorCached = false
    private var lastContinuousKey: String? = null

    override fun load() {
        super.load()
        resolveVibrator()
    }

    private fun resolveVibrator() {
        val ctx: Context = context ?: return
        val resolved: Vibrator? = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            try {
                val manager = ctx.getSystemService(VibratorManager::class.java)
                manager?.defaultVibrator
            } catch (_: Exception) {
                null
            }
        } else {
            @Suppress("DEPRECATION")
            ctx.getSystemService(Context.VIBRATOR_SERVICE) as? Vibrator
        }
        vibrator = resolved
        hasVibratorCached = resolved?.hasVibrator() == true
        hasAmplitudeControlCached =
            Build.VERSION.SDK_INT >= Build.VERSION_CODES.O &&
                resolved?.hasAmplitudeControl() == true
    }

    private fun activeVibrator(): Vibrator? {
        val current = vibrator
        if (current != null) {
            return current
        }
        resolveVibrator()
        return vibrator
    }

    private fun tierForFlags(hasVibrator: Boolean, hasAmplitude: Boolean): String {
        return when {
            !hasVibrator -> "audio_visual_only"
            hasAmplitude -> "android_amplitude"
            else -> "android_pulse_fallback"
        }
    }

    @PluginMethod
    fun getCapabilities(call: PluginCall) {
        resolveVibrator()
        val hasVibrator = hasVibratorCached
        val hasAmplitude = hasAmplitudeControlCached
        val tier = tierForFlags(hasVibrator, hasAmplitude)
        call.resolve(
            JSObject().apply {
                put("tier", tier)
                put("supported", hasVibrator)
                put("hasAmplitudeControl", hasAmplitude)
                put("platform", "android")
            }
        )
    }

    @PluginMethod
    fun applyCommand(call: PluginCall) {
        val mode = call.getString("mode") ?: run {
            call.resolve()
            return
        }
        val intensity = (call.getDouble("intensity") ?: 0.0).toFloat().coerceIn(0f, 1f)
        val vib = activeVibrator()
        if (vib == null || !hasVibratorCached) {
            call.resolve()
            return
        }
        try {
            when (mode) {
                "bite_continuous" -> applyBiteContinuous(vib, intensity)
                "stall_shudder" -> {
                    lastContinuousKey = null
                    applyStallShudder(vib)
                }
                "kerb_impact" -> {
                    lastContinuousKey = null
                    applyKerbImpact(vib, intensity)
                }
                "off" -> {
                    lastContinuousKey = null
                    vib.cancel()
                }
                else -> {
                    lastContinuousKey = null
                    vib.cancel()
                }
            }
        } catch (_: Exception) {
            // Never crash the driving loop.
        }
        call.resolve()
    }

    @PluginMethod
    fun stop(call: PluginCall) {
        lastContinuousKey = null
        try {
            activeVibrator()?.cancel()
        } catch (_: Exception) {
            // No-op.
        }
        call.resolve()
    }

    override fun handleOnPause() {
        super.handleOnPause()
        lastContinuousKey = null
        try {
            activeVibrator()?.cancel()
        } catch (_: Exception) {
            // No-op.
        }
    }

    private fun applyBiteContinuous(vib: Vibrator, intensity: Float) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (hasAmplitudeControlCached) {
                val amp = (intensity * 255f).roundToInt().coerceIn(1, 255)
                val key = "amp:$amp"
                if (key == lastContinuousKey) {
                    return
                }
                lastContinuousKey = key
                val effect = VibrationEffect.createWaveform(
                    longArrayOf(0L, 60L),
                    intArrayOf(0, amp),
                    0
                )
                vib.vibrate(effect)
                return
            }
            // Tier 2: Pulse-width / cadence modulation fallback when amplitude control is unavailable.
            val pulseOnMs = (10f + intensity * 30f).roundToInt().coerceAtLeast(5).toLong()
            val pulseOffMs = (40f - intensity * 25f).roundToInt().coerceAtLeast(5).toLong()
            val key = "pulse:$pulseOnMs:$pulseOffMs"
            if (key == lastContinuousKey) {
                return
            }
            lastContinuousKey = key
            val effect = VibrationEffect.createWaveform(longArrayOf(0L, pulseOnMs, pulseOffMs), 0)
            vib.vibrate(effect)
            return
        }
        @Suppress("DEPRECATION")
        val pulseOnMs = (10f + intensity * 30f).roundToInt().coerceAtLeast(5).toLong()
        val pulseOffMs = (40f - intensity * 25f).roundToInt().coerceAtLeast(5).toLong()
        val key = "legacy:$pulseOnMs:$pulseOffMs"
        if (key == lastContinuousKey) {
            return
        }
        lastContinuousKey = key
        @Suppress("DEPRECATION")
        vib.vibrate(longArrayOf(0L, pulseOnMs, pulseOffMs), 0)
    }

    private fun applyStallShudder(vib: Vibrator) {
        vib.cancel()
        val timings = longArrayOf(0L, 55L, 30L, 65L, 30L, 70L)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val effect = if (hasAmplitudeControlCached) {
                VibrationEffect.createWaveform(timings, intArrayOf(0, 255, 0, 235, 0, 210), -1)
            } else {
                VibrationEffect.createWaveform(timings, -1)
            }
            vib.vibrate(effect)
        } else {
            @Suppress("DEPRECATION")
            vib.vibrate(timings, -1)
        }
    }

    private fun applyKerbImpact(vib: Vibrator, intensity: Float) {
        vib.cancel()
        val durationMs = 45L
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val amp = (intensity * 255f).roundToInt().coerceIn(120, 255)
            val effect = if (hasAmplitudeControlCached) {
                VibrationEffect.createOneShot(durationMs, amp)
            } else {
                VibrationEffect.createOneShot(durationMs, VibrationEffect.DEFAULT_AMPLITUDE)
            }
            vib.vibrate(effect)
        } else {
            @Suppress("DEPRECATION")
            vib.vibrate(durationMs)
        }
    }
}
