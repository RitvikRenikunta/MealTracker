import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';

import { Action, EntryScreen, Field, FormError, entryStyles } from '../components/EntryUI';
import { confirmMealWarning, mealSavedFeedback } from '../components/mealFeedback';
import { useDatabase } from '../db/databaseContext';
import {
  ateOutLabel, CalorieLimitWarning, deleteMeal, InsufficientPreppedStockError, logMeal, saveAteOutMeal, updateMeal, type Meal,
} from '../db/meals';
import { useLocalDay } from '../hooks/useLocalDay';
import { editableNumber, formatNumber, nutrients, parseDecimal, parseQuantity, type NutrientKey, type NutrientValues } from '../nutrition';
import { MonthCalendar } from './MonthCalendar';
import { formatDay, isTimeKey, localTimeKey } from './calendar';
import { describeAmount, formatPortion, portionInServings, portionNutrition, trackerKeys, type MealSnapshot, type PortionUnit } from './nutrition';

type Props =
  | { meal: Meal }
  | { ateOut: true; day: string }
  | { recipeId: string; day: string; snapshot: MealSnapshot; consumePreppedStock?: boolean };

export function MealEntryForm(props: Props) {
  const database = useDatabase();
  const today = useLocalDay();
  const meal = 'meal' in props ? props.meal : null;
  const newRecipe = 'recipeId' in props ? props : null;
  const ateOut = 'ateOut' in props || meal?.source === 'ate_out';
  const date = 'day' in props ? props.day : props.meal.day;
  const [day, setDay] = useState(date);
  const [timeText, setTimeText] = useState(() => meal?.time ?? localTimeKey());
  const [unit, setUnit] = useState<PortionUnit>(meal?.portion.unit ?? 'serving');
  const [amountText, setAmountText] = useState(() => editableNumber(meal?.portion.amount ?? 1));
  const [mealName, setMealName] = useState(() => ateOut && meal?.snapshot.name !== ateOutLabel ? meal?.snapshot.name ?? '' : '');
  const [macroTexts, setMacroTexts] = useState<Partial<Record<NutrientKey, string>>>(() => ateOut
    ? Object.fromEntries(meal?.snapshot.batch.map(nutrient => [nutrient.key, editableNumber(nutrient.total)]) ?? [])
    : {});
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

  const snapshot = newRecipe?.snapshot ?? meal?.snapshot;
  const amount = parseQuantity(amountText);
  const portion = amount === null ? null : { amount, unit };
  const preview = snapshot && portion ? portionNutrition(snapshot, portion) : null;
  const time = timeText.trim();
  const timeInvalid = !isTimeKey(time);
  const stockServings = newRecipe?.consumePreppedStock && snapshot && portion ? portionInServings(snapshot, portion) : null;
  const macroValues: NutrientValues = { kcal: null, protein_g: null, fiber_g: null, fat_g: null, carbs_g: null };
  const invalidMacros = new Set<NutrientKey>();
  if (ateOut) {
    for (const { key } of nutrients) {
      const text = macroTexts[key]?.trim() ?? '';
      macroValues[key] = parseDecimal(text);
      if (macroValues[key] === null && (text || key === 'kcal' || key === 'protein_g')) invalidMacros.add(key);
    }
  }

  function chooseUnit(next: PortionUnit) {
    if (unit === next) return;
    if (amount !== null && snapshot && snapshot.cookedWeight !== null) {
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
    if (timeInvalid || (ateOut ? invalidMacros.size > 0 : !portion || !preview)) return;
    inFlight.current = true;
    setBusy('save');
    setCalendarMonth(null);
    try {
      if (ateOut) {
        await saveAteOutMeal(database, { day, time, name: mealName, values: macroValues }, { id: meal?.id, allowOverCalorieLimit });
      } else if (meal && portion) {
        await updateMeal(database, meal.id, day, portion, time);
      } else if (newRecipe && portion) {
        await logMeal(database, newRecipe.recipeId, day, portion, {
          consumePreppedStock: newRecipe.consumePreppedStock, allowOverCalorieLimit, time,
        });
      }
      if (!meal) mealSavedFeedback();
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
      <Text accessibilityRole="header" style={entryStyles.title}>{ateOut ? ateOutLabel : snapshot?.name}</Text>
      <View style={entryStyles.card}>
        <Text style={entryStyles.label}>Meal date</Text>
        <Text style={entryStyles.body}>{formatDay(day)}</Text>
        <Action
          label={calendarMonth ? 'Close calendar' : 'Change date'}
          tone="secondary"
          disabled={busy !== null}
          onPress={() => setCalendarMonth(calendarMonth ? null : day.slice(0, 7))}
        />
        <Field label="Time consumed (24-hour)" placeholder="e.g. 18:30" value={timeText}
          onChangeText={setTimeText} autoCorrect={false} editable={busy === null}
          error={attempted && timeInvalid ? 'Enter a 24-hour time in HH:MM format.' : undefined} />
      </View>
      {calendarMonth && (
        <MonthCalendar month={calendarMonth} selectedDay={day} today={today} onMonthChange={setCalendarMonth}
          onDaySelect={value => { setDay(value); setCalendarMonth(null); }} />
      )}
      {ateOut ? (
        <View style={entryStyles.card}>
          <Text accessibilityRole="header" style={entryStyles.heading}>Meal nutrition</Text>
          <Field label="Meal name (optional)" value={mealName} onChangeText={setMealName} editable={busy === null} />
          {nutrients.map(({ key, label, unit: nutrientUnit }) => (
            <Field key={key} label={`${label} (${nutrientUnit}) · ${key === 'kcal' || key === 'protein_g' ? 'required' : 'optional'}`}
              value={macroTexts[key] ?? ''} inputMode="decimal" editable={busy === null}
              onChangeText={value => setMacroTexts(previous => ({ ...previous, [key]: value }))}
              error={attempted && invalidMacros.has(key) ? 'Enter a number of zero or more.' : undefined} />
          ))}
        </View>
      ) : (
        <View style={entryStyles.card}>
          <Text accessibilityRole="header" style={entryStyles.heading}>Portion</Text>
          {snapshot?.cookedWeight != null && (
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
      )}
      {!ateOut && preview && (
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
