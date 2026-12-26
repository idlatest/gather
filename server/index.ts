import { createApp } from './app'

let setupCode: string | undefined
const app = await createApp({
  env: { ...process.env, GATHER_MODE: 'local', GATHER_DATA_DIR: '.data/development' },
  onSetup: (code) => {
    setupCode = code
  },
})
const host = process.env.API_HOST || '127.0.0.1'
const address = await app.listen({ host, port: Number(process.env.API_PORT || 3001) })
console.log('API listening at ' + address)
if (setupCode)
  console.log('Development setup link: http://127.0.0.1:5173/#setup=' + encodeURIComponent(setupCode))
for (const signal of ['SIGTERM', 'SIGINT']) process.once(signal, () => void app.close())
