import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { useDatabase } from '../../db/databaseContext';
import { getRecipe } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { useLocalDay } from '../../hooks/useLocalDay';
import { MealEntryForm } from '../../meals/MealEntryForm';
import { isDayKey } from '../../meals/calendar';
import { snapshotRecipe } from '../../meals/nutrition';

export default function NewMeal() {
  const { recipeId, day, source } = useLocalSearchParams<{ recipeId?: string; day?: string; source?: string }>();
  const database = useDatabase();
  const today = useLocalDay();
  const logDay = isDayKey(day) ? day : today;
  const ateOut = source === 'ate_out';
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => !ateOut && typeof recipeId === 'string' ? getRecipe(database, recipeId) : Promise.resolve(null),
    [ateOut, recipeId],
  ));
  const recipe = result.status === 'ready' ? result.data : null;

  if (ateOut) {
    return (
      <>
        <Stack.Screen options={{ title: 'Ate out' }} />
        {database ? <MealEntryForm key="ate-out" ateOut day={logDay} /> :
          <EntryScreen><StorageStatus status="unavailable" /></EntryScreen>}
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Log meal' }} />
      {recipe ? (
        <MealEntryForm key={recipe.id} recipeId={recipe.id} day={logDay}
          snapshot={snapshotRecipe(recipe)} consumePreppedStock={source === 'prepped'} />
      ) : (
        <EntryScreen>
          {result.status === 'ready' ? <Text style={entryStyles.body}>This recipe couldn’t be found.</Text>
            : <StorageStatus status={result.status} retry={retry} />}
        </EntryScreen>
      )}
    </>
  );
}
