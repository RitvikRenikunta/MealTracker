import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback } from 'react';
import { Text, View } from 'react-native';

import { Action, EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { getGoals } from '../../db/goals';
import { useStorageQuery } from '../../db/useStorageQuery';
import { useLocalDay } from '../../hooks/useLocalDay';
import { formatNumber } from '../../nutrition';

const dateFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' });

export default function Today() {
  const day = useLocalDay();
  const { result, retry } = useStorageQuery(useCallback((database: SQLiteDatabase) => getGoals(database, day), [day]));
  const goals = result.status === 'ready' ? result.data : null;

  return (
    <EntryScreen safeTop>
      <View style={entryStyles.group}>
        <Text accessibilityRole="header" style={entryStyles.title}>Today</Text>
        <Text style={entryStyles.muted}>{dateFormat.format(new Date(`${day}T12:00:00`))}</Text>
      </View>
      {result.status !== 'ready' && <StorageStatus status={result.status} retry={retry} />}
      {result.status === 'ready' && (
        <View style={entryStyles.card}>
          <Text style={entryStyles.heading}>Daily targets</Text>
          {goals ? (
            <>
              <Text style={entryStyles.body}>{formatNumber(goals.calorie_cap_kcal)} kcal maximum</Text>
              <Text style={entryStyles.body}>{formatNumber(goals.protein_min_g)} g protein minimum</Text>
            </>
          ) : <Text style={entryStyles.body}>Set a calorie maximum and a protein minimum for the day.</Text>}
          <Action label={goals ? 'Settings' : 'Set daily targets'} href="/settings" />
        </View>
      )}
    </EntryScreen>
  );
}
