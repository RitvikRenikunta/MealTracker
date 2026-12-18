import type { SQLiteDatabase } from 'expo-sqlite';

import { isDayKey, isTimeKey, localTimeKey } from '../meals/calendar';
import {
  compareNutritionAmounts, portionInServings, portionNutrition, snapshotRecipe, summarizeIntake, trackerKeys,
  type MealSnapshot, type Portion,
} from '../meals/nutrition';
import { nutrients, type NutrientKey, type NutrientValues } from '../nutrition';
import { readDailyIntakeGoals } from './goals';
import { runDatabaseOperation } from './operations';
import type { RecipeSummary } from './recipes';

export type Meal = {
  id: string;
  day: string;
  time: string;
  portion: Portion;
  snapshot: MealSnapshot;
  source: 'recipe' | 'ate_out';
};

type MealRow = {
  id: string;
  source: Meal['source'];
  local_date: string;
  local_time: string;
  portion_amount: number;
  portion_unit: Portion['unit'];
  recipe_name_snapshot: string;
  batch_servings_snapshot: number;
  batch_weight_g_snapshot: number | null;
} & Record<`batch_${NutrientKey}_snapshot`, number | null>
  & Record<'kcal_complete' | 'protein_complete' | 'fiber_complete' | 'fat_complete' | 'carbs_complete', number>;

const completionColumns = {
  kcal: 'kcal_complete',
  protein_g: 'protein_complete',
  fiber_g: 'fiber_complete',
  fat_g: 'fat_complete',
  carbs_g: 'carbs_complete',
} as const;

function readPortion(row: MealRow): Meal {
  return {
    id: row.id,
    source: row.source,
    day: row.local_date,
    time: row.local_time,
    portion: { amount: row.portion_amount, unit: row.portion_unit },
    snapshot: {
      name: row.recipe_name_snapshot,
      servings: row.batch_servings_snapshot,
      cookedWeight: row.batch_weight_g_snapshot,
      batch: nutrients.map(nutrient => ({
        ...nutrient,
        total: row[`batch_${nutrient.key}_snapshot`],
        complete: row[completionColumns[nutrient.key]] === 1,
      })),
    },
  };
}

export function listMealsForDay(database: SQLiteDatabase, day: string) {
  return runDatabaseOperation(database, () => readMealsForDay(database, day));
}

async function readMealsForDay(database: SQLiteDatabase, day: string) {
  const rows = await database.getAllAsync<MealRow>(
    'SELECT * FROM meal_logs WHERE local_date = ? ORDER BY local_time ASC, created_at DESC, id DESC', day,
  );
  return rows.map(readPortion);
}

export function listMealDays(database: SQLiteDatabase, month: string) {
  return runDatabaseOperation(database, async () => {
    const rows = await database.getAllAsync<{ local_date: string }>(
      'SELECT local_date FROM meal_logs WHERE local_date BETWEEN ? AND ? GROUP BY local_date ORDER BY local_date',
      `${month}-01`, `${month}-31`,
    );
    return rows.map(row => row.local_date);
  });
}

export function listRecentRecipes(database: SQLiteDatabase) {
  return runDatabaseOperation(database, () => database.getAllAsync<RecipeSummary>(
    `SELECT recipes.id, recipes.name, recipes.servings
     FROM recipes JOIN meal_logs ON meal_logs.recipe_id = recipes.id
     GROUP BY recipes.id ORDER BY MAX(meal_logs.created_at) DESC, recipes.name, recipes.id LIMIT 5`,
  ));
}

export function getMeal(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, async () => {
    const row = await database.getFirstAsync<MealRow>('SELECT * FROM meal_logs WHERE id = ?', id);
    return row ? readPortion(row) : null;
  });
}

function validateMeal(day: string, snapshot: MealSnapshot, portion: Portion) {
  if (!isDayKey(day)) throw new Error('A valid local date is required.');
  const nutrition = portionNutrition(snapshot, portion);
  if (!nutrition) throw new Error('A valid portion is required.');
  return nutrition;
}

