import type { SQLiteDatabase } from 'expo-sqlite';
import { missingRequiredIngredientNutrients, nutrients, type NutrientValues } from '../nutrition';
import type { FoodDetails } from '../usda/food';
import { runDatabaseOperation } from './operations';

export function saveCustomFood(database: SQLiteDatabase, name: string, values: NutrientValues) {
  return runDatabaseOperation(database, async () => {
    if (!name.trim() || missingRequiredIngredientNutrients(values).length || nutrients.some(({ key }) => {
      const value = values[key];
      return value !== null && (!Number.isFinite(value) || value < 0);
    })) throw new Error('A name, calories, and protein are required.');
    await database.runAsync(`INSERT INTO custom_foods (name, kcal, protein_g, fiber_g, fat_g, carbs_g, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`, name.trim(), values.kcal, values.protein_g, values.fiber_g,
    values.fat_g, values.carbs_g, new Date().toISOString());
  });
}

export function searchCustomFoods(database: SQLiteDatabase, query: string, page: number) {
  return runDatabaseOperation(database, async () => {
    const words = query.trim().toLowerCase().split(/\s+/);
    const rows = await database.getAllAsync<NutrientValues & { id: number; name: string; created_at: string }>(`
      SELECT * FROM custom_foods WHERE ${words.map(() => 'instr(lower(name), ?) > 0').join(' AND ')}
      ORDER BY name COLLATE NOCASE, id LIMIT 21 OFFSET ?`, ...words, (page - 1) * 20);
    const results: FoodDetails[] = rows.slice(0, 20).map(({ id, name, created_at, ...values }) => ({
      fdcId: id, description: name, dataType: 'Custom', brand: null, preparation: null, fetchedAt: created_at,
      basis: { amount: 100, unit: 'g', kind: 'per100' }, nutrients: values, portions: [],
    }));
    return { results, nextPage: rows.length > 20 ? page + 1 : null };
  });
}
