# MealTracker implementation plan

Build an iPhone-first app where users save recipes with exact measurements, log the portions they eat, and track their daily calorie and protein targets. Develop on Windows with React Native, Expo SDK 58, Expo Router, and TypeScript. Store personal data on the device using Expo SQLite. Phase 2 completes the core meal tracking and lookup features. Phase 3 adds cooking inventory. Phase 4 adds workouts, backup, and beta distribution.

## Phase 1 — Recipes, goals, and daily logging

### Requirements

1. **Navigation.** Provide Today, Recipes, and History tabs, with Settings accessible from Today. Keep screens and layouts under `src/app/` and keep data access and calculation code outside the route tree.
2. **Goals.** Let the user set a daily calorie maximum in kcal and protein minimum in grams. Require positive, finite values. Let the user change either goal. A change applies starting on the user's current local calendar date. Earlier dates retain the targets that applied to them. Show intake totals with a prompt to set targets on dates with no applicable goals.
3. **Recipe editor.** Create, edit, and delete personal recipes. Require a name, at least one ingredient, and a positive batch yield in servings. Capture optional instructions and cooked batch weight. Store each ingredient's name, exact quantity and unit, plus brand and preparation state when provided. Support decimal and fractional measurements, including entries such as `½ cup`.
4. **Manual nutrition.** Let users enter calories, protein, fiber, fat, and carbs for each measured ingredient amount using package labels or other known values. Accept zero as a valid value and retain blank values as unknown. Calculate known totals for the batch and per serving, show where values are incomplete, and round only for display.
5. **Recipe library.** List and search recipes by name. Show measurements, instructions, yield, and batch and per-serving nutrition on the detail screen. Provide a **Log meal** action from the detail screen.
6. **Meal logging.** On Today, let users choose a saved or recently logged recipe, confirm a positive portion, and save it. Default to one serving. Accept fractional servings and accept grams when the recipe has a cooked batch weight. Save a snapshot of the recipe name, portion, and nutrition with the selected local calendar date. Let users change the portion or date on their entry or delete an accidental log. Portion edits recalculate from the nutrition captured at logging time.
7. **Today tracker.** Show logged meals and two progress bars. Calories show intake, cap, and remaining or over-cap kcal. Protein shows intake, minimum, and grams remaining or **Goal met**. Keep showing the actual totals after a bar fills. Flag totals as incomplete when any logged meal lacks the relevant nutrient value.
8. **Calendar history.** Provide month navigation and a selected-day view with meals, portions, and daily calorie and protein totals. Allow users to add a meal for the selected date and edit or delete earlier entries. Use the saved local calendar date for grouping so time-zone changes preserve the day the user selected.
9. **Persistence.** Store recipes, ingredients, goal history, and meal logs in SQLite with schema migrations. Store recipe changes and their ingredients together. Saving, editing, deleting, and reading local data must work offline and persist across app restarts.

### Acceptance criteria

- With a four-serving batch of 1,200 kcal and 80 g protein, logging 1½ servings adds 450 kcal and 30 g protein to Today. Editing that entry to ½ serving changes it to 150 kcal and 10 g protein.
- With daily targets of 2,000 kcal and 130 g protein, a day at 2,120 kcal and 140 g protein shows `120 kcal over` and `Goal met`, with both intake totals visible.
- After editing or deleting a recipe, its previous meal entries still show the recorded name and nutrition. Changing today's goals preserves the targets displayed for earlier dates.
- From a physical iPhone, log a saved recipe while offline, restart the app, and confirm the entry is still present. Move it to a previous calendar date and confirm both affected daily totals update.

## Phase 2 — Ingredient lookup and meal suggestions

### Requirements

1. **Food search.** Add USDA FoodData Central search to ingredient entry. Show the food name, brand where available, and preparation details supplied by the source. Require the user to select a match and allow them to replace it or enter nutrition manually.
2. **Lookup service.** Use a small server-side proxy for food search and details. Keep the USDA API key on the server. Cache food details, handle service failures and rate limits, and keep manual entry available when lookup fails or the device is offline. Keep personal recipes, targets, and meal logs on the device.
3. **Units and calculations.** Preserve the recipe's original measurement alongside the source food ID, nutrient values and units, and the quantity used to calculate nutrition. Scale values against the source's measurement basis. Use food-specific conversions for volume and count, or ask the user for the equivalent weight or other compatible amount. Store the selected food data with the recipe so it remains usable offline. Keep missing nutrients marked as unknown.
4. **Suggestions on Today.** For available, complete calorie and protein data, compute remaining calories from the calorie cap and the protein gap from the protein minimum, each floored at zero. Consider one serving per saved recipe. Prioritize servings that fit the calorie budget and close the protein gap. If none close it, rank servings that fit by how much of the gap they cover. Use lower calories as the tiebreaker. If the protein minimum is met, show that status. If no qualifying serving fits, or the inputs are incomplete, show the reason.
5. **Suggestion actions.** Show the recipe name, portion, kcal, protein, and remaining protein gap after the suggested portion. Let the user open the recipe or open the log form with the suggested portion filled in. Recalculate suggestions when today's log, recipes, or goals change.

### Acceptance criteria

- A food with 100 kcal and 10 g protein per 100 g contributes 150 kcal and 15 g protein for a 150 g ingredient. A cup measurement with no compatible conversion asks for an equivalent amount before calculating.
- A lookup failure leaves manual entry usable. Previously saved recipes still display nutrition, can be logged, and can appear in suggestions offline.
- With 450 kcal remaining and 30 g protein to go, a 430 kcal portion with 32 g protein ranks ahead of a 380 kcal portion with 24 g protein. A 460 kcal portion is excluded. If the first portion is unavailable, the second can appear with `6 g still to go`.
- Selecting a suggestion pre-fills the log form. The user confirms the entry before the tracker changes.

