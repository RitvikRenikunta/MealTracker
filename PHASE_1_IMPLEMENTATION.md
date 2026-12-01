# MealTracker Phase 1 implementation spec

This spec expands Phase 1 of the [implementation plan](./MEALTRACKER_PLAN.md). On an iPhone, a user can set a calorie cap and protein minimum, save a recipe with exact ingredient measurements, log the portion they ate, and review their intake by calendar date. All Phase 1 features work offline after installation. Ingredient lookup and meal suggestions start in Phase 2. Workouts and backup start in Phase 3.

## Screens and behavior

| Screen | Phase 1 behavior |
| --- | --- |
| **Today** | Show the current local date, calorie and protein progress, and logged meals. **Log meal** opens a picker with recently logged recipes that still exist and a searchable library. Settings is reachable from this tab. |
| **Recipes** | List and search saved recipes by name. Open a recipe to see the ingredient amounts, optional instructions, yield, and all five nutrients per batch and per serving. Provide actions to create, edit, delete, and log. Confirm deletion and explain that earlier logs will remain in History. |
| **Recipe editor** | Require a name, at least one ingredient, and a positive serving yield. Each ingredient needs a name, amount, unit, and calories for that amount. Accept zero calories and leave the other nutrients optional. Accept optional brand and preparation state. Allow ingredient removal and preserve display order. Accept a positive cooked batch weight in grams and optional numbered instruction rows. Let the user add, edit, and remove rows. Each added row needs text before saving. |
| **Log meal** | Default to one serving and the date of the entry point. Let the user confirm a positive whole or fractional serving, or grams when the recipe has a cooked batch weight. Preview the portion's calories and protein. Existing entries offer portion and date edits and deletion. After saving a new entry, offer an **Undo** action that removes that entry. |
| **History** | Open a month calendar on the current local date. Allow month navigation and day selection. Indicate dates with meal entries and show the selected day's totals, meals, and portions below the calendar. **Log meal** uses the selected date. A day with no entries displays an empty state and zero intake. |
| **Settings** | Require both targets on first save. Allow later edits to either target and validate positive, finite numbers. Save changes with the current local calendar date as the effective date. |

Use Expo Router for the Today, Recipes, and History tabs under `src/app/`. Use stack routes for Settings, recipe detail and editor, and meal logging. Keep SQLite repositories, input parsing, and nutrition calculations outside the route tree. Use the same logging form and repository operations from Today, Recipes, and History. Provide field-specific validation, keep form input after a failed save, and disable the submit action while a save is pending.

## Local storage

### Database setup and lifecycle

- Add the SDK-compatible package with `npx expo install expo-sqlite`. Open one persistent database named `mealtracker.db` in Expo SQLite's default app directory. Open it through a root `SQLiteProvider` and finish setup in its initialization callback before showing screens that read or write data.
- Enable foreign-key enforcement on the database connection and WAL journal mode before running migrations. Track the schema with `PRAGMA user_version`. Run pending migrations in order through schema version 2 and update the version inside the same transaction as each migration. Version 2 moves each nonblank legacy instruction into one step and removes the original recipe column. If opening or migrating fails, show a retry state and preserve the file. Treat a newer schema version as an error and preserve the file.
- Use async queries with bound parameters for user values, including recipe searches. Route database operations through the repository layer and serialize access to the shared connection so reads and other writes cannot join an in-flight transaction. Save a recipe, its ingredients, and its instructions atomically. For logging, read the recipe and insert its snapshot within one transaction. Roll back failed writes and refresh affected screens after a commit.
- SQLite is the source of truth. Screen state holds in-progress edits and results from queries. Today's and historical totals are derived from logged rows. All personal data resides in the app's local storage. Explain in Settings that this version has no in-app backup or device sync and that deleting the app can remove its data. [Expo SQLite for SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)

### Version 2 schema

Use stable text IDs for recipes, ingredients, and meal logs. Store timestamps as UTC ISO strings for sorting or audit, and calendar dates as local `YYYY-MM-DD` strings. Store numeric quantities and nutrient amounts as SQLite `REAL` values. Validate finite values before writing and add database constraints for required fields, positive quantities, non-negative nutrients, and valid portion units.

| Table | Fields and constraints |
| --- | --- |
| `recipes` | `id` primary key, `name`, `servings`, optional `cooked_weight_g`, `created_at`, and `updated_at`. Servings and supplied cooked weights must be greater than zero. |
| `recipe_ingredients` | `id` primary key, `recipe_id` foreign key with `ON DELETE CASCADE`, `position`, `name`, `quantity_text`, parsed `quantity`, `unit`, optional `brand` and `preparation`, and nullable `kcal`, `protein_g`, `fiber_g`, `fat_g`, and `carbs_g`. Nutrients describe the full measured ingredient amount. Make `(recipe_id, position)` unique. |
| `instructions` | `recipe_id` foreign key with `ON DELETE CASCADE`, one-based `position`, and nonblank `body`. The primary key is `(recipe_id, position)`. Read instructions in position order. |
| `goal_history` | `effective_date` primary key, `calorie_cap_kcal`, `protein_min_g`, and `updated_at`. Saving again on the same date updates that row. For a selected date, read the latest row whose effective date is on or before it. A date before the first row has no applicable goal. |
| `meal_logs` | `id` primary key, nullable `recipe_id` foreign key with `ON DELETE SET NULL`, `local_date`, `portion_amount`, `portion_unit` (`serving` or `g`), `recipe_name_snapshot`, `batch_servings_snapshot`, optional `batch_weight_g_snapshot`, five nullable batch nutrient values, five nutrient completeness flags, `created_at`, and `updated_at`. The snapshot fields come from the recipe at logging time. |

