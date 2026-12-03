import { Text, View } from 'react-native';

import { Action, StorageStatus, entryStyles } from '../components/EntryUI';
import { MealStatus } from '../components/MealStatus';
import type { DailyIntakeGoals } from '../db/goals';
import { loadSuggestionInputs } from '../db/suggestionInputs';
import { useStorageQuery } from '../db/useStorageQuery';
import { formatNumber } from '../nutrition';
import { formatPortion, summarizeIntake } from './nutrition';
import { createStockChecker, type StockAvailability } from './stock';
import { getSuggestionBudget, rankMealSuggestions } from './suggestions';

type BudgetState = ReturnType<typeof getSuggestionBudget>;

export function MealSuggestions({ day, totals, goals }: {
  day: string;
  totals: ReturnType<typeof summarizeIntake>;
  goals: DailyIntakeGoals | null;
}) {
  const budget = getSuggestionBudget(totals, goals);
  return (
    <View style={entryStyles.group}>
      <Text accessibilityRole="header" style={entryStyles.heading}>Meal suggestions</Text>
      {budget.status === 'ready' ? <SavedRecipeSuggestions key={day} day={day} budget={budget} /> : <SuggestionStatus budget={budget} />}
    </View>
  );
}

function SuggestionStatus({ budget }: { budget: Exclude<BudgetState, { status: 'ready' }> }) {
  switch (budget.status) {
    case 'noGoals':
      return <Action label="Set targets for suggestions" href="/settings" tone="secondary" />;
    case 'incompleteIntake': {
      const missing = budget.missingCalories && budget.missingProtein ? 'calorie and protein totals' :
        budget.missingCalories ? 'calorie total' : 'protein total';
      return <Text style={entryStyles.muted}>Suggestions need complete {missing} for today.</Text>;
    }
    case 'proteinMet':
      return <Text style={entryStyles.muted}>You’ve reached your protein goal for today.</Text>;
    case 'overCap':
      return <Text style={entryStyles.muted}>You’re already over today’s calorie cap.</Text>;
  }
}

function SavedRecipeSuggestions({ day, budget }: { day: string; budget: Extract<BudgetState, { status: 'ready' }> }) {
  const { result, retry } = useStorageQuery(loadSuggestionInputs);
  if (result.status !== 'ready') return <StorageStatus status={result.status} retry={retry} />;

  const { recipes, ingredients, groceries, preppedMeals } = result.data;
  const ranking = rankMealSuggestions(recipes, budget, createStockChecker(ingredients, groceries, preppedMeals));
  switch (ranking.status) {
    case 'noRecipes':
      return <Text style={entryStyles.muted}>Save a recipe to get meal suggestions.</Text>;
    case 'incompleteRecipes':
      return <Text style={entryStyles.muted}>Your saved recipes need complete calorie and protein values for suggestions.</Text>;
    case 'noFit':
      return <Text style={entryStyles.muted}>No saved recipe adds protein within your remaining calorie budget at one serving.</Text>;
    case 'ready':
      return ranking.suggestions.map(suggestion => (
        <View key={suggestion.recipeId} style={entryStyles.card}>
          {suggestion.availability?.status === 'prepped' && <MealStatus label="Already prepped" tone="prepped" />}
          <Text style={entryStyles.heading}>{suggestion.name}</Text>
          <Text style={entryStyles.body}>
            {formatPortion({ amount: suggestion.servings, unit: 'serving' })}
            {' · '}{formatNumber(suggestion.kcal)} kcal{' · '}{formatNumber(suggestion.protein)} g protein
          </Text>
          <Text style={entryStyles.muted}>
            {suggestion.proteinStillNeeded === 0 ? 'Meets your protein goal' : `${formatNumber(suggestion.proteinStillNeeded)} g protein still to go`}
          </Text>
          {suggestion.availability && suggestion.availability.status !== 'prepped' && <StockStatus availability={suggestion.availability} />}
          <View style={entryStyles.row}>
            <Action label="Log this portion" href={{
              pathname: '/meals/new',
              params: {
                recipeId: suggestion.recipeId,
                day,
                source: suggestion.availability?.status === 'prepped' ? 'prepped' : undefined,
              },
            }} />
            <Action label="View recipe" tone="secondary" href={{
              pathname: '/recipes/[id]', params: { id: suggestion.recipeId },
            }} />
          </View>
        </View>
      ));
  }
}

function StockStatus({ availability }: { availability: StockAvailability }) {
  if (!('issues' in availability)) return <MealStatus label="Ready to cook" tone="ready" />;
  return (
    <View style={entryStyles.group}>
      <Text style={entryStyles.label}>{availability.status === 'check' ? 'Check inventory' : 'Missing ingredients'}</Text>
      {availability.issues.map((issue, index) => <Text key={index} style={entryStyles.body}>{issue}</Text>)}
    </View>
  );
}
