import type { SQLiteDatabase } from 'expo-sqlite';
import { Link, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useDeferredValue, useState } from 'react';
import { Pressable, SectionList, Text, View } from 'react-native';

import { Action, Field, StorageStatus, entryStyles } from '../../components/EntryUI';
import { listRecentRecipes } from '../../db/meals';
import { listRecipes } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { useLocalDay } from '../../hooks/useLocalDay';
import { formatDay, isDayKey } from '../../meals/calendar';

export default function PickRecipe() {
  const { day: requestedDay } = useLocalSearchParams<{ day?: string }>();
  const today = useLocalDay();
  const day = isDayKey(requestedDay) ? requestedDay : today;
  const [search, setSearch] = useState('');
  const term = useDeferredValue(search.trim());
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => Promise.all([listRecipes(database, term), term ? [] : listRecentRecipes(database)]),
    [term],
  ));
  const [recipes, recent] = result.status === 'ready' ? result.data : [[], []];
  const sections = [
    { title: 'Recently logged', data: recent },
    { title: term ? 'Search results' : 'All recipes', data: recipes },
  ].filter(section => section.data.length > 0);

  return (
    <>
      <Stack.Screen options={{ title: 'Choose a recipe' }} />
      <SectionList
        style={entryStyles.screen}
        contentContainerStyle={entryStyles.content}
        keyboardShouldPersistTaps="handled"
        stickySectionHeadersEnabled={false}
        sections={sections}
        keyExtractor={recipe => recipe.id}
        ListHeaderComponent={
          <View style={entryStyles.group}>
            <Text style={entryStyles.muted}>{formatDay(day)}</Text>
            {result.status !== 'unavailable' && (
              <Field label="Search recipes" value={search} onChangeText={setSearch}
                autoCapitalize="none" autoCorrect={false} returnKeyType="search" />
            )}
          </View>
        }
        ListEmptyComponent={result.status !== 'ready' ? <StorageStatus status={result.status} retry={retry} /> : (
          <View style={entryStyles.group}>
            <Text style={entryStyles.muted}>{term ? 'No recipes match your search.' : 'Save a recipe before logging a meal.'}</Text>
            {!term && <Action label="Open recipes" href="/recipes" tone="secondary" />}
          </View>
        )}
        renderSectionHeader={({ section }) => (
          <Text accessibilityRole="header" style={entryStyles.heading}>{section.title}</Text>
        )}
        renderItem={({ item }) => (
          <Link href={{ pathname: '/meals/new', params: { recipeId: item.id, day } }} asChild replace>
            <Pressable accessibilityRole="link" style={({ pressed }) => [entryStyles.card, pressed && entryStyles.disabled]}>
              <Text style={entryStyles.label}>{item.name}</Text>
            </Pressable>
          </Link>
        )}
      />
    </>
  );
}
