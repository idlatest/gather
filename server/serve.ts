import fastifyStatic from '@fastify/static'
import { resolve } from 'node:path'
import { createApp } from './app'
import { runtimeMode } from './config'
import { spawn } from 'node:child_process'

let code: string | undefined
const app = await createApp({
  onSetup: (value) => {
    code = value
  },
})
await app.register(fastifyStatic, { root: resolve('dist/client'), wildcard: false })
const mode = runtimeMode(process.env)
try {
  const location = await app.listen({
    port: Number(process.env.PORT || (mode === 'local' ? 3100 : 3000)),
    host: process.env.API_HOST || '127.0.0.1',
  })
  console.log('Gather ' + mode + ' is listening on ' + location)
  if (mode === 'demo') console.log('Fictional records only. Do not enter personal data in this demo.')
  if (code)
    console.log(
      'Create the first administrator using this private link. It stops working after setup.\n' +
        location +
        '/#setup=' +
        encodeURIComponent(code) +
        '\nSetup code: ' +
        code,
    )
  if (mode === 'local' && process.argv.includes('--open') && process.platform === 'darwin') {
    const child = spawn('open', [location + (code ? '/#setup=' + encodeURIComponent(code) : '')], {
      stdio: 'ignore',
    })
    child.on('error', () => console.warn('Open the link in your browser.'))
  }
  for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close())
} catch (error) {
  await app.close()
  throw error
}
