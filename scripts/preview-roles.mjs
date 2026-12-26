// Build a portable, read-only leadership walkthrough from the actual role-limited UI.
// Deliberately ignore all deployment configuration and use an isolated demonstration database.
import 'fake-indexeddb/auto'
import { readFile, readdir, writeFile } from 'node:fs/promises'
import { JSDOM } from 'jsdom'
import { createApp } from '../server/app.ts'
import { createElement } from 'react'
const app = await createApp({ sqlitePath: ':memory:', env: { NODE_ENV: 'test', GATHER_MODE: 'demo' } })
const { window } = new JSDOM('<!doctype html><html><body></body></html>', {
  url: 'http://localhost/',
  pretendToBeVisual: true,
})
Object.assign(globalThis, { window })
for (const name of [
  'document',
  'location',
  'navigator',
  'HTMLElement',
  'HTMLInputElement',
  'HTMLTextAreaElement',
  'Node',
  'EventTarget',
  'Element',
  'ShadowRoot',
  'NodeFilter',
  'MutationObserver',
  'CustomEvent',
  'FormData',
  'getComputedStyle',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'sessionStorage',
]) {
  Object.defineProperty(globalThis, name, { value: window[name], configurable: true })
}
const { render, cleanup, screen } = await import('@testing-library/react')
const { ChurchApp } = await import('../src/ChurchApp.tsx')
const views = [
  ['admin', 'Administrator', 'overview', 'Attendance trends'],
  ['attendance', 'Attendance officer', 'attendance', 'QR scanner'],
  ['pastor', 'Pastor', 'follow-up/review', 'For review'],
  ['leader', 'Department leader', 'reports', 'Member participation'],
  ['care', 'Follow-up officer', 'follow-up', 'Overdue'],
  ['member', 'Member', 'my-profile', 'Membership card'],
  ['admin', 'Engagement', 'reports/engagement', 'Sunday participation'],
  ['admin', 'Retention', 'reports/retention', 'Return visits'],
  ['admin', 'Welcome queue', 'follow-up/welcome', 'Welcome queue'],
  ['pastor', 'Escalations', 'follow-up/escalated', 'Awaiting review'],
  ['pastor', 'Intelligence', 'reports/intelligence', 'Sunday attendance forecast'],
  ['admin', 'Messages', 'messages', 'Rehearsal only'],
  ['pastor', 'Leadership', 'reports/leadership', 'Suggested actions'],
]
const pages = []
try {
  for (const [username, label, hash, ready] of views) {
    const login = await app.inject({
      url: '/api/login',
      method: 'POST',
      payload: { username, password: 'demo-church' },
    })
    if (login.statusCode !== 200) throw Error('Demo login failed')
    const cookies = { church_session: login.cookies[0].value }
    globalThis.fetch = async (url) => {
      const messages = hash === 'messages' && url === '/api/messages'
      const leadership = hash === 'reports/leadership' && url === '/api/reports/leadership'
      const intelligence = hash === 'reports/intelligence' && url === '/api/reports/intelligence'
      if (url !== '/api/bootstrap' && !leadership && !intelligence && !messages)
        throw Error('Only demo snapshots are allowed')
      const response = await app.inject({ url, cookies })
      if (
        response.statusCode !== 200 ||
        (leadership
          ? !response.json().reports?.length
          : intelligence
            ? !response.json().forecast
            : messages
              ? response.json().enabled !== false
              : !response.json().demo)
      )
        throw Error('Expected only fictional data')
      return new Response(response.body, { status: response.statusCode })
    }
    window.history.replaceState(null, '', '/#' + hash)
    const { container } = render(createElement(ChurchApp))
    await screen.findAllByText(ready, { exact: false }, { timeout: 5000 })
    const snapshot = container.querySelector('.workspace').cloneNode(true)
    for (const select of snapshot.querySelectorAll('select')) {
      const original =
        container.querySelectorAll('select')[[...snapshot.querySelectorAll('select')].indexOf(select)]
      for (const option of select.options)
        option.toggleAttribute('selected', option.value === original.value)
    }
    for (const input of snapshot.querySelectorAll('input')) {
      const original =
        container.querySelectorAll('input')[[...snapshot.querySelectorAll('input')].indexOf(input)]
      if (input.type === 'date' || input.type === 'time') input.setAttribute('value', original.value)
    }
    if (snapshot.querySelector('script') || snapshot.innerHTML.includes('qrHash'))
      throw Error('Unexpected snapshot data')
    pages.push({ label, html: snapshot.outerHTML })
    cleanup()
  }
} finally {
  cleanup()
  window.close()
  await app.close()
}
const dir = 'dist/client/assets/'
const assets = await readdir(dir)
const font = await readFile(dir + assets.find((n) => n.endsWith('.woff2')))
const css = (
  await readFile(dir + assets.find((n) => n.startsWith('app-') && n.endsWith('.css')), 'utf8')
).replace(/\/assets\/[^)"']+\.woff2/g, 'data:font/woff2;base64,' + font.toString('base64'))
const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gather · Role walkthrough</title>
<style>
*{box-sizing:border-box}body{margin:0;height:100dvh;display:flex;flex-direction:column;font:14px system-ui;background:#f5f8f7;color:#17342f}
header{padding:11px 20px;display:flex;align-items:center;gap:15px;flex-wrap:wrap;background:white;border-bottom:1px solid #dce6e3}
strong{letter-spacing:-.025em;font-size:15px}span{font-size:12px;color:#6c7874}nav{display:flex;gap:4px;margin-left:auto;overflow:auto}
button{padding:8px 11px;border:0;font:500 12px system-ui;border-radius:7px;background:transparent;color:inherit;cursor:pointer;white-space:nowrap}
button[aria-pressed=true]{background:#d7eee6;color:#12543f}button:hover{background:#eff5f2}iframe{width:100%;flex:1;border:0}
@media(max-width:1160px){nav{margin:0;width:100%}header{gap:8px;padding:8px 12px}}
</style></head><body>
<header><strong>Gather · Role walkthrough</strong><span>Read-only screens with fictional data</span><nav aria-label="Choose a screen"></nav></header>
<iframe title="Sample workspace" sandbox></iframe>
<template id="style"><style>${css}
button,select,.btn,input{cursor:default!important;pointer-events:none!important}
.workspace{pointer-events:none}
</style></template>
${pages.map((page) => '<template data-label="' + page.label + '">' + page.html + '</template>').join('')}
<script>
const nav=document.querySelector('nav'),frame=document.querySelector('iframe')
for(const page of document.querySelectorAll('template[data-label]')){
 const tab=document.createElement('button')
 tab.textContent=page.dataset.label
 tab.onclick=()=>{
 for(const t of nav.children)t.setAttribute('aria-pressed',String(t===tab))
 frame.srcdoc='<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+document.getElementById('style').innerHTML+'</head><body>'+page.innerHTML+'</body></html>'
 frame.title=page.dataset.label+' sample workspace'
 }
 nav.append(tab)
}
nav.firstElementChild.click()
</script></body></html>`
await writeFile('docs/role-walkthrough.html', html)
console.log('Generated ' + pages.length + ' fictional role previews in docs/role-walkthrough.html')
