import type { SQLiteDatabase } from 'expo-sqlite';
import { createContext, useContext } from 'react';

export const DatabaseContext = createContext<SQLiteDatabase | null>(null);

export function useDatabase() {
  return useContext(DatabaseContext);
}
