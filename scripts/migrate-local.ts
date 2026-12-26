import { migrateLocal, MigrationError } from './migrate-source'

try {
  if (process.argv.length !== 2) throw new MigrationError('Use npm run migrate:local with no arguments.')
  await migrateLocal(process.env)
  console.log('Transfer committed. Verify the hosted workspace before opening check-in.')
} catch (error) {
  // Driver errors can contain connection details, SQL values or member records.
  console.error(
    error instanceof MigrationError
      ? error.message
      : 'Transfer failed. Check both databases before retrying.',
  )
  process.exitCode = 1
}