## Phase 3 — Cooking inventory

See the [Phase 3 implementation spec](./PHASE_3_IMPLEMENTATION.md).

### Requirements

1. **Inventory tab.** Add a tab alongside Today, Recipes, and History with two sections. **Groceries / Items** shows cooking ingredients with names, quantities, and units, such as `6 eggs` or `1.5 cups of rice`. **Prepped Meals** shows already-prepared dishes and the number of servings on hand, such as `3 servings of chili`. Show an in-stock count for each section.
2. **Stock updates.** Let users add, edit, and remove entries in both sections. Require a name and a finite quantity of zero or more. Use the grocery's chosen unit or servings for a prepped meal. Support whole and fractional amounts, including half a serving. Let users optionally link a prepped meal to a saved recipe for nutrition-based suggestions. Mark entries at zero as **Out of stock**. Logging an **Already prepped** suggestion deducts the logged portion from the linked stock. Users can also adjust quantities in Inventory.
3. **Offline storage.** Add separate grocery and prepped meal tables through a migration in the existing SQLite database. Store grocery quantities with their units and prepped meals with their serving counts and optional recipe links. Both sections must work offline, including after restarting the app.
4. **Inventory-aware meal suggestions.** Keep the remaining calorie budget and protein gap from Phase 2. For each eligible recipe, check for at least one prepped serving linked to the recipe and whether groceries cover the ingredients for one serving. Use compatible units and a food-specific conversion where needed. Show up to three eligible recipes, with **Already prepped** first and **Ready to cook** next. Fill any remaining slots with eligible recipes and show missing quantities or measurements to check. Keep the existing nutrition ranking within each group. Refresh suggestions after an inventory update.

### Acceptance criteria

- Add `6 eggs`, `1.5 cups of rice`, and `3 servings of chili`. Inventory shows two in-stock grocery items and one in-stock prepped meal, with the quantities in their respective sections.
- Change eggs to zero. The row shows **Out of stock**, and the count drops to one. Restock eggs and confirm the count returns to two.
- Edit or remove entries while offline. Restart the app and confirm both sections persist with their updated quantities and counts.
- With two eggs in stock, a recipe that needs two eggs per serving is ready to make. Reduce stock to one egg and confirm the suggestion shows `1 egg short` if no fully stocked recipe fits. Restore the stock and confirm the suggestion refreshes.
- A fully stocked recipe that exceeds the remaining calorie budget is excluded. If stock is measured in grams and the recipe uses cups, use a food-specific conversion or flag the amount for confirmation.
- Link prepped chili to its saved recipe and leave one serving in stock. If its nutrition fits today's goals, it can appear as **Already prepped** even when the chili ingredients are out of stock. Reduce the prepped stock to half a serving and confirm the one-serving suggestion reflects grocery availability.

## Phase 4 (P1) — Workouts, backup, and iPhone beta

### Requirements

1. **Workout log.** Add a Workouts destination to the navigation menu. Let users add, edit, and delete a workout with its local date, activity, duration, and optional estimated calories burned. Store entries in a dedicated SQLite table. Show workouts on Today and on the corresponding date in History.
2. **Calorie adjustment.** Keep workout adjustments off by default. When enabled for a day, add that day's recorded workout calorie estimates to its base calorie cap. Show the base cap, workout adjustment, and adjusted cap. Use the adjusted cap for calorie progress and suggestions. Workout edits update the adjustment for the workout date. Keep the calorie adjustment setting for earlier dates so a settings change only takes effect from its effective date.
3. **Backup and restore.** Export recipes, ingredients and nutrition, goals, meal logs, inventory, workouts, and adjustment settings to a user-shareable JSON file with a schema version. Validate an import before writing. Ask for confirmation before replacing local records and apply the import as one transaction so a failed import preserves existing data.
4. **iPhone distribution.** Set the iOS bundle identifier and configure EAS Build profiles for development and production. Use a cloud development build from Windows for physical-iPhone testing. Use EAS Submit to upload the production build to App Store Connect for TestFlight once the Apple Developer Program account and signing access are available.

### Acceptance criteria

- A 300 kcal workout leaves a 2,000 kcal cap at 2,000 kcal with adjustment off. With adjustment on, the cap shows 2,300 kcal and the protein target stays the same. Removing the workout restores the 2,000 kcal cap.
- Export a populated database, restore it to a fresh install, and confirm recipes, historical totals, targets, inventory quantities, and workouts match. An invalid backup leaves the current records intact.
- Install the TestFlight build on a physical iPhone and complete the full flow from setting goals and saving a recipe through logging a meal, reviewing History, and recording a workout.

## Checks for each phase

- Run `npx expo lint` and `npx tsc --noEmit`. Resolve the existing ESLint setup and starter-example type errors during Phase 1 so the checks can serve as release gates.
- Verify the phase's acceptance criteria on a physical iPhone. Check that controls work with VoiceOver and larger text, including both progress bars and the portion picker.

## References

- [Expo SDK 58](https://docs.expo.dev/versions/v58.0.0/) · [Expo Router](https://docs.expo.dev/router/introduction/) · [Expo SQLite](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)
- [USDA FoodData Central API](https://fdc.nal.usda.gov/api-guide/)
- [EAS Build setup](https://docs.expo.dev/build/setup/) · [iOS submission and TestFlight](https://docs.expo.dev/submit/ios/)
