import { useEffect, useRef, useState } from 'react'

export function CameraScanner({ scan }: { scan: (token: string) => void }) {
  const el = useRef<HTMLVideoElement>(null),
    onScan = useRef(scan)
  const [error, setError] = useState('')
  useEffect(() => {
    onScan.current = scan
  }, [scan])
  useEffect(() => {
    let stopped = false,
      stream: MediaStream | undefined,
      timer: number | undefined
    async function begin() {
      try {
        if (!navigator.mediaDevices?.getUserMedia) throw new Error()
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' }, width: { ideal: 800 } },
          audio: false,
        })
        if (stopped || !el.current) {
          stream.getTracks().forEach((t) => t.stop())
          return
        }
        const video = el.current
        video.srcObject = stream
        await video.play()
        const { default: read } = await import('jsqr')
        const canvas = document.createElement('canvas'),
          ctx = canvas.getContext('2d', { willReadFrequently: true })!
        let last = '',
          when = 0
        function frame() {
          if (stopped) return
          if (video.readyState >= 2 && video.videoWidth) {
            const w = (canvas.width = Math.min(video.videoWidth, 720)),
              h = (canvas.height = Math.floor((video.videoHeight * w) / video.videoWidth))
            ctx.drawImage(video, 0, 0, w, h)
            const qr = read(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' })
            if (qr?.data && (last !== qr.data || Date.now() - when > 3500)) {
              last = qr.data
              when = Date.now()
              onScan.current(last)
            }
          }
          timer = window.setTimeout(frame, 230)
        }
        frame()
      } catch {
        stream?.getTracks().forEach((t) => t.stop())
        if (!stopped)
          setError(
            'Camera unavailable. Allow camera access on HTTPS or use the scanner input or manual check-in.',
          )
      }
    }
    void begin()
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [])
  return error ? (
    <p role="alert">{error}</p>
  ) : (
    <div className="camera">
      <video ref={el} playsInline muted />
      <i />
    </div>
  )
}
