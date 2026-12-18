import assert from 'node:assert/strict';
import { mkdtempSync, rmdirSync, unlinkSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';

// Use the app's TypeScript modules with Node's built-in test runner.
const hook = registerHooks({
  resolve(specifier, context, next) {
    const path = context.parentURL?.endsWith('.ts') && specifier.startsWith('.') && !extname(specifier)
      ? `${specifier}.ts`
      : specifier;
    const resolved = next(path, context);
    return resolved.url.endsWith('.ts') ? { ...resolved, format: 'module-typescript' } : resolved;
  },
});
const { getDailyIntakeGoals, getGoals, saveGoals } = await import('../src/db/goals.ts');
const { deleteGroceryItem, getGroceryItem, listGroceryItems, saveGroceryItem } = await import('../src/db/groceryItems.ts');
const {
  listMealDays, listMealsForDay, logMeal, updateMeal, deleteMeal, getMeal, saveAteOutMeal,
  CalorieLimitWarning, InsufficientPreppedStockError,
} = await import('../src/db/meals.ts');
const { migrateDatabase } = await import('../src/db/migrations.ts');
const {
  createPreppedMealFromRecipe, deletePreppedMeal, getPreppedMeal, listPreppedMeals, RecipeStockWarning, savePreppedMeal,
} = await import('../src/db/preppedMeals.ts');
const { deleteRecipe, getRecipe, listSuggestionRecipes, saveRecipe } = await import('../src/db/recipes.ts');
const { loadSuggestionInputs } = await import('../src/db/suggestionInputs.ts');
const { deleteWorkout, getWorkout, listWorkoutDays, listWorkouts, saveWorkout } = await import('../src/db/workouts.ts');
const { describeProgress, portionNutrition, snapshotRecipe, summarizeIntake } = await import('../src/meals/nutrition.ts');
const { createGroceryChecker, createStockChecker } = await import('../src/meals/stock.ts');
const { getSuggestionBudget, rankMealSuggestions } = await import('../src/meals/suggestions.ts');
const { parseQuantity } = await import('../src/nutrition.ts');
const { newIngredient, toRecipeDraft, validateRecipeDraft } = await import('../src/recipes/recipeDraft.ts');
const { resolveFood } = await import('../src/usda/conversion.ts');
const { saveCustomFood, searchCustomFoods } = await import('../src/db/customFoods.ts');
const { searchFoods, fetchFood } = await import('../src/usda/catalog.ts');
hook.deregister();

test('custom foods persist in SQLite and can supply recipe nutrition', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const values = { kcal: 80, protein_g: 0, fiber_g: null, fat_g: null, carbs_g: null };
    await assert.rejects(saveCustomFood(database, 'Homemade sauce', { ...values, protein_g: null }), /required/);
    await saveCustomFood(database, 'Homemade sauce', values);
    const { results: [food] } = await searchCustomFoods(database, 'sauce homemade', 1);
    const { source } = resolveFood(food, { quantity: '50', unit: 'g', preparation: '' }, null);
    const recipe = recipeInput('Dinner', 0, 0);
    Object.assign(recipe.ingredients[0], { quantity: 50, quantity_text: '50', foodSource: source });
    const recipeId = await saveRecipe(database, recipe);
    const [item] = (await getRecipe(database, recipeId)).ingredients;
    assert.equal(item.kcal, 40);
    assert.equal(item.foodSource.food.dataType, 'Custom');
  } finally {
    native.close();
  }
});

test('searches and reads both bundled USDA datasets through SQLite', async () => {
  const native = new DatabaseSync(new URL('../assets/usda-foundation-2026-10-legacy-2018-04.db', import.meta.url), { readOnly: true });
  try {
    const database = useSQLite(native);
    const counts = await database.getAllAsync('SELECT data_type, count(*) AS count FROM foods GROUP BY data_type ORDER BY data_type');
    assert.deepEqual(counts.map(row => [row.data_type, row.count]), [['Foundation', 424], ['SR Legacy', 7793]]);
    const first = await searchFoods(database, 'rice', 1);
    assert.equal(first.nextPage, 2);
    const second = await searchFoods(database, 'rice', first.nextPage);
    assert.ok(second.results.every(food => !first.results.some(previous => previous.fdcId === food.fdcId)));
    const cooked = await searchFoods(database, 'rice cooked', 1);
    assert.ok(cooked.results.length > 0);
    assert.ok(cooked.results.every(food => /rice/i.test(food.description) && /cooked/i.test(food.description)));
    for (const dataType of ['Foundation', 'SR Legacy']) {
      const { id } = await database.getFirstAsync(`SELECT id FROM foods WHERE data_type = ?
        AND json_array_length(details_json, '$.portions') > 0
        AND json_extract(details_json, '$.nutrients.kcal') IS NOT NULL
        AND json_extract(details_json, '$.nutrients.protein_g') IS NOT NULL LIMIT 1`, dataType);
      const food = await fetchFood(database, id);
      assert.equal(food.dataType, dataType);
      assert.ok(food.portions.length);
      assert.equal(resolveFood(food, { quantity: '100', unit: 'g', preparation: '' }, null).values.protein_g, food.nutrients.protein_g);
    }
    await assert.rejects(fetchFood(database, -1), /unavailable/);
  } finally {
    native.close();
  }
});

const goals = { effective_date: '2026-12-01', calorie_cap_kcal: 2000, adjusted_calorie_cap_kcal: 2000, protein_min_g: 130 };
const total = (kcal, protein, complete = true) => ({
  kcal: { total: kcal, complete }, protein_g: { total: protein, complete },
});

test('recipe details use the latest linked consumption date, including after meal edits or deletion', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const recipeId = await saveRecipe(database, recipeInput('Chili', 450, 25));
    assert.equal((await getRecipe(database, recipeId)).last_logged_date, null);

    const portion = { amount: 1, unit: 'serving' };
    const latestId = await logMeal(database, recipeId, '2026-12-02', portion);
    const backdatedId = await logMeal(database, recipeId, '2026-11-30', portion);
    await saveAteOutMeal(database, {
      day: '2026-12-03', name: 'Chili', values: ingredient(450, 25),
    });
    assert.equal((await getRecipe(database, recipeId)).last_logged_date, '2026-12-02');

    await updateMeal(database, latestId, '2026-11-29', portion);
    assert.equal((await getRecipe(database, recipeId)).last_logged_date, '2026-11-30');
    await deleteMeal(database, backdatedId);
    assert.equal((await getRecipe(database, recipeId)).last_logged_date, '2026-11-29');
    await deleteMeal(database, latestId);
    assert.equal((await getRecipe(database, recipeId)).last_logged_date, null);
  } finally {
    native.close();
  }
});

