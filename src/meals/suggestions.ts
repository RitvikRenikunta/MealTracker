import type { DailyIntakeGoals } from '../db/goals';
import {
  compareNutritionAmounts, portionNutrition, type MealSnapshot, type NutritionAmount, type TrackerKey,
} from './nutrition';
import type { StockAvailability } from './stock';

const suggestedPortion = { amount: 1, unit: 'serving' } as const;
type Budget = { remainingCalories: number; proteinGap: number };

export type SuggestionRecipe = Pick<MealSnapshot, 'name' | 'servings' | 'batch'> & { id: string };

type Suggestion = {
  recipeId: string;
  name: string;
  servings: typeof suggestedPortion.amount;
  kcal: number;
  protein: number;
  proteinStillNeeded: number;
  availability?: StockAvailability;
};

export function getSuggestionBudget(
  totals: Record<TrackerKey, NutritionAmount>,
  goals: Pick<DailyIntakeGoals, 'adjusted_calorie_cap_kcal' | 'protein_min_g'> | null,
) {
  if (!goals) return { status: 'noGoals' } as const;
  const calories = totals.kcal.total;
  const protein = totals.protein_g.total;
  const missingCalories = !totals.kcal.complete || calories === null || !Number.isFinite(calories);
  const missingProtein = !totals.protein_g.complete || protein === null || !Number.isFinite(protein);
  if (missingCalories || missingProtein) return { status: 'incompleteIntake', missingCalories, missingProtein } as const;
  if (compareNutritionAmounts(protein, goals.protein_min_g) >= 0) return { status: 'proteinMet' } as const;
  const caloriesCompared = compareNutritionAmounts(calories, goals.adjusted_calorie_cap_kcal);
  if (caloriesCompared > 0) return { status: 'overCap' } as const;
  return {
    status: 'ready',
    remainingCalories: caloriesCompared === 0 ? 0 : goals.adjusted_calorie_cap_kcal - calories,
    proteinGap: goals.protein_min_g - protein,
  } as const;
}

function stockPriority(availability: StockAvailability | undefined) {
  if (availability?.status === 'prepped') return 0;
  if (availability?.status === 'cook') return 1;
  return 2;
}

function compareSuggestions(left: Suggestion, right: Suggestion) {
  const stockOrder = stockPriority(left.availability) - stockPriority(right.availability);
  if (stockOrder !== 0) return stockOrder;
  const leftMeetsGoal = left.proteinStillNeeded === 0;
  const rightMeetsGoal = right.proteinStillNeeded === 0;
  if (leftMeetsGoal !== rightMeetsGoal) return leftMeetsGoal ? -1 : 1;
  if (!leftMeetsGoal && left.protein !== right.protein) return right.protein - left.protein;
  return left.kcal - right.kcal || left.name.localeCompare(right.name) || left.recipeId.localeCompare(right.recipeId);
}

export function rankMealSuggestions(
  recipes: readonly SuggestionRecipe[],
  budget: Budget,
  checkStock?: (recipe: SuggestionRecipe) => StockAvailability,
) {
  const ranked: Suggestion[] = [];
  let hasCompleteRecipe = false;

  for (const recipe of recipes) {
    const batchCalories = recipe.batch.find(nutrient => nutrient.key === 'kcal');
    const batchProtein = recipe.batch.find(nutrient => nutrient.key === 'protein_g');
    if (!batchCalories?.complete || !batchProtein?.complete || batchCalories.total === null || batchProtein.total === null) {
      continue;
    }
    hasCompleteRecipe = true;
    const portion = portionNutrition({ ...recipe, cookedWeight: null }, suggestedPortion);
    const kcal = portion?.find(nutrient => nutrient.key === 'kcal')?.total;
    const protein = portion?.find(nutrient => nutrient.key === 'protein_g')?.total;
    if (kcal == null || protein == null || protein <= 0 || compareNutritionAmounts(kcal, budget.remainingCalories) > 0) {
      continue;
    }
    ranked.push({
      recipeId: recipe.id, name: recipe.name, servings: suggestedPortion.amount, kcal, protein,
      proteinStillNeeded: compareNutritionAmounts(protein, budget.proteinGap) >= 0 ? 0 : budget.proteinGap - protein,
      ...(checkStock && { availability: checkStock(recipe) }),
    });
  }

  if (ranked.length) {
    return { status: 'ready', suggestions: ranked.sort(compareSuggestions).slice(0, 3) } as const;
  }
  if (!recipes.length) return { status: 'noRecipes' } as const;
  if (!hasCompleteRecipe) return { status: 'incompleteRecipes' } as const;
  return { status: 'noFit' } as const;
}
