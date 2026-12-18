import type { GroceryItem } from '../db/groceryItems';
import type { PreppedMeal } from '../db/preppedMeals';
import { editableNumber, formatNumber } from '../nutrition';
import { matchingPortions, preparationKey, standardUnitFactor, type FoodSource } from '../usda/conversion';
import { compareNutritionAmounts } from './nutrition';

type StockItem = Pick<GroceryItem, 'name' | 'quantity' | 'unit' | 'brand' | 'preparation'>;
export type StockIngredient = StockItem & { required?: boolean; foodSource?: FoodSource | null };

export type StockAvailability =
  | { status: 'prepped' | 'cook' }
  | { status: 'shortage' | 'check'; issues: string[] };

type IngredientIssue = { message: string; ingredientIndexes: number[] };

export type GroceryAvailability = (
  | { status: 'cook' }
  | { status: 'shortage' | 'check'; issues: IngredientIssue[] }
) & { optionalIssues?: IngredientIssue[] };

type Identity = { name: string; brand: string; preparation: string };
type Supply<T extends StockItem = StockItem> = {
  item: T;
  identity: Identity;
  remaining: number;
  allocated: Map<Requirement, { quantity: number; factor: number }>;
};
type Requirement = {
  ingredient: StockIngredient;
  identity: Identity;
  amount: number;
  ingredientIndexes: number[];
  matches: { supply: Supply; factor: number }[];
  unknownUnits: Set<string>;
  unknownDetails: Set<string>;
};

function preparationInName(name: string) {
  const words = new Set(
    (name.toLowerCase().match(/\b(?:raw|uncooked|cooked)\b/g) ?? []).map(word => word === 'uncooked' ? 'raw' : word),
  );
  return words.size === 1 ? [...words][0] : '';
}

function identity(item: StockItem): Identity {
  const preparation = preparationKey(item.preparation ?? '') || preparationInName(item.name);
  return {
    name: preparationKey(item.name),
    brand: preparationKey(item.brand ?? ''),
    preparation: preparation === 'uncooked' ? 'raw' : preparation,
  };
}

function sourcePreparation(food: FoodSource['food']) {
  const preparation = preparationKey(food.preparation ?? '') || preparationInName(food.description);
  return preparation === 'uncooked' ? 'raw' : preparation;
}

function ingredientIdentity(ingredient: StockIngredient): Identity {
  const key = identity(ingredient);
  const food = ingredient.foodSource?.food;
  return food && !key.preparation ? { ...key, preparation: sourcePreparation(food) } : key;
}

function savedUnitFactor(ingredient: StockIngredient, stock: Supply, required: Identity) {
  const source = ingredient.foodSource;
  const basis = source?.food.basis;
  if (!source || !basis || source.preparation !== preparationKey(ingredient.preparation ?? '')) return null;
  const sourceBrand = preparationKey(source.food.brand ?? '');
  const foodPreparation = sourcePreparation(source.food);
  if ((sourceBrand && sourceBrand !== stock.identity.brand) ||
      (foodPreparation && foodPreparation !== stock.identity.preparation) ||
      required.preparation !== stock.identity.preparation) return null;

  let stockToBasis = standardUnitFactor(stock.item.unit, basis.unit);
  if (stockToBasis === null) {
    const portions = matchingPortions(source.food, stock.item.unit);
    if (portions.length !== 1) return null;
    stockToBasis = portions[0].factor;
  }
  const factor = stockToBasis / (source.resolvedAmount / ingredient.quantity);
  return Number.isFinite(factor) && factor > 0 ? factor : null;
}

function combineRequirement(group: readonly Requirement[], ingredient: StockIngredient, amount: number) {
  for (const requirement of group) {
    const factor = standardUnitFactor(ingredient.unit, requirement.ingredient.unit);
    if (factor === null) continue;
    const source = ingredient.foodSource;
    const previous = requirement.ingredient.foodSource;
    if (source || previous) {
      if (!source || !previous || source.food.fdcId !== previous.food.fdcId ||
          source.food.dataType !== previous.food.dataType ||
          source.food.fetchedAt !== previous.food.fetchedAt) continue;
      const rate = source.resolvedAmount / ingredient.quantity;
      const equivalentRate = previous.resolvedAmount / requirement.ingredient.quantity * factor;
      if (compareNutritionAmounts(rate, equivalentRate) !== 0) continue;
    }
    requirement.amount += amount * factor;
    return requirement;
  }
  return null;
}