test('requires a valid meal time and sorts recipe and ate-out meals earliest first', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const day = '2026-12-02';
    const nextDay = '2026-12-03';
    const recipeId = await saveRecipe(database, recipeInput('Chili', 400, 30));
    const portion = { amount: 1, unit: 'serving' };
    const lunch = { day, name: 'Lunch out', values: ingredient(450, 30) };
    await assert.rejects(logMeal(database, recipeId, day, portion, { time: '24:00' }), /valid local meal time/);
    await assert.rejects(saveAteOutMeal(database, { ...lunch, time: '12:60' }), /valid local meal time/);

    const dinner = await logMeal(database, recipeId, day, portion, { time: '18:30' });
    const out = await saveAteOutMeal(database, { ...lunch, time: '12:15' });
    const breakfast = await logMeal(database, recipeId, day, portion, { time: '07:00' });
    const defaultTimeId = await logMeal(database, recipeId, nextDay, portion);
    assert.match((await getMeal(database, defaultTimeId)).time, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
    await assert.rejects(database.runAsync('UPDATE meal_logs SET local_time = NULL WHERE id = ?', dinner), /NOT NULL/);
    await updateMeal(database, dinner, day, portion);
    assert.deepEqual((await listMealsForDay(database, day)).map(({ id, time }) => [id, time]), [
      [breakfast, '07:00'], [out, '12:15'], [dinner, '18:30'],
    ]);

    await updateMeal(database, breakfast, day, portion, '19:00');
    await saveAteOutMeal(database, { ...lunch, day: nextDay, time: '00:00' }, { id: out });
    assert.deepEqual((await listMealsForDay(database, day)).map(({ id }) => id), [dinner, breakfast]);
    assert.equal((await getMeal(database, out)).time, '00:00');
  } finally {
    native.close();
  }
});
const budget = getSuggestionBudget(total(1550, 100), goals);
const ingredient = (kcal, protein_g) => ({
  name: 'Ingredient', quantity: 100, quantity_text: '100', unit: 'g', brand: null, preparation: null,
  kcal, protein_g, fiber_g: null, fat_g: null, carbs_g: null,
});
const recipeInput = (name, kcal, protein) => ({
  name, servings: 1, cooked_weight_g: null, ingredients: [ingredient(kcal, protein)], instructions: [],
});
const candidate = (id, name, kcal, protein) => ({ id, ...snapshotRecipe(recipeInput(name, kcal, protein)) });

test('shows the daily eligibility reason and allows a zero-calorie portion at the cap', () => {
  assert.equal(getSuggestionBudget(total(0, 0), null).status, 'noGoals');
  assert.deepEqual(getSuggestionBudget({ ...total(800, null), protein_g: { total: null, complete: false } }, goals),
    { status: 'incompleteIntake', missingCalories: false, missingProtein: true });
  assert.equal(getSuggestionBudget(total(1800, 130), goals).status, 'proteinMet');
  assert.equal(getSuggestionBudget(total(2001, 110), goals).status, 'overCap');
  const atCap = getSuggestionBudget(total(2000, 129), goals);
  assert.equal(atCap.remainingCalories, 0);
  assert.equal(rankMealSuggestions([candidate('zero', 'Zero calories', 0, 2)], atCap).suggestions[0].servings, 1);
});

test('ranks goal-completing portions first and shows the remaining gap for partial matches', () => {
  const recipes = [
    candidate('partial', 'Partial', 380, 24),
    candidate('fits', 'Fits', 430, 32),
    candidate('too-big', 'Too big', 460, 90),
  ];
  const ranking = rankMealSuggestions(recipes, budget);
  assert.deepEqual(ranking.suggestions.map(({ recipeId, servings, proteinStillNeeded }) =>
    [recipeId, servings, proteinStillNeeded]), [['fits', 1, 0], ['partial', 1, 6]]);
  const exact = { ...candidate('at-budget', 'Exact', 900, 60), servings: 2 };
  assert.equal(rankMealSuggestions([exact], budget).suggestions[0].kcal, 450);
  assert.equal(rankMealSuggestions([candidate('too-big', 'Too big', 460, 90)], budget).status, 'noFit');
  assert.equal(rankMealSuggestions([candidate('unknown', 'Missing protein', 200, null)], budget).status, 'incompleteRecipes');
  assert.equal(rankMealSuggestions([], budget).status, 'noRecipes');
});

test('evaluates one serving per recipe and sorts ties deterministically before taking three', () => {
  const recipes = [
    candidate('b', 'Same name', 200, 80),
    candidate('extra', 'Zucchini', 200, 80),
    candidate('a', 'Same name', 200, 80),
    candidate('best', 'Apple', 200, 80),
    candidate('no-protein', 'No protein', 10, 0),
  ];
  assert.deepEqual(rankMealSuggestions(recipes, budget).suggestions.map(({ recipeId, servings }) => [recipeId, servings]),
    [['best', 1], ['a', 1], ['b', 1]]);
  const partial = rankMealSuggestions([
    candidate('more-protein', 'More protein', 240, 18),
    candidate('less-protein', 'Less protein', 100, 10),
  ], budget).suggestions;
  assert.deepEqual(partial.map(({ recipeId, servings, protein }) => [recipeId, servings, protein]),
    [['more-protein', 1, 18], ['less-protein', 1, 10]]);
});

function useSQLite(native, onRead = () => {}) {
  return {
    async execAsync(sql) { native.exec(sql); },
    async getFirstAsync(sql, ...params) { return native.prepare(sql).get(...params) ?? null; },
    async getAllAsync(sql, ...params) { onRead(); return native.prepare(sql).all(...params); },
    async runAsync(sql, ...params) { return native.prepare(sql).run(...params); },
    async withTransactionAsync(task) {
      native.exec('BEGIN');
      try {
        await task();
        native.exec('COMMIT');
      } catch (error) {
        native.exec('ROLLBACK');
        throw error;
      }
    },
  };
}

async function insertLegacyChili(database, protein) {
  const id = 'legacy-chili';
  const now = new Date().toISOString();
  await database.runAsync(`
    INSERT INTO recipes (id, name, servings, created_at, updated_at) VALUES (?, 'Chili', 1, ?, ?)
  `, id, now, now);
  await database.runAsync(`
    INSERT INTO recipe_ingredients (id, recipe_id, position, name, quantity_text, quantity, unit, kcal, protein_g)
    VALUES ('legacy-ingredient', ?, 0, 'Ingredient', '100', 100, 'g', 400, ?)
  `, id, protein);
  return id;
}

test('upgrades version 7 without replacing meal times already entered', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    const execAsync = database.execAsync;
    database.execAsync = async (sql) => {
      if (sql === 'PRAGMA user_version = 8;') throw new Error('Stopped at version 7');
      await execAsync(sql);
    };
    await assert.rejects(migrateDatabase(database), /Stopped at version 7/);
    assert.equal((await database.getFirstAsync('PRAGMA user_version')).user_version, 7);

    const day = '2026-12-02';
    const portion = { amount: 1, unit: 'serving' };
    const recipeId = await insertLegacyChili(database, 30);
    const recipeMeal = await logMeal(database, recipeId, day, portion, { time: '18:30' });
    const ateOut = await saveAteOutMeal(database, { day, time: '12:15', name: 'Lunch out', values: ingredient(450, 30) });
    const enteredMeal = await getMeal(database, recipeMeal);
    const untimedMeal = await getMeal(database, ateOut);
    const createdAt = new Date(2026, 11, 2, 13, 45).toISOString();
    await database.runAsync('UPDATE meal_logs SET local_time = NULL, created_at = ? WHERE id = ?', createdAt, ateOut);

    database.execAsync = execAsync;
    await migrateDatabase(database);
    assert.equal((await database.getFirstAsync('PRAGMA user_version')).user_version, 12);
    assert.equal((await getRecipe(database, recipeId)).ingredients[0].required, true);
    assert.deepEqual(await getMeal(database, recipeMeal), enteredMeal);
    assert.deepEqual(await getMeal(database, ateOut), { ...untimedMeal, time: '13:45' });
  } finally {
    native.close();
  }
});

