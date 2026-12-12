import type { SQLiteDatabase } from 'expo-sqlite';

import type { StockIngredient } from '../meals/stock';
import { readFoodSource } from '../usda/conversion';
import { readGroceryItems } from './groceryItems';
import { runDatabaseOperation } from './operations';

export async function readStockIngredients(database: SQLiteDatabase, recipeId?: string) {
  const rows = await database.getAllAsync<Omit<StockIngredient, 'foodSource' | 'required'> & {
    recipe_id: string;
    required: 0 | 1;
    snapshot_json: string | null;
  }>(`
    SELECT i.recipe_id, i.name, i.quantity, i.unit, i.brand, i.preparation, i.required, source.snapshot_json
    FROM recipe_ingredients AS i
    LEFT JOIN recipe_ingredient_food_sources AS source ON source.ingredient_id = i.id
    ${recipeId === undefined ? '' : 'WHERE i.recipe_id = ?'}
    ORDER BY i.recipe_id, i.position
  `, ...(recipeId === undefined ? [] : [recipeId]));
  const ingredients = new Map<string, StockIngredient[]>();
  for (const { recipe_id, snapshot_json, required, ...row } of rows) {
    const ingredient = { ...row, required: required === 1, foodSource: snapshot_json ? readFoodSource(snapshot_json) : null };
    const recipeIngredients = ingredients.get(recipe_id);
    if (recipeIngredients) recipeIngredients.push(ingredient);
    else ingredients.set(recipe_id, [ingredient]);
  }
  return ingredients;
}

export function loadRecipeGroceryStock(database: SQLiteDatabase) {
  return runDatabaseOperation(database, async () => {
    const ingredients = await readStockIngredients(database);
    const groceries = await readGroceryItems(database);
    return { ingredients, groceries };
  });
}
