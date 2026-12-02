import { calculateBatchNutrition, formatNumber, type NutrientKey, type NutrientValues } from '../nutrition';

export type PortionUnit = 'serving' | 'g';
export type Portion = { amount: number; unit: PortionUnit };
export type NutritionAmount = { total: number | null; complete: boolean };
type Batch = ReturnType<typeof calculateBatchNutrition>;

export type MealSnapshot = {
  name: string;
  servings: number;
  cookedWeight: number | null;
  batch: Batch;
};

export function snapshotRecipe(recipe: {
  name: string; servings: number; cooked_weight_g: number | null; ingredients: readonly NutrientValues[];
}): MealSnapshot {
  return {
    name: recipe.name,
    servings: recipe.servings,
    cookedWeight: recipe.cooked_weight_g,
    batch: calculateBatchNutrition(recipe.ingredients),
  };
}

export function portionNutrition(snapshot: MealSnapshot, portion: Portion): Batch | null {
  const denominator = portion.unit === 'serving' ? snapshot.servings : snapshot.cookedWeight;
  if ((portion.unit !== 'serving' && portion.unit !== 'g') || !denominator ||
      !Number.isFinite(denominator) || denominator <= 0 || !Number.isFinite(portion.amount) || portion.amount <= 0) {
    return null;
  }
  const ratio = portion.amount / denominator;
  if (!Number.isFinite(ratio) || ratio === 0) return null;

  const values = snapshot.batch.map(nutrient => ({
    ...nutrient,
    total: nutrient.total === null ? null : nutrient.total * ratio,
  }));
  return values.every(({ total }) => total === null || Number.isFinite(total)) ? values : null;
}

export function portionInServings(snapshot: MealSnapshot, portion: Portion) {
  const servings = portion.unit === 'serving' ? portion.amount :
    snapshot.cookedWeight === null ? NaN : portion.amount / snapshot.cookedWeight * snapshot.servings;
  return Number.isFinite(servings) && servings > 0 ? servings : null;
}

export const trackerKeys = ['kcal', 'protein_g'] as const satisfies readonly NutrientKey[];
export type TrackerKey = (typeof trackerKeys)[number];

export function summarizeIntake(meals: readonly { snapshot: MealSnapshot; portion: Portion }[]) {
  const totals: Record<TrackerKey, NutritionAmount> = {
    kcal: { total: meals.length ? null : 0, complete: true },
    protein_g: { total: meals.length ? null : 0, complete: true },
  };
  for (const { snapshot, portion } of meals) {
    const values = portionNutrition(snapshot, portion);
    for (const key of trackerKeys) {
      const value = values?.find(nutrient => nutrient.key === key);
      const sum = totals[key];
      if (value?.total != null) sum.total = (sum.total ?? 0) + value.total;
      sum.complete = sum.complete && value?.complete === true;
    }
  }
  return totals;
}

export function describeAmount(amount: NutritionAmount, unit: string) {
  if (amount.total === null) return 'Unknown';
  return `${formatNumber(amount.total)} ${unit}${amount.complete ? '' : ' known · Incomplete'}`;
}

export function formatPortion({ amount, unit }: Portion) {
  const label = unit === 'g' ? 'g' : amount === 1 ? 'serving' : 'servings';
  return `${formatNumber(amount)} ${label}`;
}

export function compareNutritionAmounts(amount: number, target: number) {
  const difference = amount - target;
  return Math.abs(difference) <= Number.EPSILON * Math.max(amount, target) * 4 ? 0 : Math.sign(difference);
}

export function describeProgress(key: TrackerKey, amount: NutritionAmount, target: number | undefined) {
  if (amount.total === null || target === undefined) return { fraction: null, status: null };
  const difference = amount.total - target;
  const equal = compareNutritionAmounts(amount.total, target) === 0;
  const fraction = Math.min(amount.total / target, 1);
  const remaining = formatNumber(Math.abs(difference));

  if (key === 'kcal') {
    if (!equal && difference > 0) {
      return { fraction, status: amount.complete ? `${remaining} kcal over` : 'Calorie cap exceeded' };
    }
    if (!amount.complete) return { fraction, status: null };
    return { fraction, status: equal ? 'At limit' : `${remaining} kcal remaining` };
  }
  return { fraction, status: equal || difference > 0 ? 'Goal met' : amount.complete ? `${remaining} g to go` : null };
}