test('uses one SQLite query, rejects partial nutrition, and updates after recipe and log changes', async () => {
  const native = new DatabaseSync(':memory:');
  let queries = 0;
  const database = useSQLite(native, () => { queries += 1; });
  try {
    await migrateDatabase(database);
    await saveGoals(database, goals.effective_date, { calorie_cap_kcal: 450, protein_min_g: 30 });
    const suggestionRecipe = recipeInput('Dinner', 430, 32);
    const id = await saveRecipe(database, suggestionRecipe);
    const legacyId = await saveRecipe(database, {
      ...recipeInput('Incomplete', 10, 60), ingredients: [ingredient(10, 60), ingredient(0, 0)],
    });
    await database.runAsync('UPDATE recipe_ingredients SET protein_g = NULL WHERE recipe_id = ? AND position = 1', legacyId);
    const before = queries;
    const candidates = await listSuggestionRecipes(database);
    assert.equal(queries - before, 1);
    const day = goals.effective_date;
    const settings = await getDailyIntakeGoals(database, day);
    const empty = summarizeIntake(await listMealsForDay(database, day));
    const [suggestion] = rankMealSuggestions(candidates, getSuggestionBudget(empty, settings)).suggestions;
    assert.equal(suggestion.recipeId, id);

    await saveRecipe(database, recipeInput('Dinner', 400, 35), id);
    const updated = await getRecipe(database, id);
    const portion = { amount: suggestion.servings, unit: 'serving' };
    assert.equal(portionNutrition(snapshotRecipe(updated), portion)[0].total, 400);
    assert.deepEqual(await listMealsForDay(database, day), []);

    const logId = await logMeal(database, id, day, portion);
    const logged = summarizeIntake(await listMealsForDay(database, day));
    assert.equal(logged.kcal.total, 400);
    assert.equal(getSuggestionBudget(logged, settings).status, 'proteinMet');
    await deleteMeal(database, logId);
    const afterDeletion = summarizeIntake(await listMealsForDay(database, day));
    const refreshed = rankMealSuggestions(await listSuggestionRecipes(database), getSuggestionBudget(afterDeletion, settings));
    assert.equal(refreshed.suggestions[0].kcal, 400);
  } finally {
    native.close();
  }
});

test('upgrades a populated version 3 database atomically and keeps inventory after reopening', async () => {
  const directory = mkdtempSync(join(tmpdir(), 'mealtracker-inventory-'));
  const path = join(directory, 'mealtracker.db');
  let native = new DatabaseSync(path);
  try {
    const database = useSQLite(native);
    let failVersionUpdate = true;
    const execAsync = database.execAsync;
    database.execAsync = async (sql) => {
      if (failVersionUpdate && sql === 'PRAGMA user_version = 4;') throw new Error('Interrupted upgrade');
      await execAsync(sql);
    };

    await assert.rejects(migrateDatabase(database), /Interrupted upgrade/);
    assert.equal((await database.getFirstAsync('PRAGMA user_version')).user_version, 3);
    assert.deepEqual(await database.getAllAsync(
      "SELECT name FROM sqlite_schema WHERE name IN ('grocery_items', 'prepped_meals')",
    ), []);
    const recipeId = await insertLegacyChili(database, 32);
    const logId = 'legacy-recipe-meal';
    await database.runAsync(`
      INSERT INTO meal_logs (
        id, recipe_id, local_date, portion_amount, portion_unit, recipe_name_snapshot, batch_servings_snapshot,
        batch_kcal_snapshot, batch_protein_g_snapshot, kcal_complete, protein_complete, fiber_complete, fat_complete,
        carbs_complete, created_at, updated_at
      ) VALUES (?, ?, ?, 1, 'serving', 'Chili', 1, 400, 32, 1, 1, 0, 0, 0, ?, ?)
    `, logId, recipeId, goals.effective_date, new Date().toISOString(), new Date().toISOString());

    failVersionUpdate = false;
    await migrateDatabase(database);
    assert.equal((await database.getFirstAsync('PRAGMA user_version')).user_version, 12);
    assert.equal((await getRecipe(database, recipeId)).name, 'Chili');
    assert.equal((await getMeal(database, logId)).snapshot.name, 'Chili');
    assert.match((await getMeal(database, logId)).time, /^(?:[01]\d|2[0-3]):[0-5]\d$/);
    assert.deepEqual(await listGroceryItems(database), []);
    assert.deepEqual(await listPreppedMeals(database), []);

    const itemId = await saveGroceryItem(database, { name: 'Rice', quantity: 1.5, unit: 'cups' });
    const mealInput = { name: 'Leftover chili', servings_on_hand: 3, recipe_id: recipeId };
    const mealId = await savePreppedMeal(database, mealInput);
    await savePreppedMeal(database, { ...mealInput, servings_on_hand: 0.5 }, mealId);
    native.close();
    native = new DatabaseSync(path);
    const reopened = useSQLite(native);
    await migrateDatabase(reopened);
    assert.equal((await getGroceryItem(reopened, itemId)).quantity, 1.5);
    const prepped = await getPreppedMeal(reopened, mealId);
    assert.equal(prepped.recipe_name, 'Chili');
    assert.equal(prepped.servings_on_hand, 0.5);
    await savePreppedMeal(reopened, { ...prepped, recipe_id: null }, mealId);
    assert.equal((await getPreppedMeal(reopened, mealId)).recipe_id, null);
    await savePreppedMeal(reopened, prepped, mealId);

    await deleteRecipe(reopened, recipeId);
    const meal = await getPreppedMeal(reopened, mealId);
    assert.equal(meal.recipe_id, null);
    assert.equal(meal.recipe_name, null);
    assert.equal(meal.name, 'Leftover chili');
    assert.equal(meal.servings_on_hand, 0.5);
    assert.equal((await getMeal(reopened, logId)).snapshot.name, 'Chili');
    assert.equal((await getMeal(reopened, logId)).source, 'recipe');
  } finally {
    if (native.isOpen) native.close();
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test('backfills legacy workouts from their local log time without changing the workout date', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    const execAsync = database.execAsync;
    database.execAsync = async (sql) => {
      if (sql === 'PRAGMA user_version = 9;') throw new Error('Stopped at version 8');
      await execAsync(sql);
    };
    await assert.rejects(migrateDatabase(database), /Stopped at version 8/);
    const day = '2026-12-01';
    const loggedAt = new Date(2026, 11, 2, 17, 45).toISOString();
    await database.runAsync(
      `INSERT INTO workouts (id, local_date, activity, duration_minutes, calories_burned_kcal, created_at, updated_at)
       VALUES ('legacy', ?, 'Running', 45, 150, ?, ?)`,
      day, loggedAt, loggedAt,
    );
    const legacy = await getWorkout(database, 'legacy');

    database.execAsync = execAsync;
    await migrateDatabase(database);
    assert.equal((await database.getFirstAsync('PRAGMA user_version')).user_version, 12);
    assert.deepEqual({ ...await getWorkout(database, 'legacy') }, { ...legacy, local_time: '17:45' });
    await assert.rejects(database.runAsync('UPDATE workouts SET local_time = NULL WHERE id = ?', 'legacy'), /NOT NULL/);
    await assert.rejects(database.runAsync("UPDATE workouts SET local_time = '24:00' WHERE id = ?", 'legacy'), /CHECK/);
  } finally {
    native.close();
  }
});

test('requires workout times, sorts workouts by time within a day, and preserves meal totals and goals', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const day = '2026-12-02';
    const earlier = '2026-12-01';
    await saveGoals(database, earlier, { calorie_cap_kcal: 2000, protein_min_g: 130 });
    const recipeId = await saveRecipe(database, recipeInput('Lunch', 450, 25));
    await logMeal(database, recipeId, day, { amount: 1, unit: 'serving' });
    const input = { local_date: day, local_time: '18:30', activity: ' Walking ', duration_minutes: 30, calories_burned_kcal: 150 };
    for (const invalid of [
      { local_date: '2026-02-30' }, { activity: ' ' }, { duration_minutes: 0 },
      { duration_minutes: Infinity }, { calories_burned_kcal: -1 }, { calories_burned_kcal: NaN },
    ]) {
      await assert.rejects(saveWorkout(database, { ...input, ...invalid }));
    }
    for (const local_time of [undefined, null, '', '7:00', '24:00']) {
      await assert.rejects(saveWorkout(database, { ...input, local_time }), /valid workout time/);
    }
    assert.deepEqual(await listWorkouts(database), []);

    const walk = await saveWorkout(database, input);
    const yoga = await saveWorkout(database, { ...input, local_time: '07:00', activity: 'Yoga', calories_burned_kcal: null });
    assert.equal((await getWorkout(database, walk)).activity, 'Walking');
    assert.equal((await getWorkout(database, yoga)).calories_burned_kcal, null);
    assert.deepEqual((await listWorkouts(database, day)).map(workout => workout.id), [yoga, walk]);
    const createdAt = (await getWorkout(database, walk)).created_at;
    await assert.rejects(saveWorkout(database, { ...input, local_time: '' }, walk), /valid workout time/);
    await saveWorkout(database, { ...input, local_time: '00:00' }, walk);
    assert.equal((await getWorkout(database, walk)).local_time, '00:00');
    assert.deepEqual((await listWorkouts(database, day)).map(workout => workout.id), [walk, yoga]);
    await saveWorkout(database, { ...input, local_date: earlier, duration_minutes: 25.5, calories_burned_kcal: 0 }, walk);
    assert.equal((await getWorkout(database, walk)).created_at, createdAt);
    assert.equal((await getWorkout(database, walk)).duration_minutes, 25.5);
    assert.equal((await getWorkout(database, walk)).calories_burned_kcal, 0);
    assert.deepEqual((await listWorkouts(database)).map(workout => workout.id), [yoga, walk]);
    assert.deepEqual((await listWorkouts(database, earlier)).map(workout => workout.id), [walk]);
    assert.deepEqual(await listWorkoutDays(database, '2026-12'), [earlier, day]);
    await deleteWorkout(database, yoga);
    assert.deepEqual(await listWorkoutDays(database, '2026-12'), [earlier]);

    assert.equal(summarizeIntake(await listMealsForDay(database, day)).kcal.total, 450);
    assert.equal((await getGoals(database, day)).calorie_cap_kcal, 2000);
  } finally {
    native.close();
  }
});

