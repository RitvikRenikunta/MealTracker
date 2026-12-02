# MealTracker Phase 2 implementation spec

Phase 2 adds USDA FoodData Central ingredient lookup to the recipe editor and meal suggestions to Today. It builds on the [project plan](./MEALTRACKER_PLAN.md) and [Phase 1 spec](./PHASE_1_IMPLEMENTATION.md). Recipes, goals, meal logs, and suggestions remain local. An internet connection is needed to search USDA or fetch a new food record.

## USDA integration

### Proxy contract

Use a small HTTPS service with two endpoints. The mobile app calls this service, which calls the fixed USDA host. Configure the app with the service URL and store `USDA_API_KEY` in the server's secret configuration. The proxy needs only the search term, optional filter, page, or food ID. Recipe measurements, titles, goals, and logs stay on the device.

| App endpoint | USDA request | Response to the app |
| --- | --- | --- |
| `GET /v1/foods/search?q=…&kind=…&brand=…&page=…` | `POST /fdc/v1/foods/search` | Up to 20 results with FDC ID, description, data type, brand if provided, and a next-page indicator. |
| `GET /v1/foods/:fdcId` | `GET /fdc/v1/food/{fdcId}?format=full` | Selected food identity, timestamp, normalized nutrient basis and values, and compatible portion options with their source measurements. |

