import { passwordHash } from './identity'

if (process.stdin.isTTY) throw new Error('Pipe the password on stdin')
let input = ''
process.stdin.setEncoding('utf8')
for await (const chunk of process.stdin) input += chunk
const password = input.replace(/\r?\n$/, '')
if (password.length < 12 || password.length > 256) throw new Error('Use 12–256 characters')
console.log(await passwordHash(password))
