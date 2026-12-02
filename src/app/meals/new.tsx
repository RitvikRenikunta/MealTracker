import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { getRecipe } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { useLocalDay } from '../../hooks/useLocalDay';
import { MealEntryForm } from '../../meals/MealEntryForm';
import { isDayKey } from '../../meals/calendar';
import { snapshotRecipe } from '../../meals/nutrition';

export default function NewMeal() {
  const { recipeId, day, source } = useLocalSearchParams<{ recipeId?: string; day?: string; source?: string }>();
  const today = useLocalDay();
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => typeof recipeId === 'string' ? getRecipe(database, recipeId) : Promise.resolve(null),
    [recipeId],
  ));
  const recipe = result.status === 'ready' ? result.data : null;

  return (
    <>
      <Stack.Screen options={{ title: 'Log meal' }} />
      {recipe ? (
        <MealEntryForm key={recipe.id} recipeId={recipe.id} day={isDayKey(day) ? day : today}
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
