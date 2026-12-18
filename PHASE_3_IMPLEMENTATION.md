# MealTracker Phase 3 implementation spec

Phase 3 adds an offline **Inventory** tab and uses its stock levels to improve suggestions on Today. It follows the [MealTracker roadmap](./MEALTRACKER_PLAN.md) and builds on [Phase 2 meal suggestions](./PHASE_2_IMPLEMENTATION.md). One serving remains the unit of evaluation for suggestions.

## Inventory tab

Add **Inventory** alongside Today, Recipes, and History in the Expo Router tab layout. Put **Groceries / Items** first and **Prepped Meals** second. Show a separate in-stock count in each section. An in-stock count is the number of listed entries with a quantity greater than zero. Each row shows its own quantity and unit.

| Section | Row | Add and edit form |
| --- | --- | --- |
| **Groceries / Items** | Ingredient name, quantity and unit, and optional brand or preparation. Examples include `6 eggs`, `2 cans of tomatoes`, and `1.5 cups of cooked rice`. | Name, quantity, unit, optional brand, and optional preparation. Use **Add grocery item** to open the form. |
| **Prepped Meals** | Dish name, servings on hand, and the saved recipe name when linked. Examples include `3 servings of chili` and `½ serving of soup`. | Name, servings on hand, and an optional saved recipe selected from the local recipe library. Use **Add prepped meal** to open the form. |

- Give each section an empty state and its own add action. Tap a row to edit it. Show **Out of stock** on zero-quantity entries and keep them available for restocking.
- Users update stock manually as they shop, cook, or eat. Saving an edit replaces the quantity with the total now on hand. Accept zero, whole numbers, decimals, and fractions. Require a nonblank name and, for groceries, a nonblank unit. Reject negative, non-finite, and unparseable quantities. Keep the draft and show a field error when validation fails. Disable duplicate saves while a write is pending.
- Confirm permanent removal of an inventory entry. Use Inventory for manual stock corrections, including after a meal log is edited or deleted.
- A prepped meal can be tracked by name alone. An optional saved recipe link lets it supply a serving for Today’s suggestions. Use the linked recipe’s current nutrition for eligibility and the log preview. Let the user replace or clear the link in the stock form. If the recipe is deleted, keep the prepped meal and its quantity in Inventory. [Expo Router for SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/router/)
- In the recipe detail, **Create meal** opens a prepped meal form with the recipe name and batch yield filled in. Confirm a positive serving count to add a new linked entry to **Inventory → Prepped Meals** and deduct matching groceries for that serving count in the same transaction. If you override a shortage, any matched stock is still deducted. Log food eaten from Today or History.

## Offline SQLite storage

Extend the existing `mealtracker.db` with a version 4 migration. Create two empty tables, `grocery_items` and `prepped_meals`, for new and upgraded installs. Run both table creations and the schema version update in the same migration transaction. Keeping both tables in the same database lets prepped meals reference recipes through a foreign key and lets Phase 4 back up the inventory with the rest of the app data. [Expo SQLite for SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)

| Table | Fields and constraints |
| --- | --- |
| `grocery_items` | `id`, `name`, `quantity`, `unit`, optional `brand` and `preparation`, `created_at`, and `updated_at`. Require a nonblank unit and a non-negative `REAL` quantity. |
| `prepped_meals` | `id`, `name`, `servings_on_hand`, optional `recipe_id`, `created_at`, and `updated_at`. Require a non-negative `REAL` serving count. The recipe link references `recipes(id)` with `ON DELETE SET NULL`. |

Both tables use stable text primary keys, trimmed nonblank names, and UTC timestamps. Validate finite quantities in the repository before writing. Use the existing database operation queue and bound parameters for add, edit, and delete. Read one query per section, ordered by in-stock status, name, and stable ID. Index `prepped_meals.recipe_id` for lookups and foreign key updates. After a successful write, refresh Inventory from SQLite and re-read stock when Today regains focus. If a write fails, keep the form values and offer retry. Include both tables in Phase 4 backup and restore.

## How inventory affects Today’s suggestions

