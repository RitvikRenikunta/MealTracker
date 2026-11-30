import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { getMeal } from '../../db/meals';
import { useStorageQuery } from '../../db/useStorageQuery';
import { MealEntryForm } from '../../meals/MealEntryForm';

export default function EditMeal() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { result, retry } = useStorageQuery(useCallback((database: SQLiteDatabase) => getMeal(database, id), [id]));
  const meal = result.status === 'ready' ? result.data : null;

  return (
    <>
      <Stack.Screen options={{ title: 'Edit meal' }} />
      {meal ? <MealEntryForm key={meal.id} meal={meal} snapshot={meal.snapshot} /> : (
        <EntryScreen>
          {result.status === 'ready' ? <Text style={entryStyles.body}>This meal entry couldn’t be found.</Text>
            : <StorageStatus status={result.status} retry={retry} />}
        </EntryScreen>
      )}
    </>
  );
}
