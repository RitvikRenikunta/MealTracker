import type { SQLiteDatabase } from 'expo-sqlite';

import type { SuggestionRecipe } from '../meals/suggestions';
import { nutrients, type NutrientValues } from '../nutrition';
import { preparationKey, readFoodSource, resolveFood, type FoodSource } from '../usda/conversion';
import { runDatabaseOperation } from './operations';

export type RecipeSummary = {
  id: string;
  name: string;
  servings: number;
};

export type IngredientInput = NutrientValues & {
  id?: string;
  name: string;
  quantity_text: string;
  quantity: number;
  unit: string;
  brand: string | null;
  preparation: string | null;
  required?: boolean;
  foodSource?: FoodSource | null;
};

type RecipeFields = {
  name: string;
  servings: number;
  cooked_weight_g: number | null;
};

export type RecipeInput = RecipeFields & { ingredients: IngredientInput[]; instructions: string[] };
export type Recipe = RecipeFields & {
  id: string;
  last_logged_date: string | null;
  ingredients: (IngredientInput & { id: string; required: boolean; foodSource: FoodSource | null })[];
  instructions: { position: number; body: string }[];
};

export function listRecipes(database: SQLiteDatabase, search = '') {
  const term = search.trim().replace(/[\\%_]/g, character => `\\${character}`);
  return runDatabaseOperation(database, () => database.getAllAsync<RecipeSummary>(
    "SELECT id, name, servings FROM recipes WHERE name LIKE ? ESCAPE '\\' ORDER BY name COLLATE NOCASE, id",
    `%${term}%`,
  ));
}

export function getRecipeSummary(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.getFirstAsync<RecipeSummary>(
    'SELECT id, name, servings FROM recipes WHERE id = ?', id,
  ));
}

export function listSuggestionRecipes(database: SQLiteDatabase) {
  return runDatabaseOperation(database, async (): Promise<SuggestionRecipe[]> => {
    const rows = await database.getAllAsync<RecipeSummary & {
      ingredient_count: number; kcal_count: number; protein_count: number;
      kcal: number | null; protein_g: number | null;
    }>(`
      SELECT r.id, r.name, r.servings, COUNT(i.id) AS ingredient_count,
        COUNT(i.kcal) AS kcal_count, COUNT(i.protein_g) AS protein_count,
        SUM(i.kcal) AS kcal, SUM(i.protein_g) AS protein_g
      FROM recipes AS r
      LEFT JOIN recipe_ingredients AS i ON i.recipe_id = r.id
      GROUP BY r.id
    `);
    return rows.map(row => ({
      id: row.id,
      name: row.name,
      servings: row.servings,
      batch: [
        { ...nutrients[0], total: row.kcal, complete: row.ingredient_count > 0 && row.kcal_count === row.ingredient_count },
        { ...nutrients[1], total: row.protein_g, complete: row.ingredient_count > 0 && row.protein_count === row.ingredient_count },
      ],
    }));
  });
}
export function getRecipe(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, async (): Promise<Recipe | null> => {
    const recipe = await database.getFirstAsync<Omit<Recipe, 'ingredients' | 'instructions'>>(
      `SELECT r.id, r.name, r.servings, r.cooked_weight_g,
        (SELECT MAX(m.local_date) FROM meal_logs AS m WHERE m.recipe_id = r.id) AS last_logged_date
       FROM recipes AS r WHERE r.id = ?`,
      id,
    );
    if (!recipe) return null;

    const rows = await database.getAllAsync<Omit<Recipe['ingredients'][number], 'foodSource' | 'required'> & {
      required: 0 | 1; snapshot_json: string | null;
    }>(
      `SELECT i.id, i.name, i.quantity_text, i.quantity, i.unit, i.brand, i.preparation, i.kcal, i.protein_g,
              i.fiber_g, i.fat_g, i.carbs_g, i.required, source.snapshot_json
       FROM recipe_ingredients AS i
       LEFT JOIN recipe_ingredient_food_sources AS source ON source.ingredient_id = i.id
       WHERE i.recipe_id = ? ORDER BY i.position`,
      id,
    );
    const instructions = await database.getAllAsync<Recipe['instructions'][number]>(
      'SELECT position, body FROM instructions WHERE recipe_id = ? ORDER BY position',
      id,
    );
    const ingredients = rows.map(({ snapshot_json, required, ...ingredient }) => ({
      ...ingredient,
      required: required === 1,
      foodSource: snapshot_json === null ? null : readFoodSource(snapshot_json),
    }));
    return { ...recipe, ingredients, instructions };
  });
}

