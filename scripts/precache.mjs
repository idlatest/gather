// Run after Vite. Cover lazy routes, fonts and the QR camera decoder even if
// this station has never opened them while online.
import { createHash } from 'node:crypto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'

const root = process.argv[2] || 'dist/client'
const template = await readFile('public/sw.js', 'utf8')
const assets = (await readdir(root, { recursive: true, withFileTypes: true }))
  .filter((entry) => entry.isFile() && !entry.name.endsWith('.map'))
  .map((entry) => '/' + relative(root, join(entry.parentPath, entry.name)).split(sep).join('/'))
  .filter(
    (path) =>
      path.startsWith('/assets/') ||
      ['/gather.svg', '/gather-192.png', '/gather-512.png'].includes(path) ||
      path === '/manifest.webmanifest',
  )
  .sort()
if (!assets.some((url) => url.endsWith('.js'))) {
  throw new Error(`Missing Vite client assets under ${root}/assets`)
}

const hash = createHash('sha256')
  .update(template)
  .update(await readFile(join(root, 'index.html')))
for (const url of assets) hash.update(url).update(await readFile(join(root, url)))
const build = { version: hash.digest('hex').slice(0, 20), assets }
await writeFile(join(root, 'sw.js'), template.replace('/* BUILD */ null', JSON.stringify(build)))
console.log(`Prepared offline service worker for ${assets.length} assets.`)
