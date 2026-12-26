import { readPassphrase, reportFailure, restoreLocal } from './local-archive'
try {
  const [archive, destination, ...extra] = process.argv.slice(2)
  if (!archive || !destination || extra.length)
    throw Error('Usage — npm run restore -- /existing/folder/church.gather /new/directory')
  await restoreLocal(archive, destination, await readPassphrase(false))
  console.log(
    'Recovered and verified the local database and QR issuer key. The active workspace has not changed.',
  )
} catch (error) {
  reportFailure(error)
}
