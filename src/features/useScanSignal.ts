import { useEffect, useRef, useState } from 'react'

const soundKey = 'gather-scan-sound'

// Unlock audio from the camera button or scanner submission. A decoded camera
// frame arrives later, outside the user gesture required by mobile browsers.
export function useScanSignal() {
  const [sound, setSound] = useState(() => {
    try {
      return window.localStorage.getItem(soundKey) !== 'off'
    } catch {
      return true
    }
  })
  const audio = useRef<AudioContext | null>(null)
  function unlock() {
    if (!window.AudioContext) return
    try {
      const ctx = (audio.current ??= new AudioContext())
      if (ctx.state !== 'running') void ctx.resume().catch(() => {})
    } catch {
      // Scanning remains available when the browser blocks audio.
    }
  }

  function close() {
    const ctx = audio.current
    audio.current = null
    if (ctx) void ctx.close().catch(() => {})
  }
  useEffect(() => close, [])

  function toggle() {
    if (sound) close()
    else unlock()
    setSound(!sound)
    try {
      window.localStorage.setItem(soundKey, sound ? 'off' : 'on')
    } catch {
      // Use the current screen's setting when storage is unavailable.
    }
  }

  function signal() {
    try {
      navigator.vibrate?.(60)
    } catch {
      // Vibration is optional.
    }
    const ctx = audio.current
    if (ctx?.state !== 'running') return
    try {
      const beep = ctx.createOscillator()
      const gain = ctx.createGain()
      const now = ctx.currentTime
      beep.frequency.value = 880
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(0.12, now + 0.008)
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.15)
      beep.connect(gain).connect(ctx.destination)
      beep.start(now)
      beep.stop(now + 0.16)
    } catch {
      // A failed cue must never turn a saved check-in into a reported failure.
    }
  }

  return { sound, toggle, prepare: () => sound && unlock(), signal }
}