function validateMealTime(time?: string) {
  if (time !== undefined && !isTimeKey(time)) throw new Error('A valid local meal time is required.');
}

export class InsufficientPreppedStockError extends Error {}

export class CalorieLimitWarning extends Error {
  readonly projectedCalories: number;
  readonly limit: number;

  constructor(projectedCalories: number, limit: number) {
    super('This meal would exceed the daily calorie limit.');
    this.projectedCalories = projectedCalories;
    this.limit = limit;
  }
}

async function checkCalorieLimit(database: SQLiteDatabase, day: string, calories: number | null) {
  const goals = await readDailyIntakeGoals(database, day);
  if (!goals) return;
  const intake = summarizeIntake(await readMealsForDay(database, day));
  const projectedCalories = (intake.kcal.total ?? 0) + (calories ?? 0);
  const limit = goals.adjusted_calorie_cap_kcal;
  if (compareNutritionAmounts(projectedCalories, limit) > 0) throw new CalorieLimitWarning(projectedCalories, limit);
}

async function insertMealLog(
  database: SQLiteDatabase, recipeId: string | null, day: string, time: string,
  portion: Portion, snapshot: MealSnapshot, now: string,
) {
  const inserted = await database.getFirstAsync<{ id: string }>(
    `INSERT INTO meal_logs (
       id, recipe_id, local_date, portion_amount, portion_unit, recipe_name_snapshot,
       batch_servings_snapshot, batch_weight_g_snapshot, batch_kcal_snapshot, batch_protein_g_snapshot,
       batch_fiber_g_snapshot, batch_fat_g_snapshot, batch_carbs_g_snapshot,
       kcal_complete, protein_complete, fiber_complete, fat_complete, carbs_complete, created_at, updated_at, source, local_time
     ) VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
     RETURNING id`,
    recipeId, day, portion.amount, portion.unit, snapshot.name, snapshot.servings, snapshot.cookedWeight,
    ...snapshot.batch.map(({ total }) => total), ...snapshot.batch.map(({ complete }) => Number(complete)),
    now, now, recipeId === null ? 'ate_out' : 'recipe', time,
  );
  if (!inserted) throw new Error('Meal could not be logged.');
  return inserted.id;
}

// Called inside the meal log transaction and its database operation queue.
async function deductPreppedStock(database: SQLiteDatabase, recipeId: string, servings: number, now: string, requireFullPortion: boolean) {
  const stock = await database.getAllAsync<{ id: string; servings_on_hand: number }>(
    `SELECT id, servings_on_hand FROM prepped_meals
     WHERE recipe_id = ? AND servings_on_hand > 0 ORDER BY created_at, id`,
    recipeId,
  );
  let remaining = servings;
  for (const entry of stock) {
    const comparison = compareNutritionAmounts(entry.servings_on_hand, remaining);
    const balance = comparison > 0 ? entry.servings_on_hand - remaining : 0;
    await database.runAsync(
      'UPDATE prepped_meals SET servings_on_hand = ?, updated_at = ? WHERE id = ?',
      balance, now, entry.id,
    );
    if (comparison >= 0) return;
    remaining -= entry.servings_on_hand;
    if (compareNutritionAmounts(servings - remaining, servings) === 0) return;
  }
  if (requireFullPortion) throw new InsufficientPreppedStockError('There aren’t enough prepped servings on hand.');
}

