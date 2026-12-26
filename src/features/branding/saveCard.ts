import type { Branding } from '../../../shared/types'

async function image(src?: string) {
  if (!src) return
  const img = new Image()
  img.src = src
  await img.decode()
  return img
}

// Render entirely on this device. A PNG can be saved in the phone's photo library.
export async function saveCard(
  qr: SVGSVGElement,
  owner: { id: string; name: string; church: string; photo?: string },
  brand?: Branding,
) {
  const vector = qr.cloneNode(true) as SVGSVGElement
  // Keep each QR module an integer number of pixels, including its quiet zone.
  const modules = qr.viewBox.baseVal.width
  const size = Math.floor(610 / modules) * modules
  vector.setAttribute('width', String(size))
  vector.setAttribute('height', String(size))
  const xml = new XMLSerializer().serializeToString(vector)
  const [code, logo, photo] = await Promise.all([
    image('data:image/svg+xml;charset=utf-8,' + encodeURIComponent(xml)),
    image(brand?.logo),
    image(owner.photo),
  ])
  const canvas = document.createElement('canvas')
  const ctx = canvas.getContext('2d')
  if (!ctx || !code) throw Error('Card download unavailable. Use Print card instead.')
  function layout(value: string, font: string, width: number) {
    ctx!.font = font
    const lines: string[] = []
    let current = ''
    for (const word of value.trim().split(/\s+/)) {
      const next = current ? current + ' ' + word : word
      if (ctx!.measureText(next).width <= width) {
        current = next
        continue
      }
      if (current) lines.push(current)
      current = ''
      for (const ch of word) {
        if (ctx!.measureText(current + ch).width > width) {
          lines.push(current)
          current = ''
        }
        current += ch
      }
    }
    if (current) lines.push(current)
    return { font, lines }
  }
  const title = layout(owner.church, '650 42px Inter, sans-serif', 738)
  const member = layout(owner.name, '650 47px Inter, sans-serif', 738)
  const note = layout(brand?.cardNote ?? '', '400 31px Inter, sans-serif', 720)
  canvas.width = 840
  canvas.height =
    198 +
    size +
    (logo ? 135 : 0) +
    (photo ? 169 : 0) +
    title.lines.length * 55 +
    member.lines.length * 58 +
    note.lines.length * 42
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, 840, canvas.height)
  ctx.fillStyle = brand?.accent ?? '#116953'
  ctx.fillRect(0, 0, 840, 18)
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  let y = 55
  function text(block: typeof title, spacing: number) {
    ctx!.font = block.font
    for (const line of block.lines) {
      ctx!.fillText(line, 420, y + spacing / 2)
      y += spacing
    }
  }
  if (logo) {
    ctx.drawImage(logo, 360, y, 120, 120)
    y += 135
  }
  text(title, 55)
  y += 14
  ctx.drawImage(code, Math.round((840 - size) / 2), y, size, size)
  y += size + 8
  if (photo) {
    ctx.drawImage(photo, 347, y, 146, 146)
    y += 169
  }
  text(member, 58)
  ctx.font = '500 34px Inter, sans-serif'
  ctx.fillText(owner.id, 420, y + 30)
  y += 78
  text(note, 42)
  const link = document.createElement('a')
  link.href = canvas.toDataURL('image/png')
  link.download = owner.id + '-card.png'
  link.click()
}
