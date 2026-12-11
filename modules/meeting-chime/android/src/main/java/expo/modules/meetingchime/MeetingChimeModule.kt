package expo.modules.meetingchime

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFormat
import android.media.AudioManager
import android.media.AudioRecord
import android.media.MediaPlayer
import android.media.MediaRecorder
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.math.min
import kotlin.math.sqrt

/**
 * Plays the join chime only when the phone would ring for a notification:
 * ringer mode normal, notification volume above zero, and Do Not Disturb off.
 * Uses the notification stream so the user's notification volume applies.
 *
 * Also exposes best-effort mic RMS metering for "speaking while muted" UI.
 */
class MeetingChimeModule : Module() {
  private var audioRecord: AudioRecord? = null
  private val metering = AtomicBoolean(false)
  private val latestLevel = AtomicReference(0.0)
  private var meterThread: Thread? = null

  override fun definition() = ModuleDefinition {
    Name("MeetingChime")

    Function("playJoinChime") {
      val context = appContext.reactContext ?: return@Function false
      if (!ringerAllowsChime(context)) return@Function false
      playChime(context)
    }

    Function("startMicLevelMonitor") {
      startMicLevelMonitor()
    }

    Function("stopMicLevelMonitor") {
      stopMicLevelMonitor()
      true
    }

    Function("pollMicLevel") {
      latestLevel.get()
    }

    OnDestroy {
      stopMicLevelMonitor()
    }
  }

  private fun startMicLevelMonitor(): Boolean {
    stopMicLevelMonitor()
    val sampleRate = 16000
    val channel = AudioFormat.CHANNEL_IN_MONO
    val encoding = AudioFormat.ENCODING_PCM_16BIT
    val minBuf = AudioRecord.getMinBufferSize(sampleRate, channel, encoding)
    if (minBuf <= 0) return false

    // Prefer sources that are less likely to steal HMS's VOICE_COMMUNICATION capture.
    val sources = intArrayOf(
      MediaRecorder.AudioSource.VOICE_RECOGNITION,
      MediaRecorder.AudioSource.MIC,
      MediaRecorder.AudioSource.VOICE_COMMUNICATION,
    )

    var record: AudioRecord? = null
    for (source in sources) {
      try {
        val candidate = AudioRecord(source, sampleRate, channel, encoding, minBuf * 2)
        if (candidate.state == AudioRecord.STATE_INITIALIZED) {
          record = candidate
          break
        }
        candidate.release()
      } catch (_: Exception) {
        // try next source
      }
    }
    if (record == null) return false

    try {
      record.startRecording()
    } catch (_: Exception) {
      record.release()
      return false
    }

    audioRecord = record
    metering.set(true)
    latestLevel.set(0.0)
    val buf = ShortArray(minBuf)
    meterThread = Thread {
      while (metering.get()) {
        val n = try {
          record.read(buf, 0, buf.size)
        } catch (_: Exception) {
          -1
        }
        if (n > 0) {
          var sum = 0.0
          for (i in 0 until n) {
            val s = buf[i] / 32768.0
            sum += s * s
          }
          val rms = sqrt(sum / n)
          latestLevel.set(min(1.0, rms * 4.0))
        } else if (n < 0) {
          break
        }
      }
    }.also {
      it.name = "MeetingChimeMicMeter"
      it.isDaemon = true
      it.start()
    }
    return true
  }

  private fun stopMicLevelMonitor() {
    metering.set(false)
    try {
      meterThread?.join(500)
    } catch (_: Exception) {
    }
    meterThread = null
    try {
      audioRecord?.stop()
    } catch (_: Exception) {
    }
    try {
      audioRecord?.release()
    } catch (_: Exception) {
    }
    audioRecord = null
    latestLevel.set(0.0)
  }

  private fun ringerAllowsChime(context: Context): Boolean {
    val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
      ?: return false
    if (audioManager.ringerMode != AudioManager.RINGER_MODE_NORMAL) return false
    if (audioManager.getStreamVolume(AudioManager.STREAM_NOTIFICATION) == 0) return false

    val notificationManager =
      context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager
    val filter = notificationManager?.currentInterruptionFilter
      ?: NotificationManager.INTERRUPTION_FILTER_ALL
    return filter == NotificationManager.INTERRUPTION_FILTER_ALL ||
      filter == NotificationManager.INTERRUPTION_FILTER_UNKNOWN
  }

  private fun playChime(context: Context): Boolean {
    val resId = context.resources.getIdentifier("meeting_join_chime", "raw", context.packageName)
    if (resId == 0) return false

    return try {
      val afd = context.resources.openRawResourceFd(resId) ?: return false
      val player = MediaPlayer()
      player.setAudioAttributes(
        AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build()
      )
      afd.use { player.setDataSource(it.fileDescriptor, it.startOffset, it.length) }
      player.setOnCompletionListener { it.release() }
      player.setOnErrorListener { mp, _, _ ->
        mp.release()
        true
      }
      player.prepare()
      player.start()
      true
    } catch (e: Exception) {
      false
    }
  }
}
