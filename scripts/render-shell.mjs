// Pre-render only the public, data-free Start shell. Fastify serves it on the API origin.
import { Resvg } from '@resvg/resvg-js'
import { readFile, writeFile } from 'node:fs/promises'
import server from '../dist/server/server.js'
const response = await server.fetch(
  new Request('http://localhost/', { headers: { accept: 'text/html' } }),
)
const html = await response.text()
if (!response.ok || !html.includes('<script')) throw Error('Shell render failed: ' + html.slice(0, 400))
await writeFile('dist/client/index.html', html)
const logo = await readFile('public/gather.svg')
for (const width of [192, 512]) {
  const icon = new Resvg(logo, { fitTo: { mode: 'width', value: width } }).render()
  await writeFile('dist/client/gather-' + width + '.png', icon.asPng())
}