export function logMeal(
  database: SQLiteDatabase,
  recipeId: string,
  day: string,
  portion: Portion,
  { consumePreppedStock = false, allowOverCalorieLimit = false, time = localTimeKey() } = {},
) {
  return runDatabaseOperation(database, async () => {
    validateMealTime(time);
    let id: string | undefined;
    await database.withTransactionAsync(async () => {
      const recipe = await database.getFirstAsync<{ name: string; servings: number; cooked_weight_g: number | null }>(
        'SELECT name, servings, cooked_weight_g FROM recipes WHERE id = ?', recipeId,
      );
      if (!recipe) throw new Error('Recipe no longer exists.');
      const ingredients = await database.getAllAsync<NutrientValues>(
        'SELECT kcal, protein_g, fiber_g, fat_g, carbs_g FROM recipe_ingredients WHERE recipe_id = ?', recipeId,
      );
      const snapshot = snapshotRecipe({ ...recipe, ingredients });
      const nutrition = validateMeal(day, snapshot, portion);
      if (!allowOverCalorieLimit) {
        await checkCalorieLimit(database, day, nutrition.find(item => item.key === 'kcal')?.total ?? null);
      }
      const now = new Date().toISOString();
      const servings = portionInServings(snapshot, portion);
      if (servings === null) throw new Error('A valid serving amount is required.');
      await deductPreppedStock(database, recipeId, servings, now, consumePreppedStock);
      id = await insertMealLog(database, recipeId, day, time, portion, snapshot, now);
    });
    if (id === undefined) throw new Error('Meal could not be logged.');
    return id;
  });
}

export const ateOutLabel = 'Ate out';

export function saveAteOutMeal(
  database: SQLiteDatabase,
  { day, time, name, values }: { day: string; time?: string; name: string; values: NutrientValues },
  { id, allowOverCalorieLimit = false }: { id?: string; allowOverCalorieLimit?: boolean } = {},
) {
  return runDatabaseOperation(database, async () => {
    if (!isDayKey(day)) throw new Error('A valid local date is required.');
    validateMealTime(time);
    if (trackerKeys.some(key => values[key] == null)) throw new Error('Calories and protein are required.');
    if (nutrients.some(({ key }) => {
      const value = values[key];
      return value !== null && (!Number.isFinite(value) || value < 0);
    })) {
      throw new Error('Nutrient amounts must be non-negative and finite.');
    }

    const title = name.trim() || ateOutLabel;
    const now = new Date().toISOString();
    const snapshot = snapshotRecipe({ name: title, servings: 1, cooked_weight_g: null, ingredients: [values] });
    if (id !== undefined) {
      const result = await database.runAsync(
        `UPDATE meal_logs SET local_date = ?, local_time = COALESCE(?, local_time),
           recipe_name_snapshot = ?, batch_kcal_snapshot = ?, batch_protein_g_snapshot = ?,
           batch_fiber_g_snapshot = ?, batch_fat_g_snapshot = ?, batch_carbs_g_snapshot = ?,
           kcal_complete = ?, protein_complete = ?, fiber_complete = ?, fat_complete = ?, carbs_complete = ?, updated_at = ?
         WHERE id = ? AND source = 'ate_out'`,
        day, time ?? null, title, ...snapshot.batch.map(({ total }) => total),
        ...snapshot.batch.map(({ complete }) => Number(complete)), now, id,
      );
      if (!result.changes) throw new Error('Ate-out meal no longer exists.');
      return id;
    }

    if (!allowOverCalorieLimit) await checkCalorieLimit(database, day, values.kcal);
    return insertMealLog(database, null, day, time ?? localTimeKey(), { amount: 1, unit: 'serving' }, snapshot, now);
  });
}

export function updateMeal(database: SQLiteDatabase, id: string, day: string, portion: Portion, time?: string) {
  return runDatabaseOperation(database, async () => {
    const row = await database.getFirstAsync<MealRow>('SELECT * FROM meal_logs WHERE id = ?', id);
    if (!row || row.source !== 'recipe') throw new Error('Recipe meal no longer exists.');
    validateMeal(day, readPortion(row).snapshot, portion);
    validateMealTime(time);
    await database.runAsync(
      `UPDATE meal_logs SET local_date = ?, local_time = COALESCE(?, local_time),
         portion_amount = ?, portion_unit = ?, updated_at = ? WHERE id = ?`,
      day, time ?? null, portion.amount, portion.unit, new Date().toISOString(), id,
    );
  });
}

export function deleteMeal(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.runAsync('DELETE FROM meal_logs WHERE id = ?', id));
}
