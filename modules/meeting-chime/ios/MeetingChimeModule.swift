import AudioToolbox
import AVFoundation
import ExpoModulesCore

/// System sounds (unlike AVAudioPlayer / expo-av) are muted by the Ring/Silent switch and
/// play at ringer volume, and they never touch the app's AVAudioSession — so the chime
/// can't disturb the 100ms call audio.
public class MeetingChimeModule: Module {
  private var soundId: SystemSoundID = 0
  private var meterEngine: AVAudioEngine?
  private var latestMicLevel: Double = 0
  private let meterLock = NSLock()

  public func definition() -> ModuleDefinition {
    Name("MeetingChime")

    Function("playJoinChime") { () -> Bool in
      guard let id = self.loadSoundId() else { return false }
      AudioServicesPlaySystemSound(id)
      return true
    }

    // expo-av never calls setActive(false) (expo/expo#15873), so a previous recording
    // or call leaves AVAudioSession exclusive and HMS preview fails with error 3015.
    Function("deactivateAudioSession") { () -> Bool in
      Self.onMain {
        do {
          try AVAudioSession.sharedInstance().setActive(false, options: [.notifyOthersOnDeactivation])
          return true
        } catch {
          return false
        }
      }
    }

    Function("reactivateAudioSession") { () -> Bool in
      Self.onMain {
        do {
          try AVAudioSession.sharedInstance().setActive(true)
          return true
        } catch {
          return false
        }
      }
    }

    /// Best-effort mic RMS (0…1) without changing AVAudioSession category.
    /// Returns false when another engine (e.g. 100ms) owns input exclusively.
    Function("startMicLevelMonitor") { () -> Bool in
      Self.onMain {
        self.stopMicLevelMonitorLocked()
        let engine = AVAudioEngine()
        let input = engine.inputNode
        let format = input.inputFormat(forBus: 0)
        guard format.sampleRate > 0, format.channelCount > 0 else {
          return false
        }
        input.installTap(onBus: 0, bufferSize: 1024, format: format) { [weak self] buffer, _ in
          guard let self else { return }
          let level = Self.rms(from: buffer)
          self.meterLock.lock()
          self.latestMicLevel = level
          self.meterLock.unlock()
        }
        do {
          try engine.start()
          self.meterEngine = engine
          return true
        } catch {
          input.removeTap(onBus: 0)
          return false
        }
      }
    }

    Function("stopMicLevelMonitor") { () -> Bool in
      Self.onMain {
        self.stopMicLevelMonitorLocked()
        return true
      }
    }

    Function("pollMicLevel") { () -> Double in
      self.meterLock.lock()
      let level = self.latestMicLevel
      self.meterLock.unlock()
      return level
    }

    OnDestroy {
      Self.onMain {
        self.stopMicLevelMonitorLocked()
      }
      if self.soundId != 0 {
        AudioServicesDisposeSystemSoundID(self.soundId)
        self.soundId = 0
      }
    }
  }

  private func stopMicLevelMonitorLocked() {
    if let engine = meterEngine {
      engine.inputNode.removeTap(onBus: 0)
      engine.stop()
      meterEngine = nil
    }
    meterLock.lock()
    latestMicLevel = 0
    meterLock.unlock()
  }

  private static func rms(from buffer: AVAudioPCMBuffer) -> Double {
    guard let channel = buffer.floatChannelData?[0] else { return 0 }
    let frameCount = Int(buffer.frameLength)
    guard frameCount > 0 else { return 0 }
    var sum: Float = 0
    for i in 0..<frameCount {
      let s = channel[i]
      sum += s * s
    }
    let rms = sqrt(sum / Float(frameCount))
    // Soft-clamp typical speech into ~0…1 for JS thresholds.
    return Double(min(1, rms * 4))
  }

  private func loadSoundId() -> SystemSoundID? {
    if soundId != 0 { return soundId }
    guard let url = Self.chimeURL() else { return nil }
    var id: SystemSoundID = 0
    let status = AudioServicesCreateSystemSoundID(url as CFURL, &id)
    guard status == kAudioServicesNoError, id != 0 else { return nil }
    soundId = id
    return id
  }

  private static func onMain<T>(_ work: () -> T) -> T {
    if Thread.isMainThread {
      return work()
    }
    return DispatchQueue.main.sync(execute: work)
  }

  private static func chimeURL() -> URL? {
    let name = "meeting_join_chime"
    let candidates = [Bundle.main, Bundle(for: MeetingChimeModule.self)]
    for bundle in candidates {
      if let resourceBundleURL = bundle.url(forResource: "MeetingChime", withExtension: "bundle"),
         let resourceBundle = Bundle(url: resourceBundleURL),
         let url = resourceBundle.url(forResource: name, withExtension: "wav") {
        return url
      }
      if let url = bundle.url(forResource: name, withExtension: "wav") {
        return url
      }
    }
    return nil
  }
}
