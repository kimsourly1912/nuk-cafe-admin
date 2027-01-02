export interface SoundNote {
  frequency: number
  /** Seconds after the sound starts. */
  at: number
}

/** Plays short notes through Web Audio, no file to load; nothing while the browser still holds sound back. */
export function playNotes(context: AudioContext | null | undefined, notes: readonly SoundNote[]) {
  if (context?.state !== 'running') return
  for (const note of notes) {
    const oscillator = context.createOscillator()
    const gain = context.createGain()
    oscillator.frequency.value = note.frequency
    const start = context.currentTime + note.at
    gain.gain.setValueAtTime(0.0001, start)
    gain.gain.exponentialRampToValueAtTime(0.2, start + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.3)
    oscillator.connect(gain).connect(context.destination)
    oscillator.start(start)
    oscillator.stop(start + 0.32)
  }
}
