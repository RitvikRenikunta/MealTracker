import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback } from 'react';
import { Text, View } from 'react-native';

import { EntryCardLink, StorageStatus, entryStyles } from '../components/EntryUI';
import { useStorageQuery } from '../db/useStorageQuery';
import { listWorkouts, type Workout } from '../db/workouts';
import { formatDay } from '../meals/calendar';
import { formatNumber } from '../nutrition';

export function WorkoutCard({ workout, showDate = false }: { workout: Workout; showDate?: boolean }) {
  const calories = workout.calories_burned_kcal;
  return (
    <EntryCardLink href={{ pathname: '/workouts/[id]', params: { id: workout.id } }} hint="Edit or delete this workout">
      <Text style={entryStyles.label}>{workout.activity}</Text>
      {showDate && <Text style={entryStyles.muted}>{formatDay(workout.local_date)}</Text>}
      <Text style={entryStyles.body}>
        {formatNumber(workout.duration_minutes)} min
        {' · '}
        {calories === null ? 'Calories not entered' : `${formatNumber(calories)} kcal burned`}
      </Text>
    </EntryCardLink>
  );
}

export function WorkoutsForDay({ day }: { day: string }) {
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => listWorkouts(database, day), [day],
  ));
  if (result.status === 'error') {
    return (
      <View style={entryStyles.group}>
        <Text accessibilityRole="header" style={entryStyles.heading}>Workouts</Text>
        <StorageStatus status="error" retry={retry} />
      </View>
    );
  }
  if (result.status !== 'ready' || result.data.length === 0) return null;
  return (
    <View style={entryStyles.group}>
      <Text accessibilityRole="header" style={entryStyles.heading}>Workouts</Text>
      {result.data.map(workout => <WorkoutCard key={workout.id} workout={workout} />)}
    </View>
  );
}
