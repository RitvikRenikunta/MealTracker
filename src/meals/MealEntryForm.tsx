import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Action, EntryScreen, Field, FormError, entryStyles } from '../components/EntryUI';
import { confirmMealWarning, mealSavedFeedback } from '../components/mealFeedback';
import { useDatabase } from '../db/databaseContext';
import { CalorieLimitWarning, deleteMeal, InsufficientPreppedStockError, logMeal, updateMeal, type Meal } from '../db/meals';
import { useLocalDay } from '../hooks/useLocalDay';
import { editableNumber, formatNumber, parseQuantity } from '../nutrition';
import { MonthCalendar } from './MonthCalendar';
import { formatDay } from './calendar';
import { describeAmount, formatPortion, portionInServings, portionNutrition, trackerKeys, type MealSnapshot, type PortionUnit } from './nutrition';

type Props = { snapshot: MealSnapshot } & ({ meal: Meal } | { recipeId: string; day: string; consumePreppedStock?: boolean });

export function MealEntryForm(props: Props) {
  const database = useDatabase();
  const today = useLocalDay();
  const meal = 'meal' in props ? props.meal : null;
  const date = 'day' in props ? props.day : props.meal.day;
  const [day, setDay] = useState(date);
  const [unit, setUnit] = useState<PortionUnit>(meal?.portion.unit ?? 'serving');
  const [amountText, setAmountText] = useState(() => editableNumber(meal?.portion.amount ?? 1));
  const [calendarMonth, setCalendarMonth] = useState<string | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const focused = useRef(false);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; };
  }, []));

  const { snapshot } = props;
  const amount = parseQuantity(amountText);
  const portion = amount === null ? null : { amount, unit };
  const preview = portion ? portionNutrition(snapshot, portion) : null;
  const consumePreppedStock = !('meal' in props) && props.consumePreppedStock;
  const stockServings = consumePreppedStock && portion ? portionInServings(snapshot, portion) : null;

  function chooseUnit(next: PortionUnit) {
    if (unit === next) return;
    if (amount !== null && snapshot.cookedWeight !== null) {
      const from = unit === 'serving' ? snapshot.servings : snapshot.cookedWeight;
      const to = next === 'serving' ? snapshot.servings : snapshot.cookedWeight;
      const converted = amount / from * to;
      if (Number.isFinite(converted) && converted > 0) setAmountText(editableNumber(converted));
    }
    setUnit(next);
  }

  function close() {
    if (!focused.current) return;
    if (router.canGoBack()) router.back();
    else router.replace('/history');
  }

  async function save(allowOverCalorieLimit = false) {
    if (!database || inFlight.current) return;
    setAttempted(true);
    setError(null);
    if (!portion || !preview) return;
    inFlight.current = true;
    setBusy('save');
    setCalendarMonth(null);
    try {
      if ('meal' in props) {
        await updateMeal(database, props.meal.id, day, portion);
      } else {
        await logMeal(database, props.recipeId, day, portion, {
          consumePreppedStock: props.consumePreppedStock, allowOverCalorieLimit,
        });
        mealSavedFeedback();
      }
      close();
    } catch (error) {
      if (error instanceof CalorieLimitWarning) {
        if (focused.current) {
          const message = `This brings ${formatDay(day)} to at least ${formatNumber(error.projectedCalories)} kcal. Your limit is ${formatNumber(error.limit)} kcal.`;
          confirmMealWarning('Over the calorie limit', message, 'Log anyway', () => {
            if (focused.current) void save(true);
          });
        }
      } else {
        setError(error instanceof InsufficientPreppedStockError
          ? 'There aren’t enough prepped servings on hand. Enter a smaller portion or update Inventory.'
          : 'Couldn’t save the meal. Your changes are still in the form.');
      }
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function remove(id: string) {
    if (!database || inFlight.current) return;
    inFlight.current = true;
    setBusy('delete');
    setCalendarMonth(null);
    setError(null);
    try {
      await deleteMeal(database, id);
      close();
    } catch {
      setError('Couldn’t delete the meal. Try again.');
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function confirmRemoval(id: string) {
    Alert.alert('Delete meal entry?', 'This removes the portion from the daily totals.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void remove(id); } },
    ]);
  }

  return (
    <EntryScreen>
      <Text accessibilityRole="header" style={entryStyles.title}>{snapshot.name}</Text>
      <View style={entryStyles.card}>
        <Text style={entryStyles.label}>Meal date</Text>
        <Text style={entryStyles.body}>{formatDay(day)}</Text>
        <Action
          label={calendarMonth ? 'Close calendar' : 'Change date'}
          tone="secondary"
          disabled={busy !== null}
          onPress={() => setCalendarMonth(calendarMonth ? null : day.slice(0, 7))}
        />
      </View>
      {calendarMonth && (
        <MonthCalendar month={calendarMonth} selectedDay={day} today={today} onMonthChange={setCalendarMonth}
          onDaySelect={value => { setDay(value); setCalendarMonth(null); }} />
      )}
      <View style={entryStyles.card}>
        <Text accessibilityRole="header" style={entryStyles.heading}>Portion</Text>
        {snapshot.cookedWeight !== null && (
          <View style={entryStyles.row}>
            <UnitButton label="Servings" selected={unit === 'serving'} disabled={busy !== null} onPress={() => chooseUnit('serving')} />
            <UnitButton label="Grams" selected={unit === 'g'} disabled={busy !== null} onPress={() => chooseUnit('g')} />
          </View>
        )}
        <Field
          label={unit === 'g' ? 'Grams eaten' : 'Servings eaten'}
          placeholder={unit === 'g' ? 'e.g. 150' : 'e.g. 1½ or 1.5'}
          inputMode={unit === 'g' ? 'decimal' : 'text'}
          value={amountText}
          onChangeText={setAmountText}
          editable={busy === null}
          error={attempted && !preview ? 'Enter a valid portion greater than zero.' : undefined}
        />
      </View>
      {preview && (
        <View style={entryStyles.card}>
          <Text accessibilityRole="header" style={entryStyles.heading}>Portion nutrition</Text>
          {preview.filter(value => value.key === trackerKeys[0] || value.key === trackerKeys[1]).map(value => (
            <Text key={value.key} style={entryStyles.body}>{value.label} · {describeAmount(value, value.unit)}</Text>
          ))}
        </View>
      )}
      {stockServings !== null && (
        <Text style={entryStyles.body}>
          Logging this meal deducts {formatPortion({ amount: stockServings, unit: 'serving' })} from Prepped Meals.
        </Text>
      )}
      {error && <FormError>{error}</FormError>}
      <Action label={busy === 'save' ? 'Saving…' : meal ? 'Save changes' : 'Log meal'}
        onPress={() => { void save(); }} disabled={busy !== null} />
      {meal && (
        <Action label={busy === 'delete' ? 'Deleting…' : 'Delete meal entry'} tone="destructive"
          disabled={busy !== null} onPress={() => confirmRemoval(meal.id)} />
      )}
    </EntryScreen>
  );
}

function UnitButton({ label, selected, disabled, onPress }: {
  label: string; selected: boolean; disabled: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="radio" accessibilityState={{ checked: selected, disabled }} disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [entryStyles.button, !selected && entryStyles.secondary,
        (pressed || disabled) && entryStyles.disabled, styles.unit]}>
      <Text style={[entryStyles.buttonText, !selected && entryStyles.secondaryText]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  unit: { flexGrow: 1 },
});
