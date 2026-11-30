import type { SQLiteDatabase } from 'expo-sqlite';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';

import { useDatabase } from './databaseContext';

type QueryState<T> =
  | { status: 'loading' | 'error' | 'unavailable' }
  | { status: 'ready'; data: T };

type Query<T> = (database: SQLiteDatabase) => Promise<T>;

export function useStorageQuery<T>(query: Query<T>) {
  const database = useDatabase();
  const [response, setResponse] = useState<{ query: Query<T>; attempt: number; result: QueryState<T> }>();
  const [attempt, setAttempt] = useState(0);

  useFocusEffect(useCallback(() => {
    if (!database) return;
    let active = true;
    void query(database).then(
      data => { if (active) setResponse({ query, attempt, result: { status: 'ready', data } }); },
      () => { if (active) setResponse({ query, attempt, result: { status: 'error' } }); },
    );
    return () => { active = false; };
  }, [attempt, database, query]));

  let result: QueryState<T> = { status: 'loading' };
  if (!database) result = { status: 'unavailable' };
  else if (response?.query === query && response.attempt === attempt) result = response.result;
  return { result, retry: () => setAttempt(value => value + 1) };
}
