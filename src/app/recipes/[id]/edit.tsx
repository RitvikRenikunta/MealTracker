import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../../components/EntryUI';
import { getRecipe } from '../../../db/recipes';
import { useStorageQuery } from '../../../db/useStorageQuery';
import { RecipeEditor } from '../../../recipes/RecipeEditor';

export default function EditRecipe() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { result, retry } = useStorageQuery(useCallback((database: SQLiteDatabase) => getRecipe(database, id), [id]));

  return (
    <>
      <Stack.Screen options={{ title: 'Edit recipe' }} />
      {result.status === 'ready' && result.data ? <RecipeEditor key={id} initial={result.data} /> : (
        <EntryScreen>
          {result.status === 'ready'
            ? <Text style={entryStyles.body}>This recipe couldn’t be found.</Text>
            : <StorageStatus status={result.status} retry={retry} />}
        </EntryScreen>
      )}
    </>
  );
}
