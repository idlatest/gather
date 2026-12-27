import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

type Param = string | number | null
type Row = Record<string, unknown>

export interface Query {
  readonly dialect: 'postgres' | 'sqlite'
  all<R extends Row>(statement: string, params?: Param[]): Promise<R[]>
  run(statement: string, params?: Param[]): Promise<number>
}

export interface Database {
  transaction<T>(action: (sql: Query) => Promise<T>, write?: boolean): Promise<T>
  close(): Promise<void>
}

export async function openDatabase(url: string | undefined, path: string): Promise<Database> {
  if (url) {
    const { Pool } = await import('pg')
    const pool = new Pool({ connectionString: url, max: 10, connectionTimeoutMillis: 5000 })
    // Our static SQL uses '?' only as a value placeholder.
    const numberParams = (statement: string) => {
      let index = 0
      return statement.replace(/\?/g, () => '$' + ++index)
    }
    return {
      async transaction(action, write = false) {
        const client = await pool.connect()
        try {
          await client.query(write ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY')
          // Related writes (merges, scans, revocations and audit entries) cannot interleave
          // across API instances. Unique DB constraints additionally enforce one check-in.
          if (write) await client.query('SELECT pg_advisory_xact_lock(4826902)')
          const result = await action({
            dialect: 'postgres',
            async all<R extends Row>(statement: string, params: Param[] = []) {
              return (await client.query<R>(numberParams(statement), params)).rows
            },
            async run(statement, params = []) {
              return (await client.query(numberParams(statement), params)).rowCount ?? 0
            },
          })
          await client.query('COMMIT')
          return result
        } catch (error) {
          await client.query('ROLLBACK')
          throw error
        } finally {
          client.release()
        }
      },
      close: () => pool.end(),
    }
  }

  const { DatabaseSync } = await import('node:sqlite')
  if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true, mode: 0o700 })
  const db = new DatabaseSync(path)
  db.exec('PRAGMA busy_timeout=5000; PRAGMA foreign_keys=ON; PRAGMA journal_mode=WAL;')
  const sql: Query = {
    dialect: 'sqlite',
    async all<R extends Row>(statement: string, params: Param[] = []) {
      return db.prepare(statement).all(...params) as R[]
    },
    async run(statement, params = []) {
      return Number(db.prepare(statement).run(...params).changes)
    },
  }
  // The SQLite connection must stay exclusive across every await in a transaction.
  let queue = Promise.resolve()
  return {
    async transaction(action, write = false) {
      const previous = queue
      let unlock!: () => void
      queue = new Promise<void>((resolve) => {
        unlock = resolve
      })
      await previous
      try {
        db.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
        try {
          const value = await action(sql)
          db.exec('COMMIT')
          return value
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      } finally {
        unlock()
      }
    },
    async close() {
      await queue
      db.close()
    },
  }
}
