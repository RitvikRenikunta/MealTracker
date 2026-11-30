import type { SQLiteDatabase } from 'expo-sqlite';

const pendingOperations = new WeakMap<SQLiteDatabase, Promise<unknown>>();

// All repository reads and writes share the queue so a read cannot join a write transaction.
export function runDatabaseOperation<T>(database: SQLiteDatabase, operation: () => Promise<T>) {
  const pending = pendingOperations.get(database) ?? Promise.resolve();
  const result = pending.then(operation);
  pendingOperations.set(database, result.catch(() => undefined));
  return result;
}
