import type { SQLiteDatabase } from 'expo-sqlite';

import { isDayKey, isTimeKey } from '../meals/calendar';
import { runDatabaseOperation } from './operations';

type WorkoutInput = {
  local_date: string;
  local_time: string;
  activity: string;
  duration_minutes: number;
  calories_burned_kcal: number | null;
};

export type Workout = WorkoutInput & { id: string; created_at: string; updated_at: string };

export function listWorkouts(database: SQLiteDatabase, day?: string) {
  return runDatabaseOperation(database, () => database.getAllAsync<Workout>(
    `SELECT * FROM workouts ${day === undefined ? '' : 'WHERE local_date = ?'}
     ORDER BY ${day === undefined ? 'local_date DESC' : 'local_time ASC'}, created_at DESC, id DESC`,
    ...(day === undefined ? [] : [day]),
  ));
}

export function listWorkoutDays(database: SQLiteDatabase, month: string) {
  return runDatabaseOperation(database, async () => {
    const rows = await database.getAllAsync<{ local_date: string }>(
      'SELECT DISTINCT local_date FROM workouts WHERE local_date BETWEEN ? AND ? ORDER BY local_date',
      `${month}-01`, `${month}-31`,
    );
    return rows.map(row => row.local_date);
  });
}

export function getWorkout(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.getFirstAsync<Workout>('SELECT * FROM workouts WHERE id = ?', id));
}

export function saveWorkout(database: SQLiteDatabase, input: WorkoutInput, id?: string) {
  return runDatabaseOperation(database, async () => {
    const activity = input.activity.trim();
    const { local_date: day, local_time: time, duration_minutes: duration, calories_burned_kcal: calories } = input;
    if (!isDayKey(day)) throw new Error('A valid workout date is required.');
    if (!isTimeKey(time)) throw new Error('A valid workout time is required.');
    if (!activity) throw new Error('A workout activity is required.');
    if (!Number.isFinite(duration) || duration <= 0) throw new Error('Workout duration must be greater than zero.');
    if (calories !== null && (!Number.isFinite(calories) || calories < 0)) {
      throw new Error('Calories burned must be zero or more.');
    }

    const now = new Date().toISOString();
    if (id !== undefined) {
      const result = await database.runAsync(
        `UPDATE workouts SET local_date = ?, local_time = ?, activity = ?, duration_minutes = ?,
           calories_burned_kcal = ?, updated_at = ?
         WHERE id = ?`,
        day, time, activity, duration, calories, now, id,
      );
      if (!result.changes) throw new Error('Workout no longer exists.');
      return id;
    }

    const workout = await database.getFirstAsync<{ id: string }>(
      `INSERT INTO workouts (id, local_date, local_time, activity, duration_minutes, calories_burned_kcal, created_at, updated_at)
       VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      day, time, activity, duration, calories, now, now,
    );
    if (!workout) throw new Error('Workout could not be saved.');
    return workout.id;
  });
}

export function deleteWorkout(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.runAsync('DELETE FROM workouts WHERE id = ?', id));
}
