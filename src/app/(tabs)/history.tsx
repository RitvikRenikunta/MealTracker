import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback, useState } from 'react';
import { Text } from 'react-native';

import { EntryScreen, StorageStatus, entryStyles } from '../../components/EntryUI';
import { listMealDays } from '../../db/meals';
import { useStorageQuery } from '../../db/useStorageQuery';
import { listWorkoutDays } from '../../db/workouts';
import { useLocalDay } from '../../hooks/useLocalDay';
import { MealDay } from '../../meals/MealDay';
import { MonthCalendar } from '../../meals/MonthCalendar';
import { formatDay } from '../../meals/calendar';
import { WorkoutsForDay } from '../../workouts/WorkoutList';

export default function History() {
  const today = useLocalDay();
  const [selection, setSelection] = useState<string | null>(null);
  const day = selection ?? today;
  const month = day.slice(0, 7);
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => listMealDays(database, month), [month],
  ));
  const workoutDays = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => listWorkoutDays(database, month), [month],
  ));

  return (
    <EntryScreen>
      <Text accessibilityRole="header" style={entryStyles.title}>History</Text>
      {result.status === 'unavailable' ? <StorageStatus status="unavailable" /> : (
        <>
          <MonthCalendar month={month} selectedDay={day} today={today}
            markedDays={result.status === 'ready' ? result.data : undefined}
            workoutDays={workoutDays.result.status === 'ready' ? workoutDays.result.data : undefined}
            onMonthChange={next => setSelection(today.startsWith(next) ? today : `${next}-01`)}
            onDaySelect={setSelection} />
          {result.status === 'error' && <StorageStatus status={result.status} retry={retry} />}
          {workoutDays.result.status === 'error' && <StorageStatus status="error" retry={workoutDays.retry} />}
          <Text accessibilityRole="header" style={entryStyles.heading}>{formatDay(day)}</Text>
          <MealDay day={day} />
          <WorkoutsForDay day={day} />
        </>
      )}
    </EntryScreen>
  );
}