### Check nutrition first

Keep the Phase 2 eligibility rules. Use today’s local date, current calorie cap, logged intake, and protein minimum. A candidate is one serving of a saved recipe with complete calorie and protein values, a positive protein contribution, and calories within the remaining budget. Keep the existing status messages for missing goals, incomplete daily nutrition, protein already met, or intake already over the cap.

### Check stock for each eligible recipe

1. **Already prepped.** Sum available servings from prepped entries linked to this recipe. At least one serving makes the option ready to eat. For example, two linked entries of half a serving each cover one suggestion. Use the recipe ID as the link. Display the prepped label if groceries also cover the serving.
2. **Ready to cook.** Divide each ingredient’s batch quantity by the recipe yield. Compare those one-serving requirements with the grocery inventory. Match trimmed, case-insensitive ingredient names and use brand and preparation when the recipe specifies them. Treat missing details that prevent a reliable match as needing confirmation. In particular, handle raw and cooked ingredients as different preparations.
3. **Compare amounts.** Use matching units or standard conversions within the same dimension, such as kilograms to grams. Use a saved food-specific conversion for comparisons like cups to grams when it applies to the matched food and preparation. Flag an unresolved comparison as **Check measurement**. Combine compatible stock quantities, aggregate repeated recipe requirements, and ensure each stock quantity is counted only once per candidate.
4. **Show shortages.** When comparable stock falls short, show the difference in the recipe’s unit where practical, such as `1 egg short`. For an unresolved comparison, show what to check, such as `Check measurement for rice: ½ cup needed, stock saved in grams`. Use the available measurements for the display and leave ambiguous comparisons for the user to confirm.

### Rank, display, and refresh

- Classify all nutrition-eligible recipes before taking the top three. Put **Already prepped** first, then **Ready to cook**, then the remaining eligible recipes. Keep the existing Phase 2 nutrition ranking within each group.
- For recipes that need ingredients or measurement confirmation, show the shortages or what to check. Display the recipe name, one-serving calories and protein, and any remaining protein gap.
- Keep **View recipe** and **Log this portion**. Load current recipe nutrition into the existing one-serving log form and require confirmation to save the meal log.
- Confirming a log from an **Already prepped** suggestion deducts the logged amount from stock linked to that recipe. Use the recipe’s cooked weight and yield to convert grams to servings. Deduct from the oldest entries first. Save the log and stock deduction in the same SQLite transaction. If there is too little stock at confirmation, keep the draft and ask for a smaller portion or a stock update.
- Fetch candidate ingredients, recipe yields, and inventory in a fixed number of SQLite queries. Reuse the Phase 2 ranking and unit helpers. Refresh when Today regains focus after a stock, recipe, or goal edit, when the local date rolls over, and after meal log changes. Suggestions and stock comparisons run offline.

## Implementation and acceptance

1. **Storage and repository.** Upgrade a populated version 3 database to version 4. Verify both inventory tables exist and existing recipes and logs are readable. Add a linked prepped meal, delete its recipe, and verify the stock persists with its link cleared.
2. **Inventory screens.** Add `6 eggs`, `1.5 cups of rice`, and `3 servings of chili`. Check the separate in-stock counts. Change eggs to zero and chili to half a serving. Verify validation, restocking, and removal. Relaunch offline and confirm quantities and counts persist.
3. **Availability and ranking.** Verify a linked serving can be **Already prepped** with empty grocery stock. Change it to half a serving and verify **Ready to cook** appears if the ingredients cover one serving. With only one egg in stock and two needed, verify `1 egg short`. Test repeated ingredients, compatible unit conversions, and an ambiguous cups-to-grams comparison. Verify a stocked recipe below the earlier top-three cutoff can rise into the results. Verify a stocked recipe over the calorie budget is excluded.
4. **Release checks.** Run `npx expo lint`, `npx tsc --noEmit`, and `npm run test:suggestions` with the new inventory cases. On a physical iPhone, check both sections and suggestions offline, including larger text, VoiceOver, and logging from a suggestion.
