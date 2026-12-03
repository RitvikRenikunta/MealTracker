import { Stack } from 'expo-router';

import { EntryScreen, StorageStatus } from '../../components/EntryUI';
import { useDatabase } from '../../db/databaseContext';
import { useLocalDay } from '../../hooks/useLocalDay';
import { WorkoutForm } from '../../workouts/WorkoutForm';

export default function NewWorkout() {
  const database = useDatabase();
  const today = useLocalDay();
  return (
    <>
      <Stack.Screen options={{ title: 'Log workout' }} />
      {database ? <WorkoutForm initialDay={today} /> : <EntryScreen><StorageStatus status="unavailable" /></EntryScreen>}
    </>
  );
}
