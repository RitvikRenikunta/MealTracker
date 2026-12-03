import type { SQLiteDatabase } from 'expo-sqlite';

import { loadRecipeGroceryStock } from './groceryStock';
import { listPreppedMeals } from './preppedMeals';
import { listSuggestionRecipes } from './recipes';

export async function loadSuggestionInputs(database: SQLiteDatabase) {
  const [recipes, groceries, preppedMeals] = await Promise.all([
    listSuggestionRecipes(database),
    loadRecipeGroceryStock(database),
    listPreppedMeals(database),
  ]);
  return { recipes, ...groceries, preppedMeals };
}
