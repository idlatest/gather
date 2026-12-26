#!/bin/zsh
# Start a private local church workspace on this computer.
cd -- "${0:a:h}" || exit 1
export NVM_DIR="${NVM_DIR:-$HOME/.nvm}"
if [[ -s "$NVM_DIR/nvm.sh" ]]; then
  source "$NVM_DIR/nvm.sh"
fi
if ! command -v npm >/dev/null; then
  print -u2 'Install Node.js 24.15 or newer with npm, then reopen this launcher.'
  exit 1
fi
if [[ ! -d node_modules || package-lock.json -nt node_modules/.package-lock.json ]]; then
  npm ci || exit 1
fi
if [[ ! -f dist/client/index.html || ! -f dist/client/sw.js || -n "$(find src shared public scripts -type f -newer dist/client/sw.js -print -quit)" ]]; then
  npm run build || exit 1
fi
export API_HOST=127.0.0.1 PORT=3100 GATHER_MODE=local
print 'Keep this window open while using Gather. Press Control-C to stop.'
exec npm start -- --open