test('uses the date-adjusted calorie limit for progress, suggestions, and meal logging', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const day = '2026-12-02';
    const nextDay = '2026-12-03';
    const workout = { local_date: day, local_time: '12:00', activity: 'Walking', duration_minutes: 45, calories_burned_kcal: 100 };
    const walk = await saveWorkout(database, workout);
    const run = await saveWorkout(database, { ...workout, activity: 'Running', calories_burned_kcal: 200 });
    await saveWorkout(database, { ...workout, activity: 'Yoga', calories_burned_kcal: null });
    assert.equal(await getDailyIntakeGoals(database, day), null);
    await saveGoals(database, '2026-12-01', { calorie_cap_kcal: 2000, protein_min_g: 130 });
    await saveGoals(database, nextDay, { calorie_cap_kcal: 2100 });
    const adjusted = await getDailyIntakeGoals(database, day);
    assert.deepEqual({ ...adjusted }, {
      effective_date: '2026-12-01', calorie_cap_kcal: 2000, protein_min_g: 130,
      workout_kcal: 300, adjusted_calorie_cap_kcal: 2300,
    });
    assert.equal((await getDailyIntakeGoals(database, nextDay)).adjusted_calorie_cap_kcal, 2100);
    assert.equal((await getGoals(database, day)).calorie_cap_kcal, 2000);

    const recipeId = await saveRecipe(database, recipeInput('Meal', 1900, 100));
    await logMeal(database, recipeId, day, { amount: 1, unit: 'serving' });
    const totals = summarizeIntake(await listMealsForDay(database, day));
    const progress = describeProgress('kcal', totals.kcal, adjusted.adjusted_calorie_cap_kcal);
    assert.equal(progress.fraction, 1900 / 2300);
    assert.equal(progress.status, '400 kcal remaining');
    const budget = getSuggestionBudget(totals, adjusted);
    assert.equal(budget.remainingCalories, 400);
    const ranked = rankMealSuggestions([candidate('fits', 'Fits', 350, 20), candidate('over', 'Over', 450, 30)], budget);
    assert.deepEqual(ranked.suggestions.map(({ recipeId }) => recipeId), ['fits']);
    await saveAteOutMeal(database, { day, name: 'Snack', values: ingredient(350, 8) });
    await assert.rejects(saveAteOutMeal(database, { day, name: 'Dessert', values: ingredient(100, 2) }), error => {
      assert.ok(error instanceof CalorieLimitWarning);
      assert.equal(error.limit, 2300);
      assert.equal(error.projectedCalories, 2350);
      return true;
    });

    await saveWorkout(database, { ...workout, calories_burned_kcal: 150 }, walk);
    assert.equal((await getDailyIntakeGoals(database, day)).adjusted_calorie_cap_kcal, 2350);
    await saveWorkout(database, { ...workout, local_date: nextDay, activity: 'Running', calories_burned_kcal: 200 }, run);
    assert.equal((await getDailyIntakeGoals(database, day)).adjusted_calorie_cap_kcal, 2150);
    assert.equal((await getDailyIntakeGoals(database, nextDay)).adjusted_calorie_cap_kcal, 2300);
    await deleteWorkout(database, walk);
    assert.equal((await getDailyIntakeGoals(database, day)).adjusted_calorie_cap_kcal, 2000);
  } finally {
    native.close();
  }
});

