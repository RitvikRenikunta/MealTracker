import type { SQLiteDatabase } from 'expo-sqlite';

import { runDatabaseOperation } from './operations';

export type GroceryItem = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
  brand: string | null;
  preparation: string | null;
  created_at: string;
  updated_at: string;
};

export type GroceryItemInput = Pick<GroceryItem, 'name' | 'quantity' | 'unit'>
  & Partial<Pick<GroceryItem, 'brand' | 'preparation'>>;

export function listGroceryItems(database: SQLiteDatabase) {
  return runDatabaseOperation(database, () => readGroceryItems(database));
}

export function readGroceryItems(database: SQLiteDatabase) {
  return database.getAllAsync<GroceryItem>(
    `SELECT * FROM grocery_items
     ORDER BY name COLLATE NOCASE, id`,
  );
}

export function getGroceryItem(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.getFirstAsync<GroceryItem>(
    'SELECT * FROM grocery_items WHERE id = ?', id,
  ));
}

export function saveGroceryItem(database: SQLiteDatabase, item: GroceryItemInput, id?: string) {
  return runDatabaseOperation(database, async () => {
    const name = item.name.trim();
    const unit = item.unit.trim();
    if (!name) throw new Error('Grocery item name is required.');
    if (!unit) throw new Error('Grocery item unit is required.');
    if (!Number.isFinite(item.quantity) || item.quantity < 0) {
      throw new Error('Grocery quantity must be a finite number zero or greater.');
    }
    if (id === undefined && item.quantity === 0) throw new Error('New grocery quantity must be greater than zero.');

    const now = new Date().toISOString();
    const values = [name, item.quantity, unit, item.brand?.trim() || null, item.preparation?.trim() || null];
    if (id !== undefined) {
      const result = await database.runAsync(
        `UPDATE grocery_items SET name = ?, quantity = ?, unit = ?, brand = ?, preparation = ?, updated_at = ?
         WHERE id = ?`,
        ...values, now, id,
      );
      if (!result.changes) throw new Error('Grocery item no longer exists.');
      return id;
    }

    const itemRow = await database.getFirstAsync<{ id: string }>(
      `INSERT INTO grocery_items (id, name, quantity, unit, brand, preparation, created_at, updated_at)
       VALUES (lower(hex(randomblob(16))), ?, ?, ?, ?, ?, ?, ?) RETURNING id`,
      ...values, now, now,
    );
    if (!itemRow) throw new Error('Grocery item could not be saved.');
    return itemRow.id;
  });
}

export function deleteGroceryItem(database: SQLiteDatabase, id: string) {
  return runDatabaseOperation(database, () => database.runAsync('DELETE FROM grocery_items WHERE id = ?', id));
}