function groupRequirements(ingredients: readonly StockIngredient[], batchFraction: number) {
  const groups = new Map<string, Requirement[]>();
  for (const [index, ingredient] of ingredients.entries()) {
    const key = ingredientIdentity(ingredient);
    const groupKey = JSON.stringify([key, ingredient.required !== false]);
    const group = groups.get(groupKey) ?? [];
    const amount = ingredient.quantity * batchFraction;
    const combined = combineRequirement(group, ingredient, amount);
    if (combined) combined.ingredientIndexes.push(index);
    else {
      group.push({
        ingredient, identity: key, amount, ingredientIndexes: [index],
        matches: [], unknownUnits: new Set(), unknownDetails: new Set(),
      });
    }
    groups.set(groupKey, group);
  }
  // Reserve compatible stock for required ingredients before optional ones.
  return [...groups.values()].flat().sort((a, b) =>
    Number(a.ingredient.required === false) - Number(b.ingredient.required === false),
  );
}

function matchStock(requirement: Requirement, supplies: readonly Supply[]) {
  const { ingredient, identity: needed } = requirement;
  const knownPreparations = new Set(supplies
    .filter(({ identity: stock }) => !needed.brand || stock.brand === needed.brand)
    .map(({ identity: stock }) => stock.preparation)
    .filter(Boolean));
  for (const supply of supplies) {
    const available = supply.identity;
    if ((needed.brand && available.brand && needed.brand !== available.brand) ||
        (needed.preparation && available.preparation && needed.preparation !== available.preparation)) continue;
    const missingBrand = needed.brand && !available.brand;
    const missingPreparation = needed.preparation ? !available.preparation :
      !!available.preparation && knownPreparations.size > 1;
    const compatible = standardUnitFactor(supply.item.unit, ingredient.unit);
    if (missingBrand || missingPreparation) {
      if (missingBrand) requirement.unknownDetails.add('brand');
      if (missingPreparation) requirement.unknownDetails.add('preparation');
      if (compatible === null) requirement.unknownUnits.add(supply.item.unit);
      continue;
    }
    const factor = compatible ?? savedUnitFactor(ingredient, supply, needed);
    if (factor === null) requirement.unknownUnits.add(supply.item.unit);
    else requirement.matches.push({ supply, factor });
  }
}

function assign(requirement: Requirement, supply: Supply, quantity: number, factor: number) {
  const allocation = supply.allocated.get(requirement);
  supply.allocated.set(requirement, { quantity: (allocation?.quantity ?? 0) + quantity, factor });
}

function allocate(requirement: Requirement, amount: number, visited = new Set<Supply>()): number {
  let missing = amount;
  for (const { supply, factor } of requirement.matches) {
    if (visited.has(supply) || supply.remaining <= 0) continue;
    const quantity = Math.min(supply.remaining, missing / factor);
    if (quantity <= 0) continue;
    supply.remaining -= quantity;
    assign(requirement, supply, quantity, factor);
    missing = Math.max(0, missing - quantity * factor);
    if (compareNutritionAmounts(amount - missing, amount) === 0) return amount;
  }

  // Free shared stock by moving an earlier allocation onto an alternative supply.
  // All allocations stay in the stock entry's own unit, even across conversions.
  for (const { supply, factor } of requirement.matches) {
    if (visited.has(supply)) continue;
    visited.add(supply);
    for (const [previous, allocation] of supply.allocated) {
      if (previous === requirement || allocation.quantity <= 0) continue;
      const replace = Math.min(allocation.quantity, missing / factor);
      const replaced = allocate(previous, replace * allocation.factor, visited);
      const moved = Math.min(replace, replaced / allocation.factor);
      if (moved <= 0) continue;
      allocation.quantity -= moved;
      assign(requirement, supply, moved, factor);
      missing = Math.max(0, missing - moved * factor);
      if (compareNutritionAmounts(amount - missing, amount) === 0) break;
    }
    visited.delete(supply);
    if (compareNutritionAmounts(amount - missing, amount) === 0) return amount;
  }
  return amount - missing;
}

function measuredAmount(amount: number, unit: string) {
  const normalized = preparationKey(unit);
  const label = amount === 1 && normalized === 'eggs' ? 'egg' : unit;
  return `${amount > 0 && amount < 0.01 ? editableNumber(amount) : formatNumber(amount)} ${label}`;
}

