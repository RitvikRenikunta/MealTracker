import type { SQLiteDatabase } from 'expo-sqlite';

import { createGroceryPlanner } from '../meals/stock';
import { readGroceryItems } from './groceryItems';
import { readStockIngredients } from './groceryStock';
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

export class RecipeStockWarning extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super('Check ingredients before creating this meal.');
    this.issues = issues;
  }
}

async function insertPreppedMeal(database: SQLiteDatabase, name: string, servings: number, recipeId: string | null, now: string) {
  const row = await database.getFirstAsync<{ id: string }>(
    `INSERT INTO prepped_meals (id, name, servings_on_hand, recipe_id, created_at, updated_at)
     VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?) RETURNING id`,
    name, servings, recipeId, now, now,
  );
  if (!row) throw new Error('Prepped meal could not be saved.');
  return row.id;
}

export function createPreppedMealFromRecipe(
  database: SQLiteDatabase, recipeId: string, name: string, servings: number, allowStockShortage = false,
) {
  return runDatabaseOperation(database, async () => {
    const dishName = name.trim();
    if (!dishName || !Number.isFinite(servings) || servings <= 0) throw new Error('A name and positive servings are required.');
    let id: string | undefined;
    let hasOptionalShortage = false;
    await database.withTransactionAsync(async () => {
      const recipe = await database.getFirstAsync<{ servings: number }>('SELECT servings FROM recipes WHERE id = ?', recipeId);
      if (!recipe) throw new Error('Recipe no longer exists.');
      const ingredients = await readStockIngredients(database, recipeId);
      const groceries = await readGroceryItems(database);
      const { availability, balances } = createGroceryPlanner(groceries)(ingredients.get(recipeId) ?? [], servings / recipe.servings);
      if (!allowStockShortage && 'issues' in availability) {
        throw new RecipeStockWarning(availability.issues.map(issue => issue.message));
      }
      hasOptionalShortage = !allowStockShortage && Boolean(availability.optionalIssues?.length);
      const now = new Date().toISOString();
      for (const { item, remaining } of balances) {
        await database.runAsync('UPDATE grocery_items SET quantity = ?, updated_at = ? WHERE id = ?', remaining, now, item.id);
      }
      id = await insertPreppedMeal(database, dishName, servings, recipeId, now);
    });
    if (!id) throw new Error('Prepped meal could not be saved.');
    return { id, hasOptionalShortage };
  });
}

const selectPreppedMeals = `
  SELECT prepped_meals.*, recipes.name AS recipe_name
  FROM prepped_meals LEFT JOIN recipes ON recipes.id = prepped_meals.recipe_id
`;

export function listPreppedMeals(database: SQLiteDatabase) {
  return runDatabaseOperation(database, () => database.getAllAsync<PreppedMeal>(
    `${selectPreppedMeals}
     ORDER BY prepped_meals.name COLLATE NOCASE, prepped_meals.id`,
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
    if (id === undefined && meal.servings_on_hand === 0) throw new Error('New servings on hand must be greater than zero.');

    const now = new Date().toISOString();
    const values = [name, meal.servings_on_hand, meal.recipe_id ?? null] as const;
    if (id !== undefined) {
      const result = await database.runAsync(
        `UPDATE prepped_meals SET name = ?, servings_on_hand = ?, recipe_id = ?, updated_at = ?
         WHERE id = ?`,
        ...values, now, id,
      );
      if (!result.changes) throw new Error('Prepped meal no longer exists.');
      return id;
    }

    return insertPreppedMeal(database, ...values, now);
  });
}

export function deletePreppedMeal(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.runAsync('DELETE FROM prepped_meals WHERE id = ?', id));
}
