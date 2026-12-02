import { Text, View } from 'react-native';

import { Action, StorageStatus, entryStyles } from '../components/EntryUI';
import type { DailyGoals } from '../db/goals';
import { listSuggestionRecipes } from '../db/recipes';
import { useStorageQuery } from '../db/useStorageQuery';
import { formatNumber } from '../nutrition';
import { formatPortion, summarizeIntake } from './nutrition';
import { getSuggestionBudget, rankMealSuggestions } from './suggestions';

type BudgetState = ReturnType<typeof getSuggestionBudget>;

export function MealSuggestions({ day, totals, goals }: {
  day: string;
  totals: ReturnType<typeof summarizeIntake>;
  goals: DailyGoals | null;
}) {
  const budget = getSuggestionBudget(totals, goals);
  return (
    <View style={entryStyles.group}>
      <Text accessibilityRole="header" style={entryStyles.heading}>Meal suggestions</Text>
      {budget.status === 'ready' ? <SavedRecipeSuggestions day={day} budget={budget} /> : <SuggestionStatus budget={budget} />}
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
  const { result, retry } = useStorageQuery(listSuggestionRecipes);
  if (result.status !== 'ready') return <StorageStatus status={result.status} retry={retry} />;

  const ranking = rankMealSuggestions(result.data, budget);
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
          <Text style={entryStyles.heading}>{suggestion.name}</Text>
          <Text style={entryStyles.body}>
            {formatPortion({ amount: suggestion.servings, unit: 'serving' })}
            {' · '}{formatNumber(suggestion.kcal)} kcal{' · '}{formatNumber(suggestion.protein)} g protein
          </Text>
          <Text style={entryStyles.muted}>
            {suggestion.proteinStillNeeded === 0 ? 'Meets your protein goal' : `${formatNumber(suggestion.proteinStillNeeded)} g protein still to go`}
          </Text>
          <View style={entryStyles.row}>
            <Action label="Log this portion" href={{
              pathname: '/meals/new',
              params: { recipeId: suggestion.recipeId, day },
            }} />
            <Action label="View recipe" tone="secondary" href={{
              pathname: '/recipes/[id]', params: { id: suggestion.recipeId },
            }} />
          </View>
        </View>
      ));
  }
}
