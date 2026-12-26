export const acceptedFiles = 'image/jpeg,image/png,image/webp'
export type Artwork = { pixels: string; preview: string }
const edge = 192

export async function prepareImage(file: File, kind: 'logo' | 'photo'): Promise<Artwork> {
  if (!acceptedFiles.split(',').includes(file.type)) throw Error('Choose a JPEG, PNG or WebP image.')
  if (file.size > 8 * 1024 * 1024) throw Error('Choose an image under 8 MB.')
  const image = await createImageBitmap(file).catch(() => {
    throw Error('Could not read the image. Try another file.')
  })
  try {
    const canvas = document.createElement('canvas')
    canvas.width = canvas.height = edge
    const ctx = canvas.getContext('2d', { willReadFrequently: true })
    if (!ctx) throw Error('This browser cannot prepare images.')
    const scale = edge / (kind === 'logo' ? Math.max : Math.min)(image.width, image.height)
    const width = image.width * scale,
      height = image.height * scale
    ctx.imageSmoothingQuality = 'high'
    ctx.drawImage(image, (edge - width) / 2, (edge - height) / 2, width, height)
    const rgba = ctx.getImageData(0, 0, edge, edge).data
    let binary = ''
    for (let offset = 0; offset < rgba.length; offset += 8192) {
      binary += String.fromCharCode(...rgba.subarray(offset, offset + 8192))
    }
    return { pixels: btoa(binary), preview: canvas.toDataURL('image/png') }
  } finally {
    image.close()
  }
}