test('removes existing zero-stock entries on upgrade and preserves positive stock', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    const execAsync = database.execAsync;
    database.execAsync = async (sql) => {
      if (sql === 'PRAGMA user_version = 10;') throw new Error('Stopped at version 9');
      await execAsync(sql);
    };
    await assert.rejects(migrateDatabase(database), /Stopped at version 9/);
    const emptyGrocery = await saveGroceryItem(database, { name: 'Eggs', quantity: 1, unit: 'each' });
    const emptyMeal = await savePreppedMeal(database, { name: 'Soup', servings_on_hand: 1 });
    const stockedGrocery = await saveGroceryItem(database, { name: 'Rice', quantity: 0.5, unit: 'cup' });
    const stockedMeal = await savePreppedMeal(database, { name: 'Chili', servings_on_hand: 0.5 });
    await database.runAsync('UPDATE grocery_items SET quantity = 0 WHERE id = ?', emptyGrocery);
    await database.runAsync('UPDATE prepped_meals SET servings_on_hand = 0 WHERE id = ?', emptyMeal);

    database.execAsync = execAsync;
    await migrateDatabase(database);
    assert.equal(await getGroceryItem(database, emptyGrocery), null);
    assert.equal(await getPreppedMeal(database, emptyMeal), null);
    assert.deepEqual((await listGroceryItems(database)).map(item => item.id), [stockedGrocery]);
    assert.deepEqual((await listPreppedMeals(database)).map(meal => meal.id), [stockedMeal]);
  } finally {
    native.close();
  }
});

test('validates inventory edits, deletes depleted entries, and lists stock in deterministic order', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    let queries = 0;
    const database = useSQLite(native, () => { queries += 1; });
    await migrateDatabase(database);
    const eggs = { name: ' eggs ', quantity: 6, unit: ' each ', brand: ' ', preparation: ' raw ' };
    const soup = { name: 'Soup', servings_on_hand: 0.5 };
    const eggsId = await saveGroceryItem(database, eggs);
    const soupId = await savePreppedMeal(database, soup);
    for (const invalid of [-1, Infinity, NaN]) {
      await assert.rejects(saveGroceryItem(database, { ...eggs, quantity: invalid }, eggsId), /Grocery quantity/);
      await assert.rejects(savePreppedMeal(database, { ...soup, servings_on_hand: invalid }, soupId), /Servings on hand/);
    }
    await assert.rejects(saveGroceryItem(database, { ...eggs, name: ' ' }), /name is required/);
    await assert.rejects(saveGroceryItem(database, { ...eggs, unit: '\t' }), /unit is required/);
    await assert.rejects(savePreppedMeal(database, { ...soup, name: ' ' }), /name is required/);
    await assert.rejects(savePreppedMeal(database, { ...soup, recipe_id: 'missing' }, soupId), /FOREIGN KEY/);
    const eggsRow = await getGroceryItem(database, eggsId);
    assert.deepEqual({ ...eggsRow }, {
      id: eggsId, name: 'eggs', quantity: 6, unit: 'each', brand: null, preparation: 'raw',
      created_at: eggsRow.created_at, updated_at: new Date(eggsRow.updated_at).toISOString(),
    });
    assert.equal((await getPreppedMeal(database, soupId)).servings_on_hand, 0.5);

    await saveGroceryItem(database, { ...eggs, quantity: 0 }, eggsId);
    await savePreppedMeal(database, { ...soup, servings_on_hand: 0 }, soupId);
    assert.equal(await getGroceryItem(database, eggsId), null);
    assert.equal(await getPreppedMeal(database, soupId), null);
    await assert.rejects(saveGroceryItem(database, { ...eggs, quantity: 0 }), /greater than zero/);
    await assert.rejects(savePreppedMeal(database, { ...soup, servings_on_hand: 0 }), /greater than zero/);
    const flour = { name: 'Flour', quantity: 1.5, unit: 'cups' };
    const flourIds = await Promise.all([
      saveGroceryItem(database, flour),
      saveGroceryItem(database, { ...flour, name: 'flour' }),
    ]);
    await saveGroceryItem(database, { name: 'Zucchini', quantity: 1, unit: 'each' });
    const chiliId = await savePreppedMeal(database, { name: 'Chili', servings_on_hand: 1 });
    const before = queries;
    const items = await listGroceryItems(database);
    const meals = await listPreppedMeals(database);
    assert.equal(queries - before, 2);
    assert.deepEqual(items.slice(0, 2).map(item => item.id), flourIds.sort());
    assert.deepEqual(items.slice(2).map(item => item.name), ['Zucchini']);
    assert.deepEqual(meals.map(meal => meal.name), ['Chili']);

    await deleteGroceryItem(database, flourIds[0]);
    await deletePreppedMeal(database, chiliId);
    assert.equal(await getGroceryItem(database, flourIds[0]), null);
    assert.equal(await getPreppedMeal(database, chiliId), null);
    await assert.rejects(saveGroceryItem(database, eggs, eggsId), /no longer exists/);
    await assert.rejects(savePreppedMeal(database, soup, soupId), /no longer exists/);
  } finally {
    native.close();
  }
});

test('stock entry accepts zero and fractional amounts while meal portions still require positive quantities', () => {
  const stock = { allowZero: true };
  assert.equal(parseQuantity('0', stock), 0);
  assert.equal(parseQuantity('6', stock), 6);
  assert.equal(parseQuantity('1.5', stock), 1.5);
  assert.equal(parseQuantity('1½', stock), 1.5);
  assert.equal(parseQuantity('1/2', stock), 0.5);
  for (const invalid of ['', '-1', '1/0', 'Infinity', '1 cup']) {
    assert.equal(parseQuantity(invalid, stock), null);
  }
  assert.equal(parseQuantity('0'), null);
  assert.equal(parseQuantity('1/2'), 0.5);
});

const stock = (name, quantity, unit, details = {}) => ({
  name, quantity, unit, brand: null, preparation: null, ...details,
});
const checkStock = (requirements, groceries, servings = 1) =>
  createStockChecker(new Map([['recipe', requirements]]), groceries, [])({ id: 'recipe', servings });

test('puts prepped recipes first and fills the remaining slots with eligible unprepped recipes', () => {
  const recipes = [
    candidate('first', 'First', 100, 45),
    candidate('second', 'Second', 110, 45),
    candidate('third', 'Third', 120, 45),
    candidate('cook', 'Cook', 300, 45),
    candidate('prepped', 'Prepped', 400, 45),
    candidate('over-cap', 'Too big', 451, 90),
    candidate('incomplete', 'Incomplete', 150, null),
  ];
  const required = new Map(recipes.map(recipe => [
    recipe.id, [stock(recipe.id === 'cook' ? 'Tofu' : 'Eggs', 1, 'each')],
  ]));
  const prepped = ['prepped', 'prepped', 'over-cap', 'incomplete'].map(recipe_id => ({ recipe_id, servings_on_hand: 0.5 }));
  prepped.push({ recipe_id: 'over-cap', servings_on_hand: 1 }, { recipe_id: 'incomplete', servings_on_hand: 1 });
  const available = rankMealSuggestions(recipes, budget, createStockChecker(required, [stock(' tofu ', 1, 'pieces')], prepped));
  assert.deepEqual(available.suggestions.map(({ recipeId, servings, availability }) => [recipeId, servings, availability.status]),
    [['prepped', 1, 'prepped'], ['cook', 1, 'cook'], ['first', 1, 'shortage']]);

  const preppedOnly = rankMealSuggestions(recipes, budget, createStockChecker(required, [], prepped));
  assert.deepEqual(preppedOnly.suggestions.map(({ recipeId }) => recipeId), ['prepped', 'first', 'second']);

  const fallback = rankMealSuggestions(recipes, budget, createStockChecker(required, [], []));
  assert.deepEqual(fallback.suggestions.map(({ recipeId, availability }) => [recipeId, availability.status]),
    [['first', 'shortage'], ['second', 'shortage'], ['third', 'shortage']]);
});

