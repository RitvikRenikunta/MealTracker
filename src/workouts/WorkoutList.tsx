import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback } from 'react';
import { Text, View } from 'react-native';

import { EntryCardLink, StorageStatus, entryStyles } from '../components/EntryUI';
import { useStorageQuery } from '../db/useStorageQuery';
import { listWorkouts, type Workout } from '../db/workouts';
import { formatDay, formatTime } from '../meals/calendar';
import { formatNumber } from '../nutrition';

export function WorkoutCard({ workout, showDate = false }: { workout: Workout; showDate?: boolean }) {
  const calories = workout.calories_burned_kcal;
  return (
    <EntryCardLink href={{ pathname: '/workouts/[id]', params: { id: workout.id } }} hint="Edit or delete this workout">
      <Text style={entryStyles.label}>{workout.activity}</Text>
      <Text style={entryStyles.muted}>
        {showDate ? `${formatDay(workout.local_date)} · ` : ''}
        {formatTime(workout.local_time)}
      </Text>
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
  return (
    <View style={entryStyles.group}>
      <Text accessibilityRole="header" style={entryStyles.subheading}>Workouts</Text>
      {result.status === 'ready' ? (
        result.data.length ? result.data.map(workout => <WorkoutCard key={workout.id} workout={workout} />)
          : <Text style={entryStyles.muted}>No workouts logged for this day.</Text>
      ) : <StorageStatus status={result.status} retry={retry} />}
    </View>
  );
}
