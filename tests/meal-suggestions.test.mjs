import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';
import { extname } from 'node:path';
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
const { listMealsForDay, logMeal, deleteMeal } = await import('../src/db/meals.ts');
const { migrateDatabase } = await import('../src/db/migrations.ts');
const { getRecipe, listSuggestionRecipes, saveRecipe } = await import('../src/db/recipes.ts');
const { portionNutrition, snapshotRecipe, summarizeIntake } = await import('../src/meals/nutrition.ts');
const { getSuggestionBudget, rankMealSuggestions } = await import('../src/meals/suggestions.ts');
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

test('uses one SQLite query, rejects partial nutrition, and updates after recipe and log changes', async () => {
  const native = new DatabaseSync(':memory:');
  let queries = 0;
  const database = {
    async execAsync(sql) { native.exec(sql); },
    async getFirstAsync(sql, ...params) { return native.prepare(sql).get(...params) ?? null; },
    async getAllAsync(sql, ...params) { queries += 1; return native.prepare(sql).all(...params); },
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
