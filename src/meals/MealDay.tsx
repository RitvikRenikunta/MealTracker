import { LinearGradient } from 'expo-linear-gradient';
import type { SQLiteDatabase } from 'expo-sqlite';
import { useCallback } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { Action, EntryCardLink, StorageStatus, entryStyles } from '../components/EntryUI';
import { getDailyIntakeGoals, type DailyIntakeGoals } from '../db/goals';
import { ateOutLabel, listMealsForDay, type Meal } from '../db/meals';
import { useStorageQuery } from '../db/useStorageQuery';
import { formatNumber } from '../nutrition';
import { WorkoutsForDay } from '../workouts/WorkoutList';
import { formatTime } from './calendar';
import { MealSuggestions } from './MealSuggestions';
import {
  compareNutritionAmounts, describeAmount, describeProgress, formatPortion, portionNutrition, summarizeIntake,
  type NutritionAmount, type TrackerKey,
} from './nutrition';

type Props = { day: string; showSettings?: boolean; showSuggestions?: boolean };

export function MealDay({ day, showSettings = false, showSuggestions = false }: Props) {
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => Promise.all([listMealsForDay(database, day), getDailyIntakeGoals(database, day)]),
    [day],
  ));

  if (result.status !== 'ready') {
    return <StorageStatus status={result.status} retry={retry} />;
  }

  const [meals, goals] = result.data;
  const totals = summarizeIntake(meals);
  return (
    <>
      <DayProgress totals={totals} goals={goals} showSettings={showSettings} />
      <Action label="Log meal" href={{ pathname: '/meals/pick', params: { day } }} />
      <View style={entryStyles.card}>
        <Text accessibilityRole="header" style={entryStyles.heading}>Summary</Text>
        <View style={styles.mealList}>
          <Text accessibilityRole="header" style={entryStyles.subheading}>Meals consumed</Text>
          {meals.length === 0 && <Text style={entryStyles.muted}>No meals logged for this day.</Text>}
          {meals.map(meal => <MealRow key={meal.id} meal={meal} />)}
        </View>
        <WorkoutsForDay day={day} />
      </View>
      {showSuggestions && <MealSuggestions day={day} totals={totals} goals={goals} />}
    </>
  );
}

function DayProgress({ totals, goals, showSettings }: {
  totals: ReturnType<typeof summarizeIntake>; goals: DailyIntakeGoals | null; showSettings: boolean;
}) {
  return (
    <View style={entryStyles.card}>
      <Text accessibilityRole="header" style={entryStyles.heading}>Daily intake</Text>
      <Progress label="Calories" unit="kcal" metric="kcal" amount={totals.kcal} target={goals?.adjusted_calorie_cap_kcal}
        goalDetails={goals ? [
          `Base limit ${formatNumber(goals.calorie_cap_kcal)} kcal`,
          `Workout calories +${formatNumber(goals.workout_kcal)} kcal`,
          `Adjusted limit ${formatNumber(goals.adjusted_calorie_cap_kcal)} kcal`,
        ] : undefined} />
      <Progress label="Protein" unit="g" metric="protein_g" amount={totals.protein_g} target={goals?.protein_min_g} />
      {!goals && !showSettings && <Text style={entryStyles.muted}>No targets applied on this date. Set targets in Settings.</Text>}
      {(showSettings || !goals) && <Action label={goals ? 'Settings' : 'Set daily targets'} href="/settings" tone="secondary" />}
    </View>
  );
}

function Progress({ label, unit, metric, amount, target, goalDetails }: {
  label: string; unit: string; metric: TrackerKey; amount: NutritionAmount; target?: number; goalDetails?: string[];
}) {
  const { fraction, status } = describeProgress(metric, amount, target);
  const intake = describeAmount(amount, unit);
  const goal = target === undefined ? null : `${formatNumber(target)} ${unit} ${metric === 'kcal' ? 'maximum' : 'minimum'}`;
  const details = goalDetails ?? (goal ? [goal] : []);
  const description = [intake, ...details, status].filter(Boolean).join('. ');
  const exceeded = metric === 'kcal' && amount.total !== null && target !== undefined &&
    compareNutritionAmounts(amount.total, target) > 0;

  return (
    <View style={entryStyles.group} accessible
      accessibilityRole={fraction === null ? 'text' : 'progressbar'}
      accessibilityLabel={`${label}. ${description}`}
      accessibilityValue={fraction === null ? undefined : { min: 0, max: 100, now: Math.round(fraction * 100) }}>
      <View style={styles.metricHeading}>
        <Text style={entryStyles.label}>{label}</Text>
        <Text style={styles.intake}>{intake}</Text>
      </View>
      {fraction !== null && (
        <View style={styles.track}>
          <LinearGradient colors={progressColors(fraction, exceeded)} start={{ x: 0, y: 0 }} end={{ x: 1, y: 0 }}
            style={[styles.fill, { width: `${fraction * 100}%` }]} />
        </View>
      )}
      {details.map(detail => <Text key={detail} style={entryStyles.muted}>{detail}</Text>)}
      {status && <Text style={exceeded ? entryStyles.error : entryStyles.body}>{status}</Text>}
    </View>
  );
}

const low = [193, 62, 55];
const middle = [164, 109, 28];
const met = [31, 121, 75];

function progressColor(fraction: number) {
  const from = fraction < 0.5 ? low : middle;
  const to = fraction < 0.5 ? middle : met;
  const mix = fraction < 0.5 ? fraction * 2 : (fraction - 0.5) * 2;
  return `rgb(${from.map((channel, index) => Math.round(channel + (to[index] - channel) * mix)).join(', ')})`;
}

function progressColors(fraction: number, exceeded: boolean): [string, string] {
  if (exceeded) return ['#dc7468', '#a52428'];
  if (fraction >= 1) return ['#52a473', '#1f794b'];
  return [progressColor(fraction * 0.7), progressColor(fraction)];
}

function MealRow({ meal }: { meal: Meal }) {
  const values = portionNutrition(meal.snapshot, meal.portion);
  const calories = values?.find(value => value.key === 'kcal');
  const protein = values?.find(value => value.key === 'protein_g');
  return (
    <EntryCardLink href={{ pathname: '/meals/[id]', params: { id: meal.id } }} hint="Edit or delete this meal">
      <Text style={entryStyles.label}>{meal.snapshot.name}</Text>
      <Text style={entryStyles.muted}>
        {formatTime(meal.time)}
        {meal.source === 'recipe' ? ` · ${formatPortion(meal.portion)}` : meal.snapshot.name !== ateOutLabel ? ` · ${ateOutLabel}` : ''}
      </Text>
      <Text style={entryStyles.body}>
        {calories?.total == null ? 'Calories unknown' : describeAmount(calories, 'kcal')}
        {' · '}
        {protein?.total == null ? 'Protein unknown' : `${describeAmount(protein, 'g')} protein`}
      </Text>
    </EntryCardLink>
  );
}

const styles = StyleSheet.create({
  metricHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 },
  intake: { ...entryStyles.label, fontSize: 18, color: '#152c25' },
  track: { height: 10, backgroundColor: '#e2ece3', borderRadius: 8, overflow: 'hidden' },
  fill: { height: '100%', borderRadius: 8 },
  mealList: { gap: 12 },
});