Start with Foundation and SR Legacy for generic foods and Branded for packaged products. Offer **All**, **Generic**, and **Branded** filters and an optional brand field. A brand filters packaged foods by the USDA brand name or brand owner before pagination. Changing the brand returns to page one. Use search results for matching and full details for calculations. Include USDA FoodData Central attribution where imported values are shown. [USDA search operators](https://fdc.nal.usda.gov/help/#bkmk-2) · [USDA OpenAPI specification](https://api.swaggerhub.com/apis/fdcnal/food-data_central_api/1.0.1)

- Validate a trimmed search term of 2–100 characters, an allowlisted filter, a page of 1–10, and a positive integer FDC ID. Request 20 results per page. Build the upstream request from validated fields. Debounce client searches by 350 ms and ignore responses for superseded terms or filters.
- Cache successful searches for 10 minutes by normalized term, filter, and page. Cache successful details for 24 hours by FDC ID. Coalesce identical in-flight requests and use a configurable per-client limit and a service-wide upstream budget. Respect USDA rate-limit headers and any `Retry-After` header. Surface an actionable error on timeout, unavailable service, or rate limit, with manual entry available immediately. Apply a five-second upstream timeout and require an explicit retry from the app. Redact keys and raw search terms from service logs. [USDA API rate-limit guidance](https://fdc.nal.usda.gov/api-guide/)
- Keep development and production proxy URLs configurable. Use mocked USDA responses for routine verification and a small live smoke test once the server has a registered key.

Run the standalone Node service with `npm run usda:start` after providing `USDA_API_KEY` in its process environment. It listens on `127.0.0.1:8787` by default. For deployment, set `USDA_HOST` and `USDA_PORT` as needed and terminate HTTPS at the ingress. `USDA_CLIENT_LIMIT_PER_MINUTE` and `USDA_UPSTREAM_BUDGET_PER_HOUR` default to 30 and 800. Behind a trusted ingress, set `USDA_TRUSTED_PROXY_ADDRESS` to its socket address only if it reliably appends or overwrites the client IP in `X-Forwarded-For`. Limits and cache are in memory and apply per process. Use one proxy instance initially, or share the upstream budget across replicas at the ingress. Run mocked proxy and normalization tests with `npm run usda:test`.

Search returns `{ results, nextPage }`. Food details return the same identity fields plus `fetchedAt`, `basis`, `nutrients`, and `portions`. A basis contains `amount`, `unit` (`g` or `mL`), and `kind` (`per100` or `labelServing`). An ambiguous basis is `null`. Portion entries carry a display label, source amount and measure where present, optional modifier, and a compatible equivalent with its unit. Errors return `{ error: { code, message } }` with `Retry-After` when applicable.

Set `EXPO_PUBLIC_USDA_PROXY_URL` to the proxy base URL and reload the app. For physical-device development, use an address the phone can reach, such as `http://<computer-LAN-IP>:8787` with the proxy listening on the LAN. Production builds require HTTPS. The USDA API key belongs only in the proxy's environment.

### Normalize USDA data

- Normalize each detail response to an explicit basis of `100 g`, `100 mL`, or a label serving with a verified mass or volume. For Foundation and SR Legacy, use the documented weight basis. For Branded, use the 100-unit mass or volume basis only when it can be identified reliably from record metadata. Where available, a clearly identified per-serving label and its matching serving amount can supply the basis. If the basis is ambiguous, leave the calculation unavailable and offer manual entry. Keep each nutrient set on a single basis. [Foundation Foods documentation](https://fdc.nal.usda.gov/Foundation_Foods_Documentation/) · [Branded Foods standardization](https://fdc.nal.usda.gov/GBFPD_Documentation/)
- Read nutrient identifiers from full records and validate the corresponding units. Use protein `1003`, total lipid `1004`, carbohydrate by difference `1005`, and total dietary fiber `1079` in grams. For Foundation energy, prefer USDA's kcal value `2047` and fall back to `2048` or a supported `1008` value. For other data types, use the documented kcal energy field, including `1008` when present. Never add alternative energy values together. Preserve a finite zero and store omitted, unsupported, or unusable nutrient values as unknown. A result without usable calories requires manual entry before save. [USDA OpenAPI specification](https://api.swaggerhub.com/apis/fdcnal/food-data_central_api/1.0.1) · [Foundation Foods energy identifiers](https://fdc.nal.usda.gov/Foundation_Foods_Documentation/)

## Ingredient lookup and conversions

Keep the existing recipe form and add **Look up ingredient** beside manual entry. Display source descriptions, including preparation such as raw or cooked when present, and brand when supplied. Require an explicit match selection. Show the original recipe measurement, the resolved amount, the calculation source, and the five scaled nutrient values before applying them. Let users replace the match or switch to manual entry. Switching to manual entry starts from the displayed values and removes the USDA link when saved.

| Recipe measurement | Conversion |
| --- | --- |
| Mass such as `g`, `kg`, `oz`, or `lb` | Convert to grams for a mass basis. Keep weight ounces distinct from fluid ounces. |
| Volume such as `mL`, `L`, `US cup`, `tbsp`, `tsp`, or `fl oz` | Convert to milliliters for a volume basis using the U.S. customary definitions for household units in the app. Show that convention in the conversion UI. |
| Household volume or count against a mass basis | Use the matching USDA portion automatically when there is one. When multiple portions match, ask the user to choose. When none match, prompt for the total weight in grams of the original ingredient amount. |
| Count against a volume basis, ambiguous measure, or unavailable conversion | Use an explicitly matched source portion if it provides the needed volume. Otherwise ask for the total equivalent grams or milliliters for the entered amount. Keep the original measurement on the recipe. |

Reuse Phase 1's quantity parser for decimals and fractions. A source portion such as `1 cup = 160 g` resolves `½ cup` to `80 g`. Kcal and each known nutrient scale by `resolved amount / basis amount`, with both amounts expressed in the same unit. A mass-to-volume conversion requires a food-specific reference or a user-supplied equivalent. Keep full precision in calculations and round only for display. [USDA Foundation Foods portions](https://fdc.nal.usda.gov/Foundation_Foods_Documentation/) · [NIST household measures](https://www.nist.gov/pml/owm/metric-si/unit-conversion/approximate-conversions-us-customary-measures-metric)

- On USDA-linked rows, changing an amount recomputes nutrition from the saved basis where the conversion still applies. Changing the unit, portion descriptor, or food match revalidates the conversion. A user-supplied equivalent for a previous measurement needs confirmation or replacement before a different measurement can save.
- Add an SQLite version 3 migration with a one-to-one `recipe_ingredient_food_sources` table, keyed by `ingredient_id` with `ON DELETE CASCADE`. Save a validated JSON snapshot with the FDC ID, description, data type, optional brand, fetched timestamp, basis amount and unit, five nullable basis nutrient values, source portions, selected conversion, and resolved amount. Keeping the source portions allows users to change a compatible measurement offline. The presence of a source row identifies a USDA-linked ingredient.
- Keep the original measurement and final scaled values in `recipe_ingredients`. Write source rows in the same transaction as recipe and ingredient rows, including when ingredients are replaced during an edit. Existing manual recipes need no source rows. Opening, logging, and recommending a saved recipe use its stored values offline. Existing meal-log snapshots stay as recorded when a recipe or its source changes. [Expo SQLite for SDK 58](https://docs.expo.dev/versions/v58.0.0/sdk/sqlite/)

## Meal suggestions

Show up to three suggestions on Today using the current local date and only the user's saved recipes. Reuse the current daily intake, dated goals, and portion calculation. Read candidate nutrition from SQLite in a set-based query so loading suggestions does not require opening a detail view for every recipe.

1. **Check eligibility.** If goals are missing, link to Settings. If either daily calorie or protein intake is incomplete, explain which total needs complete data. If protein is already met or intake is already over the calorie cap, show that status. An empty day starts at zero intake.
2. **Calculate the available budget.** Set `remaining kcal = max(0, cap − calories eaten)` and `protein gap = max(0, minimum − protein eaten)`. Evaluate ½, 1, and 1½ servings per recipe using its current batch yield. Exclude candidates with incomplete calories or protein, candidates with zero protein contribution, and portions whose calories exceed the remaining budget. Equality with the budget is allowed.
3. **Rank and select.** Rank portions that close the protein gap first, with lower calories first within that group. Rank partial matches next by most protein delivered, then lower calories. Break remaining ties by recipe name, stable recipe ID, and smaller serving amount. Keep the highest-ranked portion per recipe and return at most three recipes. If none qualify, explain whether recipes are missing, candidate nutrition is incomplete, or no protein-providing portion fits the budget.
4. **Present and log.** Show recipe name, portion, kcal, protein, and the remaining gap after that portion. Provide **View recipe** and **Log this portion**. Pass the recipe ID, local date, and suggested serving amount to the existing log form. Load current recipe nutrition for the preview and require confirmation before recording anything.
5. **Refresh.** Recalculate on app date rollover, return to Today after a recipe or goal edit, and after logging, editing, deleting, or undoing a meal. Suggestions require no network calls.

## Implementation and acceptance

1. **Proxy and normalization.** Test fixtures for Foundation energy, Branded mass- and volume-based data, explicit zero, missing values, upstream timeout, and rate limiting. Confirm the app bundle contains only the proxy URL.
2. **Recipe editor and storage.** Confirm that 150 g of a food with 100 kcal and 10 g protein per 100 g gives 150 kcal and 15 g protein. Verify the ½ cup conversion above, a 100 mL basis, a count without weight, and a raw/cooked distinction. Confirm that missing calories block saving until manually supplied. Reopen a saved USDA-linked recipe offline and verify both its original measurement and scaled values.
3. **Suggestions and logging.** With 450 kcal remaining and a 30 g gap, verify that a 430 kcal portion with 32 g protein ranks ahead of a 380 kcal portion with 24 g protein. Exclude a 460 kcal portion. If only the 380 kcal option fits, show `6 g still to go`. Verify ties, duplicate portions, exact-budget matches, incomplete totals, and the already-met state. Confirm that opening a suggestion prefills the form and that only confirmation updates intake.
4. **Release checks.** Run `npx expo lint` and `npx tsc --noEmit`. Verify on an iPhone that match selection, equivalent amount entry, offline fallback, and suggestion logging are usable with larger text and VoiceOver.
