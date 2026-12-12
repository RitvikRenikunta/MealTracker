import { existsSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { normalizeFood } from '../server/usda/normalize.mjs';

const [foundationPath, legacyPath, output] = process.argv.slice(2);
if (!foundationPath || !legacyPath || !output || existsSync(output)) {
  throw new Error('Usage: node scripts/build-usda-catalog.mjs FOUNDATION.json LEGACY.json NEW_OUTPUT.db');
}

const sources = [
  { path: foundationPath, key: 'FoundationFoods', type: 'Foundation', release: '2026-10-29' },
  { path: legacyPath, key: 'SRLegacyFoods', type: 'SR Legacy', release: '2018-04-01' },
];
const database = new DatabaseSync(output);
try {
  database.exec(`
    CREATE TABLE foods (
      id INTEGER PRIMARY KEY,
      description TEXT NOT NULL,
      data_type TEXT NOT NULL CHECK (data_type IN ('Foundation', 'SR Legacy')),
      details_json TEXT NOT NULL
    ) STRICT;
    BEGIN;
  `);
  const insert = database.prepare('INSERT INTO foods VALUES (?, ?, ?, ?)');
  for (const { path, key, type, release } of sources) {
    const rows = JSON.parse(readFileSync(path, 'utf8'))[key];
    if (!Array.isArray(rows) || !rows.length) throw new Error(`No ${key} records in ${path}`);
    for (const row of rows) {
      const food = normalizeFood(row, `${release}T00:00:00.000Z`);
      if (!food || food.dataType !== type) throw new Error(`Invalid ${key} record ${row.fdcId}`);
      insert.run(food.fdcId, food.description, food.dataType, JSON.stringify(food));
    }
    console.log(`${type}: ${rows.length} foods`);
  }
  database.exec('COMMIT; VACUUM;');
} finally {
  database.close();
}
