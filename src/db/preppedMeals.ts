import type { SQLiteDatabase } from 'expo-sqlite';

import { runDatabaseOperation } from './operations';

export type PreppedMeal = {
  id: string;
  name: string;
  servings_on_hand: number;
  recipe_id: string | null;
  recipe_name: string | null;
  created_at: string;
  updated_at: string;
};

export type PreppedMealInput = Pick<PreppedMeal, 'name' | 'servings_on_hand'>
  & Partial<Pick<PreppedMeal, 'recipe_id'>>;

const selectPreppedMeals = `
  SELECT prepped_meals.*, recipes.name AS recipe_name
  FROM prepped_meals LEFT JOIN recipes ON recipes.id = prepped_meals.recipe_id
`;

export function listPreppedMeals(database: SQLiteDatabase) {
  return runDatabaseOperation(database, () => database.getAllAsync<PreppedMeal>(
    `${selectPreppedMeals}
     ORDER BY (prepped_meals.servings_on_hand > 0) DESC, prepped_meals.name COLLATE NOCASE, prepped_meals.id`,
  ));
}

export function getPreppedMeal(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.getFirstAsync<PreppedMeal>(
    `${selectPreppedMeals} WHERE prepped_meals.id = ?`, id,
  ));
}

export function savePreppedMeal(database: SQLiteDatabase, meal: PreppedMealInput, id?: string) {
  return runDatabaseOperation(database, async () => {
    const name = meal.name.trim();
    if (!name) throw new Error('Prepped meal name is required.');
    if (!Number.isFinite(meal.servings_on_hand) || meal.servings_on_hand < 0) {
      throw new Error('Servings on hand must be a finite number zero or greater.');
    }

    const now = new Date().toISOString();
    const values = [name, meal.servings_on_hand, meal.recipe_id ?? null];
    if (id !== undefined) {
      const result = await database.runAsync(
        `UPDATE prepped_meals SET name = ?, servings_on_hand = ?, recipe_id = ?, updated_at = ?
         WHERE id = ?`,
        ...values, now, id,
      );
      if (!result.changes) throw new Error('Prepped meal no longer exists.');
      return id;
    }

    const mealRow = await database.getFirstAsync<{ id: string }>(
      `INSERT INTO prepped_meals (id, name, servings_on_hand, recipe_id, created_at, updated_at)
       VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?) RETURNING id`,
      ...values, now, now,
    );
    if (!mealRow) throw new Error('Prepped meal could not be saved.');
    return mealRow.id;
  });
}

export function deletePreppedMeal(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.runAsync('DELETE FROM prepped_meals WHERE id = ?', id));
}