test('combines compatible stock and reserves shared stock once across repeated and brand-specific requirements', () => {
  assert.deepEqual(checkStock(
    [stock('Eggs', 2, 'eggs'), stock(' eggs ', 2, 'each')],
    [stock('EGGS', 1, 'each')],
    2,
  ), { status: 'shortage', issues: ['1 egg short'] });
  assert.equal(checkStock(
    [stock('Flour', 0.5, 'kg')],
    [stock('flour', 0.1, 'kg'), stock('flour', 150, 'grams')],
    2,
  ).status, 'cook');
  const tomatoes = [stock('Tomatoes', 1, 'can'), stock('Tomatoes', 1, 'can', { brand: 'Target Brand' })];
  const brandA = stock('tomatoes', 1, 'cans', { brand: ' target brand ' });
  const brandB = stock('tomatoes', 1, 'can', { brand: 'Other' });
  assert.equal(checkStock(tomatoes, [brandA, brandB]).status, 'cook');
  assert.equal(checkStock(tomatoes, [brandA]).status, 'shortage');
  assert.match(checkStock([tomatoes[1]], [stock('tomatoes', 1, 'can')]).issues[0], /Check brand/);
});

const riceFood = {
  fdcId: 17, description: 'Rice, cooked', dataType: 'Foundation', brand: null, preparation: null,
  fetchedAt: '2026-12-01T00:00:00.000Z', basis: { amount: 100, unit: 'g', kind: 'per100' },
  nutrients: { kcal: 130, protein_g: 2.7, fiber_g: null, fat_g: null, carbs_g: null },
  portions: [
    { label: 'cup', amount: 1, measure: 'cup', modifier: null, equivalent: 160, unit: 'g' },
    { label: 'cup, packed', amount: 1, measure: 'cup', modifier: 'packed', equivalent: 190, unit: 'g' },
  ],
};

test('requires ingredient protein in manual and USDA nutrition while accepting zero', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const input = recipeInput('Rice', 130, null);
    await assert.rejects(saveRecipe(database, input), /Protein is required/);

    const draft = toRecipeDraft();
    draft.name = 'Rice';
    const row = draft.ingredients[0];
    Object.assign(row, { name: 'Rice', quantity: '100', unit: 'g', kcal: '130', nutritionMeasurement: '[100,"g"]' });
    assert.match(validateRecipeDraft(draft).errors[`${row.key}.protein_g`], /Enter protein/);
    row.protein_g = '0';
    const { recipe } = validateRecipeDraft(draft);
    assert.equal(recipe.ingredients[0].protein_g, 0);
    const id = await saveRecipe(database, recipe);
    assert.equal((await getRecipe(database, id)).ingredients[0].protein_g, 0);

    const incompleteFood = { ...riceFood, nutrients: { ...riceFood.nutrients, protein_g: null } };
    row.foodSource = resolveFood(incompleteFood, row, null).source;
    assert.match(validateRecipeDraft(draft).errors[`${row.key}.foodSource`], /calories and protein/);
    await assert.rejects(saveRecipe(database, {
      ...recipe, ingredients: [{ ...recipe.ingredients[0], foodSource: row.foodSource }],
    }), /Protein is required/);
    row.foodSource = resolveFood(riceFood, row, null).source;
    assert.equal(validateRecipeDraft(draft).recipe.ingredients[0].protein_g, 2.7);
  } finally {
    native.close();
  }
});

test('uses applicable saved food conversions and flags ambiguous units or preparation', () => {
  const rice = stock('Rice', 1, 'cup', { preparation: 'cooked' });
  const cooked = stock('rice', 80, 'g', { preparation: ' cooked ' });
  const ambiguous = checkStock([rice], [cooked], 2);
  assert.equal(ambiguous.status, 'check');
  assert.match(ambiguous.issues[0], /Check measurement for Rice: 0.5 cup still needed, stock saved in g/);
  const { source } = resolveFood(riceFood, { quantity: '1', unit: 'cup', preparation: 'cooked' }, { method: 'portion', index: 0 });
  const linked = { ...rice, foodSource: source };
  assert.equal(checkStock([linked], [cooked], 2).status, 'cook');
  assert.equal(checkStock([linked], [stock('rice', 80, 'g', { preparation: 'raw' })], 2).status, 'shortage');
  assert.equal(checkStock([linked], [stock('rice', 80, 'g')], 2).status, 'check');
  const branded = { ...linked, brand: 'Brand A', foodSource: { ...source, food: { ...riceFood, brand: 'Brand B' } } };
  assert.equal(checkStock([branded], [{ ...cooked, brand: 'Brand A' }], 2).status, 'check');
  const mixed = checkStock([stock('Rice', 80, 'g')], [
    stock('Rice', 40, 'g', { preparation: 'raw' }), stock('Rice', 40, 'g', { preparation: 'cooked' }),
  ]);
  assert.equal(mixed.status, 'check');
  assert.match(mixed.issues[0], /Check preparation/);
  assert.equal(checkStock([linked], [stock('rice', 0.25, 'cup', { preparation: 'cooked' }), { ...cooked, quantity: 40 }], 2).status, 'cook');
  assert.match(checkStock([linked, linked], [cooked], 2).issues[0], /0.5 cup of Rice short/);

  const weighed = stock('Rice', 160, 'g', { preparation: 'cooked' });
  const savedCup = stock('rice', 1, 'cup', { preparation: 'cooked' });
  const resolveWeight = food => ({
    ...weighed, foodSource: resolveFood(food, { quantity: '160', unit: 'g', preparation: 'cooked' }, null).source,
  });
  assert.equal(checkStock([resolveWeight(riceFood)], [savedCup]).status, 'check');
  assert.equal(checkStock([resolveWeight({ ...riceFood, portions: riceFood.portions.slice(0, 1) })], [savedCup]).status, 'cook');
});

