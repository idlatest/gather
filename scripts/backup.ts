import { backupLocal, readPassphrase, reportFailure } from './local-archive'
try {
  const [output, ...extra] = process.argv.slice(2)
  if (!output || extra.length) throw Error('Usage — npm run backup -- /existing/folder/church.gather')
  await backupLocal(output, await readPassphrase(true))
  console.log('Encrypted local backup saved.')
} catch (error) {
  reportFailure(error)
}
