import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useCallback } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { useStorageQuery } from '../../db/useStorageQuery';
import { getWorkout } from '../../db/workouts';
import { WorkoutForm } from '../../workouts/WorkoutForm';

export default function EditWorkout() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { result, retry } = useStorageQuery(useCallback((database: SQLiteDatabase) => getWorkout(database, id), [id]));
  const workout = result.status === 'ready' ? result.data : null;
  return (
    <>
      <Stack.Screen options={{ title: 'Edit workout' }} />
      {workout ? <WorkoutForm key={workout.id} initialDay={workout.local_date} workout={workout} /> : (
        <EntryScreen>
          {result.status === 'ready' ? <Text style={entryStyles.body}>This workout couldn’t be found.</Text>
            : <StorageStatus status={result.status} retry={retry} />}
        </EntryScreen>
      )}
    </>
  );
}