test('reads suggestion inputs in four SQLite queries and reflects updated stock and current recipe nutrition', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    let queries = 0;
    const database = useSQLite(native, () => { queries += 1; });
    await migrateDatabase(database);
    const recipe = { ...recipeInput('Eggs', 300, 35), ingredients: [
      { ...ingredient(300, 35), ...stock('Eggs', 2, 'eggs'), quantity_text: '2' },
    ] };
    const id = await saveRecipe(database, recipe);
    const meal = { name: 'Boiled eggs', recipe_id: id, servings_on_hand: 1 };
    const mealId = await savePreppedMeal(database, meal);
    async function suggestion() {
      const before = queries;
      const { recipes, ingredients, groceries, preppedMeals } = await loadSuggestionInputs(database);
      assert.equal(queries - before, 4);
      return rankMealSuggestions(recipes, budget, createStockChecker(ingredients, groceries, preppedMeals)).suggestions[0];
    }
    assert.equal((await suggestion()).availability.status, 'prepped');
    await savePreppedMeal(database, { ...meal, servings_on_hand: 0.5 }, mealId);
    await savePreppedMeal(database, { name: 'Unlinked', servings_on_hand: 5 });
    const eggs = stock(' eggs ', 2, 'each');
    const eggsId = await saveGroceryItem(database, eggs);
    assert.equal((await suggestion()).availability.status, 'cook');
    await savePreppedMeal(database, meal, mealId);
    assert.equal((await suggestion()).availability.status, 'prepped');
    await savePreppedMeal(database, { ...meal, servings_on_hand: 0.5 }, mealId);
    await saveGroceryItem(database, { ...eggs, quantity: 1 }, eggsId);
    assert.deepEqual((await suggestion()).availability, { status: 'shortage', issues: ['1 egg short'] });
    await saveRecipe(database, { ...recipe, ingredients: [{ ...recipe.ingredients[0], kcal: 310 }] }, id);
    assert.equal((await suggestion()).kcal, 310);

    const rice = stock('Rice', 1, 'cup', { preparation: 'cooked' });
    const { source, values } = resolveFood(riceFood, {
      quantity: '1', unit: rice.unit, preparation: rice.preparation,
    }, { method: 'portion', index: 0 });
    const riceId = await saveRecipe(database, {
      ...recipeInput('Cooked rice', 104, 2.16), servings: 2,
      ingredients: [{ ...rice, ...values, quantity_text: '1', foodSource: source }],
    });
    await saveGroceryItem(database, stock('Rice', 80, 'g', { preparation: 'cooked' }));
    const current = await suggestion();
    assert.equal(current.recipeId, riceId);
    assert.equal(current.availability.status, 'cook');
  } finally {
    native.close();
  }
});

test('deducts the confirmed portions from the oldest linked stock, including gram entries', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const id = await saveRecipe(database, { ...recipeInput('Chili', 600, 60), servings: 2, cooked_weight_g: 400 });
    const oldStock = await savePreppedMeal(database, { name: 'Older chili', recipe_id: id, servings_on_hand: 0.5 });
    const newStock = await savePreppedMeal(database, { name: 'New chili', recipe_id: id, servings_on_hand: 1.5 });
    const unrelatedStock = await savePreppedMeal(database, { name: 'Unlinked chili', servings_on_hand: 5 });
    await database.runAsync('UPDATE prepped_meals SET created_at = ? WHERE id = ?', '2026-01-01T00:00:00Z', oldStock);
    const day = goals.effective_date;
    const fromStock = { consumePreppedStock: true };
    const logId = await logMeal(database, id, day, { amount: 0.75, unit: 'serving' }, fromStock);
    assert.deepEqual((await getMeal(database, logId)).portion, { amount: 0.75, unit: 'serving' });
    assert.equal(await getPreppedMeal(database, oldStock), null);
    assert.equal((await getPreppedMeal(database, newStock)).servings_on_hand, 1.25);

    await logMeal(database, id, day, { amount: 75, unit: 'g' }, fromStock);
    assert.equal((await getPreppedMeal(database, newStock)).servings_on_hand, 0.875);
    assert.equal((await getPreppedMeal(database, unrelatedStock)).servings_on_hand, 5);
    await logMeal(database, id, day, { amount: 1, unit: 'serving' });
    assert.equal(await getPreppedMeal(database, newStock), null);
    assert.equal((await listMealsForDay(database, day)).length, 3);
  } finally {
    native.close();
  }
});

test('rolls back stock on a failed log and rechecks availability for competing logs', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const recipeId = await saveRecipe(database, recipeInput('Chili', 300, 30));
    const stockId = await savePreppedMeal(database, { name: 'Chili', recipe_id: recipeId, servings_on_hand: 1 });
    const day = goals.effective_date;
    const log = (amount = 0.75) => logMeal(database, recipeId, day, { amount, unit: 'serving' }, { consumePreppedStock: true });
    await database.execAsync(`
      CREATE TRIGGER reject_meal BEFORE INSERT ON meal_logs
      BEGIN SELECT RAISE(ABORT, 'Meal write failed'); END;
    `);
    await assert.rejects(() => log(1), /Meal write failed/);
    assert.equal((await getPreppedMeal(database, stockId)).servings_on_hand, 1);
    assert.deepEqual(await listMealsForDay(database, day), []);
    await database.execAsync('DROP TRIGGER reject_meal');

    const [first, second] = await Promise.allSettled([log(), log()]);
    assert.equal(first.status, 'fulfilled');
    assert.equal(second.status, 'rejected');
    assert.ok(second.reason instanceof InsufficientPreppedStockError);
    assert.equal((await getPreppedMeal(database, stockId)).servings_on_hand, 0.25);
    assert.equal((await listMealsForDay(database, day)).length, 1);
  } finally {
    native.close();
  }
});

test('identifies the ingredient rows that are short for a full batch', () => {
  const ingredients = [stock('Eggs', 1, 'each'), stock('Flour', 100, 'g'), stock('Eggs', 1, 'each')];
  const check = createGroceryChecker([stock('Eggs', 1, 'each'), stock('Flour', 100, 'g')]);
  assert.deepEqual(check(ingredients), {
    status: 'shortage', issues: [{ message: '1 egg short', ingredientIndexes: [0, 2] }],
  });
  assert.deepEqual(check(ingredients, 0.5), { status: 'cook' });
});

test('checks optional shortages separately and reserves shared stock for required ingredients', () => {
  const ingredients = [{ ...stock('Eggs', 1, 'each'), required: false }, stock('Eggs', 1, 'each')];
  const optionalIssues = [{ message: '1 egg short', ingredientIndexes: [0] }];
  assert.deepEqual(createGroceryChecker([stock('Eggs', 1, 'each')])(ingredients), { status: 'cook', optionalIssues });
  assert.deepEqual(createGroceryChecker([])(ingredients), {
    status: 'shortage', issues: [{ message: '1 egg short', ingredientIndexes: [1] }], optionalIssues,
  });
});

test('saves optional ingredients from the recipe editor and allows cooking without them', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    assert.equal(newIngredient('new').required, true);
    const id = await saveRecipe(database, recipeInput('Chili', 400, 30));
    const saved = await getRecipe(database, id);
    assert.equal(saved.ingredients[0].required, true);
    const draft = toRecipeDraft(saved);
    draft.ingredients[0].required = false;
    const { recipe } = validateRecipeDraft(draft);
    await saveRecipe(database, recipe, id);
    const edited = await getRecipe(database, id);
    assert.equal(toRecipeDraft(edited).ingredients[0].required, false);
    assert.equal(edited.ingredients[0].kcal, 400);

    const inputs = await loadSuggestionInputs(database);
    const check = createStockChecker(inputs.ingredients, inputs.groceries, inputs.preppedMeals);
    assert.deepEqual(check(edited), { status: 'cook' });
    const { id: prepped, hasOptionalShortage } = await createPreppedMealFromRecipe(database, id, edited.name, 1);
    assert.equal(hasOptionalShortage, true);
    assert.equal((await getPreppedMeal(database, prepped)).servings_on_hand, 1);
  } finally {
    native.close();
  }
});

