import type { SQLiteDatabase } from 'expo-sqlite';

const migrations = [
  `
    CREATE TABLE recipes (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      instructions TEXT,
      servings REAL NOT NULL CHECK (servings > 0),
      cooked_weight_g REAL CHECK (cooked_weight_g > 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE recipe_ingredients (
      id TEXT PRIMARY KEY,
      recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position >= 0),
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      quantity_text TEXT NOT NULL CHECK (length(trim(quantity_text)) > 0),
      quantity REAL NOT NULL CHECK (quantity > 0),
      unit TEXT NOT NULL CHECK (length(trim(unit)) > 0),
      brand TEXT,
      preparation TEXT,
      kcal REAL CHECK (kcal >= 0),
      protein_g REAL CHECK (protein_g >= 0),
      fiber_g REAL CHECK (fiber_g >= 0),
      fat_g REAL CHECK (fat_g >= 0),
      carbs_g REAL CHECK (carbs_g >= 0),
      UNIQUE (recipe_id, position)
    ) STRICT;

    CREATE TABLE goal_history (
      effective_date TEXT PRIMARY KEY CHECK (
        date(effective_date, '+0 days') IS effective_date
      ),
      calorie_cap_kcal REAL NOT NULL CHECK (calorie_cap_kcal > 0),
      protein_min_g REAL NOT NULL CHECK (protein_min_g > 0),
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE meal_logs (
      id TEXT PRIMARY KEY,
      recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
      local_date TEXT NOT NULL CHECK (date(local_date, '+0 days') IS local_date),
      portion_amount REAL NOT NULL CHECK (portion_amount > 0),
      portion_unit TEXT NOT NULL CHECK (portion_unit IN ('serving', 'g')),
      recipe_name_snapshot TEXT NOT NULL CHECK (length(trim(recipe_name_snapshot)) > 0),
      batch_servings_snapshot REAL NOT NULL CHECK (batch_servings_snapshot > 0),
      batch_weight_g_snapshot REAL CHECK (batch_weight_g_snapshot > 0),
      batch_kcal_snapshot REAL CHECK (batch_kcal_snapshot >= 0),
      batch_protein_g_snapshot REAL CHECK (batch_protein_g_snapshot >= 0),
      batch_fiber_g_snapshot REAL CHECK (batch_fiber_g_snapshot >= 0),
      batch_fat_g_snapshot REAL CHECK (batch_fat_g_snapshot >= 0),
      batch_carbs_g_snapshot REAL CHECK (batch_carbs_g_snapshot >= 0),
      kcal_complete INTEGER NOT NULL CHECK (kcal_complete IN (0, 1)),
      protein_complete INTEGER NOT NULL CHECK (protein_complete IN (0, 1)),
      fiber_complete INTEGER NOT NULL CHECK (fiber_complete IN (0, 1)),
      fat_complete INTEGER NOT NULL CHECK (fat_complete IN (0, 1)),
      carbs_complete INTEGER NOT NULL CHECK (carbs_complete IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      CHECK (portion_unit = 'serving' OR batch_weight_g_snapshot IS NOT NULL),
      CHECK (kcal_complete = 0 OR batch_kcal_snapshot IS NOT NULL),
      CHECK (protein_complete = 0 OR batch_protein_g_snapshot IS NOT NULL),
      CHECK (fiber_complete = 0 OR batch_fiber_g_snapshot IS NOT NULL),
      CHECK (fat_complete = 0 OR batch_fat_g_snapshot IS NOT NULL),
      CHECK (carbs_complete = 0 OR batch_carbs_g_snapshot IS NOT NULL)
    ) STRICT;

    CREATE INDEX meal_logs_local_date_created_at ON meal_logs (local_date, created_at);
    CREATE INDEX meal_logs_recipe_id_created_at ON meal_logs (recipe_id, created_at);
  `,
  `
    CREATE TABLE instructions (
      recipe_id TEXT NOT NULL REFERENCES recipes(id) ON DELETE CASCADE,
      position INTEGER NOT NULL CHECK (position > 0),
      body TEXT NOT NULL CHECK (length(trim(body, char(9, 10, 13, 32))) > 0),
      PRIMARY KEY (recipe_id, position)
    ) STRICT;

    INSERT INTO instructions (recipe_id, position, body)
      SELECT id, 1, instructions FROM recipes
      WHERE length(trim(instructions, char(9, 10, 13, 32))) > 0;

    ALTER TABLE recipes DROP COLUMN instructions;
  `,
  `
    CREATE TABLE recipe_ingredient_food_sources (
      ingredient_id TEXT PRIMARY KEY NOT NULL REFERENCES recipe_ingredients(id) ON DELETE CASCADE,
      snapshot_json TEXT NOT NULL CHECK (json_valid(snapshot_json))
    ) STRICT;
  `,
  `
    CREATE TABLE grocery_items (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      quantity REAL NOT NULL CHECK (quantity >= 0),
      unit TEXT NOT NULL CHECK (length(trim(unit)) > 0),
      brand TEXT,
      preparation TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE TABLE prepped_meals (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      servings_on_hand REAL NOT NULL CHECK (servings_on_hand >= 0),
      recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE INDEX prepped_meals_recipe_id ON prepped_meals (recipe_id);
  `,
  `
    ALTER TABLE meal_logs ADD COLUMN source TEXT NOT NULL DEFAULT 'recipe'
      CHECK (source IN ('recipe', 'ate_out'));
  `,
  `
    CREATE TABLE workouts (
      id TEXT PRIMARY KEY,
      local_date TEXT NOT NULL CHECK (date(local_date, '+0 days') IS local_date),
      activity TEXT NOT NULL CHECK (length(trim(activity)) > 0),
      duration_minutes REAL NOT NULL CHECK (duration_minutes > 0),
      calories_burned_kcal REAL CHECK (calories_burned_kcal >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    CREATE INDEX workouts_local_date_created_at ON workouts (local_date, created_at, id);
  `,
  `
    ALTER TABLE meal_logs ADD COLUMN local_time TEXT
      CHECK (local_time IS NULL OR (local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND local_time < '24:00'));

    DROP INDEX meal_logs_local_date_created_at;
    CREATE INDEX meal_logs_local_date_local_time ON meal_logs (local_date, local_time, created_at DESC, id DESC);
  `,
  `
    CREATE TABLE meal_logs_required_time (
      id TEXT PRIMARY KEY,
      recipe_id TEXT REFERENCES recipes(id) ON DELETE SET NULL,
      local_date TEXT NOT NULL CHECK (date(local_date, '+0 days') IS local_date),
      portion_amount REAL NOT NULL CHECK (portion_amount > 0),
      portion_unit TEXT NOT NULL CHECK (portion_unit IN ('serving', 'g')),
      recipe_name_snapshot TEXT NOT NULL CHECK (length(trim(recipe_name_snapshot)) > 0),
      batch_servings_snapshot REAL NOT NULL CHECK (batch_servings_snapshot > 0),
      batch_weight_g_snapshot REAL CHECK (batch_weight_g_snapshot > 0),
      batch_kcal_snapshot REAL CHECK (batch_kcal_snapshot >= 0),
      batch_protein_g_snapshot REAL CHECK (batch_protein_g_snapshot >= 0),
      batch_fiber_g_snapshot REAL CHECK (batch_fiber_g_snapshot >= 0),
      batch_fat_g_snapshot REAL CHECK (batch_fat_g_snapshot >= 0),
      batch_carbs_g_snapshot REAL CHECK (batch_carbs_g_snapshot >= 0),
      kcal_complete INTEGER NOT NULL CHECK (kcal_complete IN (0, 1)),
      protein_complete INTEGER NOT NULL CHECK (protein_complete IN (0, 1)),
      fiber_complete INTEGER NOT NULL CHECK (fiber_complete IN (0, 1)),
      fat_complete INTEGER NOT NULL CHECK (fat_complete IN (0, 1)),
      carbs_complete INTEGER NOT NULL CHECK (carbs_complete IN (0, 1)),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      source TEXT NOT NULL DEFAULT 'recipe' CHECK (source IN ('recipe', 'ate_out')),
      local_time TEXT NOT NULL CHECK (local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND local_time < '24:00'),
      CHECK (portion_unit = 'serving' OR batch_weight_g_snapshot IS NOT NULL),
      CHECK (kcal_complete = 0 OR batch_kcal_snapshot IS NOT NULL),
      CHECK (protein_complete = 0 OR batch_protein_g_snapshot IS NOT NULL),
      CHECK (fiber_complete = 0 OR batch_fiber_g_snapshot IS NOT NULL),
      CHECK (fat_complete = 0 OR batch_fat_g_snapshot IS NOT NULL),
      CHECK (carbs_complete = 0 OR batch_carbs_g_snapshot IS NOT NULL)
    ) STRICT;

    INSERT INTO meal_logs_required_time
      SELECT id, recipe_id, local_date, portion_amount, portion_unit, recipe_name_snapshot,
        batch_servings_snapshot, batch_weight_g_snapshot, batch_kcal_snapshot, batch_protein_g_snapshot,
        batch_fiber_g_snapshot, batch_fat_g_snapshot, batch_carbs_g_snapshot, kcal_complete, protein_complete,
        fiber_complete, fat_complete, carbs_complete, created_at, updated_at, source,
        COALESCE(local_time, strftime('%H:%M', created_at, 'localtime'), '00:00')
      FROM meal_logs;

    DROP TABLE meal_logs;
    ALTER TABLE meal_logs_required_time RENAME TO meal_logs;
    CREATE INDEX meal_logs_local_date_local_time ON meal_logs (local_date, local_time, created_at DESC, id DESC);
    CREATE INDEX meal_logs_recipe_id_created_at ON meal_logs (recipe_id, created_at);
  `,
  `
    CREATE TABLE workouts_required_time (
      id TEXT PRIMARY KEY,
      local_date TEXT NOT NULL CHECK (date(local_date, '+0 days') IS local_date),
      local_time TEXT NOT NULL CHECK (local_time GLOB '[0-2][0-9]:[0-5][0-9]' AND local_time < '24:00'),
      activity TEXT NOT NULL CHECK (length(trim(activity)) > 0),
      duration_minutes REAL NOT NULL CHECK (duration_minutes > 0),
      calories_burned_kcal REAL CHECK (calories_burned_kcal >= 0),
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    ) STRICT;

    INSERT INTO workouts_required_time (id, local_date, local_time, activity, duration_minutes,
      calories_burned_kcal, created_at, updated_at)
      SELECT id, local_date, COALESCE(strftime('%H:%M', created_at, 'localtime'), '00:00'),
        activity, duration_minutes, calories_burned_kcal, created_at, updated_at
      FROM workouts;

    DROP TABLE workouts;
    ALTER TABLE workouts_required_time RENAME TO workouts;
    CREATE INDEX workouts_local_date_created_at ON workouts (local_date DESC, created_at DESC, id DESC);
    CREATE INDEX workouts_local_date_local_time ON workouts (local_date, local_time ASC, created_at DESC, id DESC);
  `,
  `
    DELETE FROM grocery_items WHERE quantity = 0;
    DELETE FROM prepped_meals WHERE servings_on_hand = 0;

    CREATE TRIGGER remove_depleted_grocery
    AFTER UPDATE OF quantity ON grocery_items
    WHEN NEW.quantity = 0
    BEGIN
      DELETE FROM grocery_items WHERE id = NEW.id;
    END;

    CREATE TRIGGER remove_depleted_prepped_meal
    AFTER UPDATE OF servings_on_hand ON prepped_meals
    WHEN NEW.servings_on_hand = 0
    BEGIN
      DELETE FROM prepped_meals WHERE id = NEW.id;
    END;
  `,
  `
    ALTER TABLE recipe_ingredients ADD COLUMN required INTEGER NOT NULL DEFAULT 1 CHECK (required IN (0, 1));
  `,
  `
    CREATE TABLE custom_foods (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL CHECK (length(trim(name)) > 0),
      kcal REAL NOT NULL CHECK (kcal >= 0),
      protein_g REAL NOT NULL CHECK (protein_g >= 0),
      fiber_g REAL CHECK (fiber_g >= 0),
      fat_g REAL CHECK (fat_g >= 0),
      carbs_g REAL CHECK (carbs_g >= 0),
      created_at TEXT NOT NULL
    ) STRICT;
  `,
];

export async function migrateDatabase(database: SQLiteDatabase) {
  const version = await database.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version',
  );

  if (!version || version.user_version < 0 || version.user_version > migrations.length) {
    throw new Error('This app version cannot open the MealTracker database schema.');
  }

  await database.execAsync('PRAGMA foreign_keys = ON; PRAGMA journal_mode = WAL;');

  // SQLiteProvider awaits initialization before exposing this connection.
  for (let index = version.user_version; index < migrations.length; index += 1) {
    await database.withTransactionAsync(async () => {
      await database.execAsync(migrations[index]);
      await database.execAsync(`PRAGMA user_version = ${index + 1};`);
    });
  }
}
