import type { SQLiteDatabase } from 'expo-sqlite';

import { isFoodDetails, type FoodIdentity } from './food';

type CatalogFood = Pick<FoodIdentity, 'fdcId' | 'description'> & { dataType: 'Foundation' | 'SR Legacy' };
const pageSize = 20;

export async function searchFoods(database: SQLiteDatabase, query: string, page: number) {
  const term = query.trim().toLowerCase();
  if (term.length < 2) return { results: [], nextPage: null };
  const words = term.split(/\s+/);
  const rows = await database.getAllAsync<CatalogFood>(`
    SELECT id AS fdcId, description, data_type AS dataType FROM foods
    WHERE ${words.map(() => 'instr(lower(description), ?) > 0').join(' AND ')}
    ORDER BY CASE WHEN lower(description) = ? THEN 0 WHEN instr(lower(description), ?) = 1 THEN 1 ELSE 2 END,
      data_type, description COLLATE NOCASE, id
    LIMIT ? OFFSET ?`, ...words, term, term, pageSize + 1, (page - 1) * pageSize);
  const results: FoodIdentity[] = rows.slice(0, pageSize).map(row => ({ ...row, brand: null, preparation: null }));
  return { results, nextPage: rows.length > pageSize ? page + 1 : null };
}

export async function fetchFood(database: SQLiteDatabase, id: number) {
  const row = await database.getFirstAsync<{ details_json: string }>('SELECT details_json FROM foods WHERE id = ?', id);
  const food: unknown = row ? JSON.parse(row.details_json) : null;
  if (isFoodDetails(food) && food.fdcId === id) return food;
  throw new Error('This USDA record is unavailable. Choose another food or enter nutrition manually.');
}
