import type { SQLiteDatabase } from 'expo-sqlite';

import { runDatabaseOperation } from './operations';

type Targets = { calorie_cap_kcal: number; protein_min_g: number };
export type DailyGoals = Targets & { effective_date: string };

export function localDateKey(date = new Date()) {
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${date.getFullYear()}-${month}-${day}`;
}

export function readGoals(database: SQLiteDatabase, date: string) {
  return database.getFirstAsync<DailyGoals>(
    `SELECT effective_date, calorie_cap_kcal, protein_min_g
     FROM goal_history WHERE effective_date <= ? ORDER BY effective_date DESC LIMIT 1`,
    date,
  );
}

export function getGoals(database: SQLiteDatabase, date = localDateKey()) {
  return runDatabaseOperation(database, () => readGoals(database, date));
}

export function saveGoals(database: SQLiteDatabase, effectiveDate: string, changes: Partial<Targets>) {
  return runDatabaseOperation(database, async () => {
    const previous = await readGoals(database, effectiveDate);
    const calories = changes.calorie_cap_kcal ?? previous?.calorie_cap_kcal;
    const protein = changes.protein_min_g ?? previous?.protein_min_g;
    if (calories === undefined || protein === undefined ||
        !Number.isFinite(calories) || !Number.isFinite(protein) || calories <= 0 || protein <= 0) {
      throw new Error('Both targets must be positive and finite.');
    }
    await database.runAsync(
      `INSERT INTO goal_history (effective_date, calorie_cap_kcal, protein_min_g, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT (effective_date) DO UPDATE SET calorie_cap_kcal = excluded.calorie_cap_kcal,
         protein_min_g = excluded.protein_min_g, updated_at = excluded.updated_at`,
      effectiveDate, calories, protein, new Date().toISOString(),
    );
    return { effective_date: effectiveDate, calorie_cap_kcal: calories, protein_min_g: protein };
  });
}
