import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { Action, EntryScreen, Field, FormError, entryStyles } from '../components/EntryUI';
import { useDatabase } from '../db/databaseContext';
import { deleteWorkout, saveWorkout, type Workout } from '../db/workouts';
import { useLocalDay } from '../hooks/useLocalDay';
import { formatDay, isTimeKey, localTimeKey } from '../meals/calendar';
import { MonthCalendar } from '../meals/MonthCalendar';
import { editableNumber, parseDecimal } from '../nutrition';

export function WorkoutForm({ initialDay, workout }: { initialDay: string; workout?: Workout }) {
  const database = useDatabase();
  const today = useLocalDay();
  const [day, setDay] = useState(initialDay);
  const [timeText, setTimeText] = useState(() => workout?.local_time ?? localTimeKey());
  const [calendarMonth, setCalendarMonth] = useState<string | null>(null);
  const [activity, setActivity] = useState(workout?.activity ?? '');
  const [durationText, setDurationText] = useState(() => editableNumber(workout?.duration_minutes));
  const [calorieText, setCalorieText] = useState(() => editableNumber(workout?.calories_burned_kcal));
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const focused = useRef(false);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; };
  }, []));

  const duration = parseDecimal(durationText);
  const calories = parseDecimal(calorieText);
  const time = timeText.trim();
  const timeInvalid = !isTimeKey(time);
  const activityInvalid = !activity.trim();
  const durationInvalid = duration === null || duration <= 0;
  const caloriesInvalid = !!calorieText.trim() && calories === null;

  function close() {
    if (!focused.current) return;
    if (router.canGoBack()) router.back();
    else router.replace('/workouts');
  }

  async function save() {
    if (!database || inFlight.current) return;
    setAttempted(true);
    setError(null);
    if (timeInvalid || activityInvalid || durationInvalid || caloriesInvalid) return;

    inFlight.current = true;
    setBusy('save');
    setCalendarMonth(null);
    try {
      await saveWorkout(database, {
        local_date: day, local_time: time, activity, duration_minutes: duration, calories_burned_kcal: calories,
      }, workout?.id);
      close();
    } catch {
      setError('Couldn’t save the workout. Your changes are still in the form.');
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function remove() {
    if (!database || !workout || inFlight.current) return;
    inFlight.current = true;
    setBusy('delete');
    setCalendarMonth(null);
    setError(null);
    try {
      await deleteWorkout(database, workout.id);
      close();
    } catch {
      setError('Couldn’t delete the workout. Try again.');
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function confirmRemoval() {
    Alert.alert('Delete workout?', 'This removes the workout from your log.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void remove(); } },
    ]);
  }

  return (
    <EntryScreen>
      <View style={entryStyles.card}>
        <Text style={entryStyles.label}>Workout date</Text>
        <Text style={entryStyles.body}>{formatDay(day)}</Text>
        <Action label={calendarMonth ? 'Close calendar' : 'Change date'} tone="secondary"
          disabled={busy !== null} onPress={() => setCalendarMonth(calendarMonth ? null : day.slice(0, 7))} />
        <Field label="Workout time (24-hour)" placeholder="e.g. 18:30" value={timeText}
          onChangeText={setTimeText} autoCorrect={false} editable={busy === null}
          error={attempted && timeInvalid ? 'Enter a 24-hour time in HH:MM format.' : undefined} />
      </View>
      {calendarMonth && (
        <MonthCalendar month={calendarMonth} selectedDay={day} today={today} onMonthChange={setCalendarMonth}
          onDaySelect={value => { setDay(value); setCalendarMonth(null); }} />
      )}
      <View style={entryStyles.card}>
        <Field label="Activity" value={activity} onChangeText={setActivity} editable={busy === null}
          placeholder="e.g. Walking" error={attempted && activityInvalid ? 'Enter an activity.' : undefined} />
        <Field label="Duration (minutes)" value={durationText} onChangeText={setDurationText} inputMode="decimal"
          editable={busy === null} error={attempted && durationInvalid ? 'Enter a duration greater than zero.' : undefined} />
        <Field label="Estimated calories burned (kcal, optional)" value={calorieText} onChangeText={setCalorieText}
          inputMode="decimal" editable={busy === null}
          error={attempted && caloriesInvalid ? 'Enter a calorie estimate of zero or more.' : undefined} />
      </View>
      {error && <FormError>{error}</FormError>}
      <Action label={busy === 'save' ? 'Saving…' : workout ? 'Save changes' : 'Log workout'}
        onPress={() => { void save(); }} disabled={busy !== null} />
      {workout && <Action label={busy === 'delete' ? 'Deleting…' : 'Delete workout'} tone="destructive"
        onPress={confirmRemoval} disabled={busy !== null} />}
    </EntryScreen>
  );
}
