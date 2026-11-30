import type { SQLiteDatabase } from 'expo-sqlite';
import { Link } from 'expo-router';
import { useCallback } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Action, StorageStatus, entryStyles } from '../components/EntryUI';
import { getGoals, type DailyGoals } from '../db/goals';
import { listMealsForDay, type Meal } from '../db/meals';
import { useStorageQuery } from '../db/useStorageQuery';
import { formatNumber } from '../nutrition';
import { MealUndo } from './MealUndo';
import {
  describeAmount, describeProgress, formatPortion, portionNutrition, summarizeIntake,
  type NutritionAmount, type TrackerKey,
} from './nutrition';

type Props = { day: string; showSettings?: boolean; onUndone?: () => void };

export function MealDay({ day, showSettings = false, onUndone }: Props) {
  const { result, retry } = useStorageQuery(useCallback(
    (database: SQLiteDatabase) => Promise.all([listMealsForDay(database, day), getGoals(database, day)]),
    [day],
  ));

  function refreshAfterUndo() {
    retry();
    onUndone?.();
  }

  return (
    <>
      <MealUndo onUndone={refreshAfterUndo} />
      {result.status !== 'ready' ? <StorageStatus status={result.status} retry={retry} /> : (
        <>
          <DayProgress meals={result.data[0]} goals={result.data[1]} showSettings={showSettings} />
          <Action label="Log meal" href={{ pathname: '/meals/pick', params: { day } }} />
          <View style={entryStyles.card}>
            <Text accessibilityRole="header" style={entryStyles.heading}>Meals</Text>
            {result.data[0].length === 0 && <Text style={entryStyles.muted}>No meals logged for this day.</Text>}
            {result.data[0].map(meal => <MealRow key={meal.id} meal={meal} />)}
          </View>
        </>
      )}
    </>
  );
}

function DayProgress({ meals, goals, showSettings }: { meals: Meal[]; goals: DailyGoals | null; showSettings: boolean }) {
  const totals = summarizeIntake(meals);
  return (
    <View style={entryStyles.card}>
      <Text accessibilityRole="header" style={entryStyles.heading}>Daily intake</Text>
      <Progress label="Calories" unit="kcal" metric="kcal" amount={totals.kcal} target={goals?.calorie_cap_kcal} />
      <Progress label="Protein" unit="g" metric="protein_g" amount={totals.protein_g} target={goals?.protein_min_g} />
      {!goals && !showSettings && <Text style={entryStyles.muted}>No targets applied on this date. Set targets in Settings.</Text>}
      {(showSettings || !goals) && <Action label={goals ? 'Settings' : 'Set daily targets'} href="/settings" tone="secondary" />}
    </View>
  );
}

function Progress({ label, unit, metric, amount, target }: {
  label: string; unit: string; metric: TrackerKey; amount: NutritionAmount; target?: number;
}) {
  const { fraction, status } = describeProgress(metric, amount, target);
  const intake = describeAmount(amount, unit);
  const goal = target === undefined ? null : `${formatNumber(target)} ${unit} ${metric === 'kcal' ? 'maximum' : 'minimum'}`;
  const description = [intake, goal, status].filter(Boolean).join('. ');
  const exceeded = metric === 'kcal' && amount.total !== null && target !== undefined && amount.total > target && status !== 'At limit';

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
          <View style={[styles.fill, exceeded && styles.exceeded, { width: `${fraction * 100}%` }]} />
        </View>
      )}
      {goal && <Text style={entryStyles.muted}>{goal}</Text>}
      {status && <Text style={exceeded ? entryStyles.error : entryStyles.body}>{status}</Text>}
    </View>
  );
}

function MealRow({ meal }: { meal: Meal }) {
  const values = portionNutrition(meal.snapshot, meal.portion);
  const calories = values?.find(value => value.key === 'kcal');
  const protein = values?.find(value => value.key === 'protein_g');
  return (
    <Link href={{ pathname: '/meals/[id]', params: { id: meal.id } }} asChild>
      <Pressable accessibilityRole="link" accessibilityHint="Edit or delete this meal"
        style={({ pressed }) => [styles.meal, pressed && entryStyles.disabled]}>
        <Text style={entryStyles.label}>{meal.snapshot.name}</Text>
        <Text style={entryStyles.muted}>{formatPortion(meal.portion)}</Text>
        <Text style={entryStyles.body}>
          {calories?.total == null ? 'Calories unknown' : describeAmount(calories, 'kcal')}
          {' · '}
          {protein?.total == null ? 'Protein unknown' : `${describeAmount(protein, 'g')} protein`}
        </Text>
      </Pressable>
    </Link>
  );
}

const styles = StyleSheet.create({
  metricHeading: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'baseline', flexWrap: 'wrap', gap: 6 },
  intake: { ...entryStyles.label, fontSize: 18, color: '#152c25' },
  track: { height: 10, backgroundColor: '#e2ece3', borderRadius: 8, overflow: 'hidden' },
  fill: { height: '100%', backgroundColor: '#205542', borderRadius: 8 },
  exceeded: { backgroundColor: '#9b2e27' },
  meal: { minHeight: 48, borderTopWidth: 1, borderTopColor: '#dce4db', gap: 4, paddingTop: 12 },
});
