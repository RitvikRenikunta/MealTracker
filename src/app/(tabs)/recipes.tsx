import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useDeferredValue, useState } from 'react';
import { FlatList, Text, View } from 'react-native';

import { Action, EntryCardLink, Field, StorageStatus, entryStyles } from '../../components/EntryUI';
import { MealStatus } from '../../components/MealStatus';
import { loadRecipeGroceryStock } from '../../db/groceryStock';
import { listRecipes } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { createGroceryChecker } from '../../meals/stock';
import { formatNumber } from '../../nutrition';

export default function Recipes() {
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => listRecipes(database, term), [term],
  ));
  const stock = useStorageQuery(loadRecipeGroceryStock);
  const inventory = stock.result.status === 'ready' ? stock.result.data : null;
  const checkGroceries = inventory ? createGroceryChecker(inventory.groceries) : null;

  return (
    <View style={entryStyles.screen}>
      <FlatList
        style={entryStyles.screen}
        contentContainerStyle={entryStyles.content}
        keyboardShouldPersistTaps="handled"
        data={result.status === 'ready' ? result.data : []}
        keyExtractor={recipe => recipe.id}
        extraData={inventory}
        ListHeaderComponent={
          <View style={entryStyles.group}>
            <Text accessibilityRole="header" style={entryStyles.title}>Recipes</Text>
            {result.status !== 'unavailable' && (
              <>
                <Field label="Search recipes" value={search} onChangeText={setSearch} autoCorrect={false}
                  autoCapitalize="none" returnKeyType="search" />
                <Action label="New recipe" href="/recipes/new" />
                {stock.result.status === 'error' && <StorageStatus status="error" retry={stock.retry} />}
              </>
            )}
          </View>
        }
        ListEmptyComponent={result.status === 'ready'
          ? <Text style={entryStyles.muted}>{term ? 'No recipes match your search.' : 'No recipes saved yet.'}</Text>
          : <StorageStatus status={result.status} retry={retry} />}
        renderItem={({ item }) => {
          const availability = checkGroceries?.(inventory?.ingredients.get(item.id) ?? []);
          const status = availability?.status;
          return (
            <EntryCardLink href={{ pathname: '/recipes/[id]', params: { id: item.id } }}>
              <Text style={entryStyles.heading}>{item.name}</Text>
              <Text style={entryStyles.muted}>{formatNumber(item.servings)} {item.servings === 1 ? 'serving' : 'servings'}</Text>
              {status && <MealStatus tone={status === 'cook' ? 'ready' : 'warning'}
                label={status === 'cook' ? (availability?.optionalIssues ? 'Required ingredients available' : 'Can make full batch') :
                  status === 'check' ? 'Check ingredients' : 'Missing ingredients'} />}
            </EntryCardLink>
          );
        }}
      />
    </View>
  );
}
