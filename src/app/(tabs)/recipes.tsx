import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useDeferredValue, useState } from 'react';
import { FlatList, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, EntryCardLink, Field, StorageStatus, entryStyles } from '../../components/EntryUI';
import { listRecipes } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { formatNumber } from '../../nutrition';

export default function Recipes() {
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => listRecipes(database, term), [term],
  ));

  return (
    <SafeAreaView style={entryStyles.screen} edges={['top']}>
      <FlatList
        style={entryStyles.screen}
        contentContainerStyle={entryStyles.content}
        keyboardShouldPersistTaps="handled"
        data={result.status === 'ready' ? result.data : []}
        keyExtractor={recipe => recipe.id}
        ListHeaderComponent={
          <View style={entryStyles.group}>
            <Text accessibilityRole="header" style={entryStyles.title}>Recipes</Text>
            {result.status !== 'unavailable' && (
              <>
                <Field label="Search recipes" value={search} onChangeText={setSearch} autoCorrect={false}
                  autoCapitalize="none" returnKeyType="search" />
                <Action label="New recipe" href="/recipes/new" />
              </>
            )}
          </View>
        }
        ListEmptyComponent={result.status === 'ready'
          ? <Text style={entryStyles.muted}>{term ? 'No recipes match your search.' : 'No recipes saved yet.'}</Text>
          : <StorageStatus status={result.status} retry={retry} />}
        renderItem={({ item }) => (
          <EntryCardLink href={{ pathname: '/recipes/[id]', params: { id: item.id } }}>
            <Text style={entryStyles.heading}>{item.name}</Text>
            <Text style={entryStyles.muted}>{formatNumber(item.servings)} {item.servings === 1 ? 'serving' : 'servings'}</Text>
          </EntryCardLink>
        )}
      />
    </SafeAreaView>
  );
}
