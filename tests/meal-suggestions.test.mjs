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
const { getGoals, saveGoals } = await import('../src/db/goals.ts');
const { deleteGroceryItem, getGroceryItem, listGroceryItems, saveGroceryItem } = await import('../src/db/groceryItems.ts');
const { listMealsForDay, logMeal, deleteMeal, getMeal } = await import('../src/db/meals.ts');
const { migrateDatabase } = await import('../src/db/migrations.ts');
const { deletePreppedMeal, getPreppedMeal, listPreppedMeals, savePreppedMeal } = await import('../src/db/preppedMeals.ts');
const { deleteRecipe, getRecipe, listSuggestionRecipes, saveRecipe } = await import('../src/db/recipes.ts');
const { portionNutrition, snapshotRecipe, summarizeIntake } = await import('../src/meals/nutrition.ts');
const { getSuggestionBudget, rankMealSuggestions } = await import('../src/meals/suggestions.ts');
const { parseQuantity } = await import('../src/nutrition.ts');
hook.deregister();

const goals = { effective_date: '2026-12-01', calorie_cap_kcal: 2000, protein_min_g: 130 };
const total = (kcal, protein, complete = true) => ({
  kcal: { total: kcal, complete }, protein_g: { total: protein, complete },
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

test('uses one SQLite query, rejects partial nutrition, and updates after recipe and log changes', async () => {
  const native = new DatabaseSync(':memory:');
  let queries = 0;
  const database = useSQLite(native, () => { queries += 1; });
  try {
    await migrateDatabase(database);
    await saveGoals(database, goals.effective_date, { calorie_cap_kcal: 450, protein_min_g: 30 });
    const suggestionRecipe = recipeInput('Dinner', 430, 32);
    const id = await saveRecipe(database, suggestionRecipe);
    await saveRecipe(database, {
      ...recipeInput('Incomplete', 10, 60), ingredients: [ingredient(10, 60), ingredient(0, null)],
    });
    const before = queries;
    const candidates = await listSuggestionRecipes(database);
    assert.equal(queries - before, 1);
    const day = goals.effective_date;
    const settings = await getGoals(database, day);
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
    const recipeId = await saveRecipe(database, recipeInput('Chili', 400, 32));
    const logId = await logMeal(database, recipeId, goals.effective_date, { amount: 1, unit: 'serving' });

    failVersionUpdate = false;
    await migrateDatabase(database);
    assert.equal((await database.getFirstAsync('PRAGMA user_version')).user_version, 4);
    assert.equal((await getRecipe(database, recipeId)).name, 'Chili');
    assert.equal((await getMeal(database, logId)).snapshot.name, 'Chili');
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
  } finally {
    if (native.isOpen) native.close();
    unlinkSync(path);
    rmdirSync(directory);
  }
});

test('validates inventory edits and lists stock first with deterministic order', async () => {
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
    const originalEggs = await getGroceryItem(database, eggsId);
    assert.equal(originalEggs.quantity, 6);
    assert.equal((await getPreppedMeal(database, soupId)).servings_on_hand, 0.5);

    await saveGroceryItem(database, { ...eggs, quantity: 0 }, eggsId);
    const eggsRow = await getGroceryItem(database, eggsId);
    assert.deepEqual({ ...eggsRow }, {
      id: eggsId, name: 'eggs', quantity: 0, unit: 'each', brand: null, preparation: 'raw',
      created_at: originalEggs.created_at, updated_at: new Date(eggsRow.updated_at).toISOString(),
    });
    const flour = { name: 'Flour', quantity: 1.5, unit: 'cups' };
    const flourIds = await Promise.all([
      saveGroceryItem(database, flour),
      saveGroceryItem(database, { ...flour, name: 'flour' }),
    ]);
    await saveGroceryItem(database, { name: 'Zucchini', quantity: 1, unit: 'each' });
    await savePreppedMeal(database, { name: 'Chili', servings_on_hand: 0 });
    const before = queries;
    const items = await listGroceryItems(database);
    const meals = await listPreppedMeals(database);
    assert.equal(queries - before, 2);
    assert.deepEqual(items.slice(0, 2).map(item => item.id), flourIds.sort());
    assert.deepEqual(items.slice(2).map(item => item.name), ['Zucchini', 'eggs']);
    assert.deepEqual(meals.map(meal => meal.name), ['Soup', 'Chili']);

    await deleteGroceryItem(database, eggsId);
    await deletePreppedMeal(database, soupId);
    assert.equal(await getGroceryItem(database, eggsId), null);
    assert.equal(await getPreppedMeal(database, soupId), null);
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
