import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { getGroceryItem } from '../../db/groceryItems';
import { getPreppedMeal } from '../../db/preppedMeals';
import { getRecipeSummary } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { InventoryEditor, type InventoryEntry } from '../../inventory/InventoryEditor';

export default function InventoryEntryScreen() {
  const { section, id, recipeId } = useLocalSearchParams<{ section: string; id?: string; recipeId?: string }>();
  const validSection = section === 'groceries' || section === 'prepped';
  const fromRecipe = section === 'prepped' && !id && typeof recipeId === 'string' && !!recipeId;
  const { result, retry } = useStorageQuery(useCallback(
    async (database: SQLiteDatabase): Promise<InventoryEntry | null> => {
      if (!validSection) return null;
      if (section === 'groceries') {
        const item = id ? await getGroceryItem(database, id) : null;
        return id && !item ? null : { section, item };
      }
      if (fromRecipe) {
        const sourceRecipe = await getRecipeSummary(database, recipeId);
        return sourceRecipe ? { section, meal: null, sourceRecipe } : null;
      }
      const meal = id ? await getPreppedMeal(database, id) : null;
      return id && !meal ? null : { section, meal };
    },
    [fromRecipe, id, recipeId, section, validSection],
  ));
  const title = section === 'groceries'
    ? id ? 'Edit grocery item' : 'Add grocery item'
    : fromRecipe ? 'Create meal' : id ? 'Edit prepped meal' : 'Add prepped meal';

  return (
    <>
      <Stack.Screen options={{ title: validSection ? title : 'Inventory' }} />
      {result.status === 'ready' && result.data ? (
        <InventoryEditor key={`${section}:${id ?? ''}:${recipeId ?? ''}`} entry={result.data} />
      ) : (
        <EntryScreen>
          {!validSection || result.status === 'ready'
            ? <Text style={entryStyles.body}>
              {fromRecipe ? 'This recipe couldn’t be found.' : 'This inventory entry couldn’t be found.'}
            </Text>
            : <StorageStatus status={result.status} retry={retry} />}
        </EntryScreen>
      )}
    </>
  );
}