test('checks stock for the entered batch size and requires a deliberate override to create it', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const recipe = { ...recipeInput('Cake', 250, 10), servings: 4 };
    const recipeId = await saveRecipe(database, recipe);
    const stockId = await saveGroceryItem(database, stock('Ingredient', 50, 'g'));
    await assert.rejects(createPreppedMealFromRecipe(database, recipeId, 'Cake', 4), error => {
      assert.ok(error instanceof RecipeStockWarning);
      assert.deepEqual(error.issues, ['50 g of Ingredient short']);
      return true;
    });
    assert.deepEqual(await listPreppedMeals(database), []);
    assert.equal((await getGroceryItem(database, stockId)).quantity, 50);
    const { id: half, hasOptionalShortage } = await createPreppedMealFromRecipe(database, recipeId, 'Half batch', 2);
    assert.equal(hasOptionalShortage, false);
    assert.equal((await getPreppedMeal(database, half)).servings_on_hand, 2);
    assert.equal(await getGroceryItem(database, stockId), null);
    const partialStockId = await saveGroceryItem(database, stock('Ingredient', 25, 'g'));
    const incompatibleId = await saveGroceryItem(database, stock('Ingredient', 2, 'cans'));
    const { id: override } = await createPreppedMealFromRecipe(database, recipeId, 'Cake', 4, true);
    assert.equal((await getPreppedMeal(database, override)).recipe_id, recipeId);
    assert.equal((await getPreppedMeal(database, override)).servings_on_hand, 4);
    assert.equal(await getGroceryItem(database, partialStockId), null);
    assert.equal((await getGroceryItem(database, incompatibleId)).quantity, 2);
  } finally {
    native.close();
  }
});

test('deducts a recipe’s onion and rolls back grocery deductions if meal creation fails', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const recipeId = await saveRecipe(database, {
      ...recipeInput('Onion soup', 200, 6),
      ingredients: [{ ...ingredient(40, 1), name: 'Onion', quantity_text: '1', quantity: 1, unit: 'each' }],
    });
    const onionId = await saveGroceryItem(database, stock('Onion', 3, 'pieces'));
    const create = () => createPreppedMealFromRecipe(database, recipeId, 'Onion soup', 1);
    await database.execAsync(`
      CREATE TRIGGER reject_prepped_meal BEFORE INSERT ON prepped_meals
      BEGIN SELECT RAISE(ABORT, 'Prepped meal write failed'); END;
    `);
    await assert.rejects(create, /Prepped meal write failed/);
    assert.equal((await getGroceryItem(database, onionId)).quantity, 3);
    assert.deepEqual(await listPreppedMeals(database), []);

    await database.execAsync('DROP TRIGGER reject_prepped_meal');
    const { id } = await create();
    assert.equal((await getGroceryItem(database, onionId)).quantity, 2);
    assert.equal((await getPreppedMeal(database, id)).recipe_id, recipeId);
  } finally {
    native.close();
  }
});

test('warns about exceeding the selected date’s calorie limit before deducting prepped stock', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const day = '2026-12-01';
    await saveGoals(database, day, { calorie_cap_kcal: 450, protein_min_g: 30 });
    await saveGoals(database, '2026-12-02', { calorie_cap_kcal: 900 });
    const recipeId = await saveRecipe(database, recipeInput('Chili', 300, 30));
    await logMeal(database, recipeId, day, { amount: 1.5, unit: 'serving' });
    const stockId = await savePreppedMeal(database, { name: 'Chili', recipe_id: recipeId, servings_on_hand: 2 });
    const portion = { amount: 0.5, unit: 'serving' };
    await assert.rejects(logMeal(database, recipeId, day, portion, { consumePreppedStock: true }), error => {
      assert.ok(error instanceof CalorieLimitWarning);
      assert.equal(error.projectedCalories, 600);
      assert.equal(error.limit, 450);
      return true;
    });
    assert.equal((await listMealsForDay(database, day)).length, 1);
    assert.equal((await getPreppedMeal(database, stockId)).servings_on_hand, 2);
    await logMeal(database, recipeId, day, portion, { consumePreppedStock: true, allowOverCalorieLimit: true });
    assert.equal(summarizeIntake(await listMealsForDay(database, day)).kcal.total, 600);
    assert.equal((await getPreppedMeal(database, stockId)).servings_on_hand, 1.5);
  } finally {
    native.close();
  }
});

test('logs and edits ate-out nutrition on the selected dates while preserving inventory', async () => {
  const native = new DatabaseSync(':memory:');
  try {
    const database = useSQLite(native);
    await migrateDatabase(database);
    const day = '2026-12-01';
    const nextDay = '2026-12-02';
    const recipeId = await saveRecipe(database, recipeInput('Chili', 250, 20));
    const groceryId = await saveGroceryItem(database, stock('Eggs', 6, 'each'));
    const stockId = await savePreppedMeal(database, { name: 'Chili', recipe_id: recipeId, servings_on_hand: 2 });
    await logMeal(database, recipeId, day, { amount: 1, unit: 'serving' });
    await saveGoals(database, day, { calorie_cap_kcal: 600, protein_min_g: 60 });
    const values = { kcal: 400, protein_g: 0, carbs_g: 35.5, fat_g: null, fiber_g: 0 };
    const input = { day, name: '', values };
    for (const overrides of [{ kcal: null }, { protein_g: null }, { fat_g: -1 }, { protein_g: Infinity }]) {
      await assert.rejects(saveAteOutMeal(database, { ...input, values: { ...values, ...overrides } }));
    }
    await assert.rejects(saveAteOutMeal(database, input), CalorieLimitWarning);
    assert.equal((await listMealsForDay(database, day)).length, 1);

    const id = await saveAteOutMeal(database, input, { allowOverCalorieLimit: true });
    const meal = await getMeal(database, id);
    assert.equal(meal.source, 'ate_out');
    assert.equal(meal.snapshot.name, 'Ate out');
    assert.equal((await database.getFirstAsync('SELECT recipe_id FROM meal_logs WHERE id = ?', id)).recipe_id, null);
    assert.deepEqual(Object.fromEntries(meal.snapshot.batch.map(({ key, total }) => [key, total])), values);
    assert.deepEqual(summarizeIntake(await listMealsForDay(database, day)), {
      kcal: { total: 650, complete: true }, protein_g: { total: 20, complete: true },
    });

    await saveAteOutMeal(database, { ...input, day: nextDay, name: 'Lunch', values: { ...values, protein_g: 25 } }, { id });
    assert.equal((await getMeal(database, id)).snapshot.name, 'Lunch');
    assert.equal(summarizeIntake(await listMealsForDay(database, nextDay)).protein_g.total, 25);
    assert.deepEqual(await listMealDays(database, '2026-12'), [day, nextDay]);
    await deleteMeal(database, id);
    assert.deepEqual(await listMealDays(database, '2026-12'), [day]);
    assert.equal((await getGroceryItem(database, groceryId)).quantity, 6);
    assert.equal((await getPreppedMeal(database, stockId)).servings_on_hand, 1);
  } finally {
    native.close();
  }
});