function requirePositive(value: number) {
  if (!Number.isFinite(value) || value <= 0) throw new Error('Expected a positive amount.');
}

export function saveRecipe(database: SQLiteDatabase, recipe: RecipeInput, id?: string) {
  return runDatabaseOperation(database, async () => {
    requirePositive(recipe.servings);
    if (recipe.cooked_weight_g !== null) requirePositive(recipe.cooked_weight_g);
    if (!recipe.ingredients.length) throw new Error('A recipe needs an ingredient.');
    const ingredients = recipe.ingredients.map(input => {
      const ingredient = { ...input };
      requirePositive(ingredient.quantity);
      if (ingredient.foodSource) {
        const preparation = ingredient.preparation ?? '';
        const { food, conversion } = ingredient.foodSource;
        const resolved = resolveFood(food, { quantity: ingredient.quantity_text, unit: ingredient.unit, preparation }, conversion);
        if (!resolved || ingredient.foodSource.preparation !== preparationKey(preparation)) {
          throw new Error('Review the USDA food and conversion for this ingredient.');
        }
        Object.assign(ingredient, resolved.values, { foodSource: resolved.source });
      }
      if (ingredient.kcal == null) throw new Error('Calories are required for each ingredient.');
      if (ingredient.protein_g == null) throw new Error('Protein is required for each ingredient.');
      for (const { key } of nutrients) {
        const value = ingredient[key];
        if (value !== null && (!Number.isFinite(value) || value < 0)) {
          throw new Error('Nutrient amounts must be non-negative and finite.');
        }
      }
      return ingredient;
    });

    let recipeId = id;
    const now = new Date().toISOString();
    await database.withTransactionAsync(async () => {
      const fields = [recipe.name.trim(), recipe.servings, recipe.cooked_weight_g, now];
      if (recipeId === undefined) {
        const inserted = await database.getFirstAsync<{ id: string }>(
          `INSERT INTO recipes (id, name, servings, cooked_weight_g, updated_at, created_at)
           VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?) RETURNING id`,
          ...fields, now,
        );
        if (!inserted) throw new Error('Recipe could not be created.');
        recipeId = inserted.id;
      } else {
        const updated = await database.runAsync(
          'UPDATE recipes SET name = ?, servings = ?, cooked_weight_g = ?, updated_at = ? WHERE id = ?',
          ...fields, recipeId,
        );
        if (!updated.changes) throw new Error('Recipe no longer exists.');
        await database.runAsync('DELETE FROM recipe_ingredients WHERE recipe_id = ?', recipeId);
        await database.runAsync('DELETE FROM instructions WHERE recipe_id = ?', recipeId);
      }

      for (const [index, body] of recipe.instructions.entries()) {
        const instruction = body.trim();
        if (!instruction) throw new Error('Instruction text is required.');
        await database.runAsync(
          'INSERT INTO instructions (recipe_id, position, body) VALUES (?, ?, ?)',
          recipeId, index + 1, instruction,
        );
      }

      for (const [position, ingredient] of ingredients.entries()) {
        const inserted = await database.getFirstAsync<{ id: string }>(
          `INSERT INTO recipe_ingredients
             (id, recipe_id, position, name, quantity_text, quantity, unit, brand, preparation,
              kcal, protein_g, fiber_g, fat_g, carbs_g, required)
           VALUES (coalesce(?, lower(hex(randomblob(16)))), ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
          ingredient.id ?? null, recipeId, position, ingredient.name.trim(),
          ingredient.quantity_text, ingredient.quantity, ingredient.unit.trim(),
          ingredient.brand, ingredient.preparation, ingredient.kcal, ingredient.protein_g,
          ingredient.fiber_g, ingredient.fat_g, ingredient.carbs_g, Number(ingredient.required ?? true),
        );
        if (!inserted) throw new Error('Ingredient could not be saved.');
        if (ingredient.foodSource) {
          await database.runAsync(
            'INSERT INTO recipe_ingredient_food_sources (ingredient_id, snapshot_json) VALUES (?, ?)',
            inserted.id, JSON.stringify(ingredient.foodSource),
          );
        }
      }
    });
    if (recipeId === undefined) throw new Error('Recipe could not be saved.');
    return recipeId;
  });
}

export function deleteRecipe(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.runAsync('DELETE FROM recipes WHERE id = ?', id));
}