Index meal logs by `(local_date, created_at)` for daily views and month queries, and by `(recipe_id, created_at)` for recipe history and the recent picker. Load month markers with one grouped query over the displayed month, and fetch the selected day's entries separately. Derive recent recipes from the latest logs that still reference existing recipes.

### Writes and history

- **Edit a recipe.** Commit the recipe fields, ingredients, and numbered instructions together. Existing meal snapshots stay as recorded. New logs use the current recipe and its current yield.
- **Delete a recipe.** Delete its ingredient and instruction rows with the recipe. Preserve old meal entries through their snapshots and remove the recipe from the picker.
- **Edit a log.** Update its date or portion and calculate intake from the saved snapshot. Allow conversion to grams only when that snapshot includes a cooked weight. Moving a log refreshes both the previous and new dates. Delete and Undo both remove the selected log by its ID.
- **Handle local dates.** Build date keys from local calendar components when users select a day. Avoid deriving a date key from a UTC timestamp. Refresh Today's selected date at local midnight and when the app returns to the foreground. Old log and goal dates remain as stored after time-zone changes.

## Nutrition and progress rules

1. **Ingredient amounts.** Parse decimal, fraction, and mixed-number inputs such as `0.5`, `1/2`, `½`, and `1 1/2` into positive quantities. Keep the original measurement text for the recipe. In Phase 1, the nutrient form asks for values for that exact amount. If the ingredient amount changes after nutrition was entered, ask the user to update, confirm, or clear those values before saving.
2. **Batch nutrition.** Calculate each nutrient independently. Sum the values entered for that nutrient and mark it complete only when every ingredient has a value. When every ingredient is blank for a nutrient, store or display it as unknown. An explicit zero counts as a known value.
3. **Portion nutrition.** Multiply the batch values by `servings eaten / batch servings` or `grams eaten / cooked batch grams`. Preserve the batch's completeness flags in the meal snapshot. Keep full numerical precision through calculations and round at display time.
4. **Daily totals.** Sum the known calories and protein across the day's logs, with a completeness flag for each metric. An empty day has zero intake. A day whose logged meals have no known value for a metric displays **Unknown** for that metric. If a metric has partial data, show the known subtotal with an **Incomplete** label. Suppress exact remaining amounts for incomplete metrics. A known subtotal can still establish that the calorie cap was exceeded or the protein minimum was met.
5. **Progress bars.** With a complete total and an applicable goal, fill each bar by `intake / target`, capped visually at 100%. Show the actual intake and target as text. For calories, show the amount remaining, **At limit**, or the amount over. For protein, show grams to go or **Goal met**. With incomplete totals, label the displayed fill as based on known intake. With no applicable goals, show intake and a prompt explaining that targets can be set in Settings.

## Implementation order

1. **Set up the baseline.** Configure ESLint and resolve the TypeScript errors from the starter `example/` files. Add Expo SQLite, initialization, schema version 1, and repositories.
2. **Build recipe and goal entry.** Implement input parsing, manual nutrient calculation, recipe search and detail, and dated goal settings. Verify persistence after relaunch.
3. **Connect the core loop.** Implement meal snapshots, logging and editing, progress bars, and calendar history. Verify shared update behavior across tabs.
4. **Verify on iPhone.** Run `npx expo lint` and `npx tsc --noEmit`. Test a physical iPhone from the Windows development setup. Use an EAS cloud development build if a standalone development client is needed. Verify larger text and VoiceOver on meal entry, the calendar, and both progress bars. [EAS Build setup](https://docs.expo.dev/build/setup/)

## Acceptance checks

| Scenario | Expected result |
| --- | --- |
| Save a four-serving, 800 g cooked batch with 1,200 kcal and 80 g protein. Log 1½ servings or 300 g. Edit the entry to ½ serving. | Either initial portion adds 450 kcal and 30 g protein. The edited entry contributes 150 kcal and 10 g protein. |
| Save an ingredient as `½ cup` with calories blank, then enter zero calories and zero protein and leave fiber blank. | The blank calories field blocks saving. After entering zero, the recipe saves and displays `½ cup`. Calories and protein are known zero for that ingredient, and fiber stays unknown. |
| Add three instructions, remove the middle one, and reopen the saved recipe. | The remaining instructions display as steps 1 and 2 in the same relative order. A recipe with no instructions can still be saved. |
| Log a meal, then change the recipe's name, yield, and nutrition. Edit the old meal's portion and delete the recipe. | The old meal uses the original name, yield, and nutrition even after the recipe is deleted. The recipe disappears from the picker. |
| Set a 2,000 kcal cap and a 130 g protein minimum. Log a complete day with 2,120 kcal and 140 g protein. | Today shows 2,120 kcal, `120 kcal over`, 140 g protein, and `Goal met`. |
| Change targets today and browse yesterday, today, and a date before the first goal. | Yesterday uses its prior targets, today uses the new targets, and the earlier date shows intake with no applicable targets. |
| Log multiple entries in airplane mode, relaunch the app, and move one log to yesterday. Change the device time zone. | Entries persist and retain their chosen dates. The two affected daily totals reflect the move. |
| Simulate a failed ingredient write during a recipe edit or a failed schema migration. | The prior recipe remains intact after rollback. A failed migration preserves stored data and the prior schema version. |