function describeIssue(requirement: Requirement, missing: number) {
  const { ingredient: { name, unit }, unknownUnits, unknownDetails } = requirement;
  const needed = measuredAmount(missing, unit);
  if (unknownUnits.size) {
    const detail = unknownDetails.size ? ` Confirm ${[...unknownDetails].join(' and ')} if needed.` : '';
    return `Check measurement for ${name}: ${needed} still needed, stock saved in ${[...unknownUnits].join(' or ')}.${detail}`;
  }
  if (unknownDetails.size) {
    return `Check ${[...unknownDetails].join(' and ')} for ${name}: ${needed} still needed.`;
  }
  const ingredientName = preparationKey(name);
  const unitName = preparationKey(unit);
  if (/^eggs?$/.test(ingredientName) && /^(?:eggs?|each|pieces?|pcs?)$/.test(unitName)) {
    return `${formatNumber(missing)} ${missing === 1 ? 'egg' : 'eggs'} short`;
  }
  return `${needed} of ${name} short`;
}

export function createGroceryChecker(groceries: readonly StockItem[]) {
  const plan = createGroceryPlanner(groceries);
  return (ingredients: readonly StockIngredient[], batchFraction = 1) => plan(ingredients, batchFraction).availability;
}

export function createGroceryPlanner<T extends StockItem>(groceries: readonly T[]) {
  const groceriesByName = new Map<string, { item: T; identity: Identity }[]>();
  for (const item of groceries) {
    if (!(item.quantity > 0)) continue;
    const key = identity(item);
    const entries = groceriesByName.get(key.name) ?? [];
    entries.push({ item, identity: key });
    groceriesByName.set(key.name, entries);
  }

  return (ingredients: readonly StockIngredient[], batchFraction = 1): {
    availability: GroceryAvailability;
    balances: { item: T; remaining: number }[];
  } => {
    const requirements = groupRequirements(ingredients, batchFraction);
    if (!requirements.length || requirements.some(({ amount }) => !Number.isFinite(amount) || amount <= 0)) {
      return {
        availability: { status: 'check', issues: [{ message: 'Check ingredient measurements for this recipe.', ingredientIndexes: [] }] },
        balances: [],
      };
    }
    const suppliesByName = new Map<string, Supply<T>[]>();
    for (const requirement of requirements) {
      const { name } = requirement.identity;
      let supplies = suppliesByName.get(name);
      if (!supplies) {
        supplies = (groceriesByName.get(name) ?? []).map(entry => ({
          ...entry, remaining: entry.item.quantity, allocated: new Map(),
        }));
        suppliesByName.set(name, supplies);
      }
      matchStock(requirement, supplies);
    }

    const issues: IngredientIssue[] = [];
    const optionalIssues: IngredientIssue[] = [];
    let needsCheck = false;
    for (const requirement of requirements) {
      const supplied = allocate(requirement, requirement.amount);
      if (compareNutritionAmounts(supplied, requirement.amount) === 0) continue;
      const issue = {
        message: describeIssue(requirement, requirement.amount - supplied),
        ingredientIndexes: requirement.ingredientIndexes,
      };
      if (requirement.ingredient.required === false) {
        optionalIssues.push(issue);
        continue;
      }
      issues.push(issue);
      needsCheck ||= requirement.unknownUnits.size > 0 || requirement.unknownDetails.size > 0;
    }
    const availability: GroceryAvailability = issues.length
      ? { status: needsCheck ? 'check' : 'shortage', issues }
      : { status: 'cook' };
    if (optionalIssues.length) availability.optionalIssues = optionalIssues;
    const balances = [...suppliesByName.values()].flat().flatMap(({ item, remaining }) => {
      if (remaining === item.quantity) return [];
      const depleted = compareNutritionAmounts(item.quantity - remaining, item.quantity) === 0;
      return [{ item, remaining: depleted ? 0 : remaining }];
    });
    return { availability, balances };
  };
}

export function createStockChecker(
  ingredients: ReadonlyMap<string, readonly StockIngredient[]>,
  groceries: readonly StockItem[],
  preppedMeals: readonly Pick<PreppedMeal, 'recipe_id' | 'servings_on_hand'>[],
) {
  const groceriesForRecipe = createGroceryChecker(groceries);
  const preppedServings = new Map<string, number>();
  for (const meal of preppedMeals) {
    if (meal.recipe_id !== null) {
      preppedServings.set(meal.recipe_id, (preppedServings.get(meal.recipe_id) ?? 0) + meal.servings_on_hand);
    }
  }

  return (recipe: { id: string; servings: number }): StockAvailability => {
    const prepared = preppedServings.get(recipe.id) ?? 0;
    if (prepared >= 1 || compareNutritionAmounts(prepared, 1) === 0) return { status: 'prepped' };
    const stock = groceriesForRecipe(ingredients.get(recipe.id) ?? [], 1 / recipe.servings);
    return 'issues' in stock ? { status: stock.status, issues: stock.issues.map(issue => issue.message) } : { status: 'cook' };
  };
}
