// Short, generated notification chime. No audio asset is shipped, so there is
// nothing to cache, license or wait for.
//
// Browsers keep an AudioContext suspended until a user gesture. `unlockAudio`
// is wired to the first pointer/key interaction and is also callable directly
// from a button handler (e.g. "Test sound").

let context: AudioContext | null = null

function getContext(): AudioContext | null {
  if (typeof window === 'undefined') return null

  if (!context) {
    const Ctor =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext

    if (!Ctor) return null
    context = new Ctor()
  }

  return context
}

/** Resume the audio context. Must be called from (or after) a user gesture. */
export function unlockAudio() {
  const ctx = getContext()
  if (ctx && ctx.state === 'suspended') {
    void ctx.resume()
  }
}

/** Two-note chime, roughly 300 ms. Silent if audio cannot run. */
export async function playNotificationSound() {
  const ctx = getContext()
  if (!ctx) return

  if (ctx.state === 'suspended') {
    try {
      await ctx.resume()
    } catch {
      return
    }
  }

  if (ctx.state !== 'running') return

  const start = ctx.currentTime
  const master = ctx.createGain()

  master.gain.setValueAtTime(0.0001, start)
  master.gain.exponentialRampToValueAtTime(0.09, start + 0.012)
  master.gain.exponentialRampToValueAtTime(0.0001, start + 0.3)
  master.connect(ctx.destination)

  const notes = [
    { frequency: 880, at: 0, duration: 0.14 },
    { frequency: 1174.66, at: 0.11, duration: 0.19 },
  ]

  for (const note of notes) {
    const oscillator = ctx.createOscillator()
    oscillator.type = 'sine'
    oscillator.frequency.value = note.frequency
    oscillator.connect(master)
    oscillator.start(start + note.at)
    oscillator.stop(start + note.at + note.duration)
  }
}
