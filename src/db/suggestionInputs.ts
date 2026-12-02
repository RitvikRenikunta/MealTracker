import type { SQLiteDatabase } from 'expo-sqlite';

import type { StockIngredient } from '../meals/stock';
import { readFoodSource } from '../usda/conversion';
import { listGroceryItems } from './groceryItems';
import { runDatabaseOperation } from './operations';
import { listPreppedMeals } from './preppedMeals';
import { listSuggestionRecipes } from './recipes';

async function listIngredients(database: SQLiteDatabase) {
  return runDatabaseOperation(database, async () => {
    const rows = await database.getAllAsync<Omit<StockIngredient, 'foodSource'> & {
      recipe_id: string;
      snapshot_json: string | null;
    }>(`
      SELECT i.recipe_id, i.name, i.quantity, i.unit, i.brand, i.preparation, source.snapshot_json
      FROM recipe_ingredients AS i
      LEFT JOIN recipe_ingredient_food_sources AS source ON source.ingredient_id = i.id
      ORDER BY i.recipe_id, i.position
    `);
    const ingredients = new Map<string, StockIngredient[]>();
    for (const { recipe_id, snapshot_json, ...row } of rows) {
      const ingredient = { ...row, foodSource: snapshot_json ? readFoodSource(snapshot_json) : null };
      const recipeIngredients = ingredients.get(recipe_id);
      if (recipeIngredients) recipeIngredients.push(ingredient);
      else ingredients.set(recipe_id, [ingredient]);
    }
    return ingredients;
  });
}

export async function loadSuggestionInputs(database: SQLiteDatabase) {
  const [recipes, ingredients, groceries, preppedMeals] = await Promise.all([
    listSuggestionRecipes(database),
    listIngredients(database),
    listGroceryItems(database),
    listPreppedMeals(database),
  ]);
  return { recipes, ingredients, groceries, preppedMeals };
}
