import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { Text, View } from 'react-native';

import { Action, EntryScreen, Field, FormError, StorageStatus, entryStyles } from '../components/EntryUI';
import { useDatabase } from '../db/databaseContext';
import { getGoals, localDateKey, saveGoals, type DailyGoals } from '../db/goals';
import { useStorageQuery } from '../db/useStorageQuery';
import { editableNumber, parseDecimal } from '../nutrition';

export default function Settings() {
  const { result, retry } = useStorageQuery(getGoals);
  return (
    <EntryScreen>
      <Stack.Screen options={{ title: 'Settings' }} />
      {result.status === 'ready' ? <GoalsForm goals={result.data} /> : <StorageStatus status={result.status} retry={retry} />}
      <View style={entryStyles.card}>
        <Text accessibilityRole="header" style={entryStyles.heading}>Local storage</Text>
        <Text style={entryStyles.body}>
          Recipes and targets are saved on this device. This version has no in-app backup or device sync.
          Deleting the app can remove its data.
        </Text>
      </View>
    </EntryScreen>
  );
}

function GoalsForm({ goals }: { goals: DailyGoals | null }) {
  const database = useDatabase();
  const [calories, setCalories] = useState(editableNumber(goals?.calorie_cap_kcal));
  const [protein, setProtein] = useState(editableNumber(goals?.protein_min_g));
  const [attempted, setAttempted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [status, setStatus] = useState<'saved' | 'error' | null>(null);
  const submitting = useRef(false);
  const calorieValue = parseDecimal(calories);
  const proteinValue = parseDecimal(protein);
  const calorieInvalid = calorieValue === null || calorieValue <= 0;
  const proteinInvalid = proteinValue === null || proteinValue <= 0;

  async function submit() {
    if (!database || submitting.current) return;
    setAttempted(true);
    setStatus(null);
    if (calorieInvalid || proteinInvalid) return;
    submitting.current = true;
    setSaving(true);
    try {
      const saved = await saveGoals(database, localDateKey(), {
        calorie_cap_kcal: calorieValue,
        protein_min_g: proteinValue,
      });
      setCalories(editableNumber(saved.calorie_cap_kcal));
      setProtein(editableNumber(saved.protein_min_g));
      setStatus('saved');
    } catch {
      setStatus('error');
    } finally {
      submitting.current = false;
      setSaving(false);
    }
  }

  return (
    <View style={entryStyles.card}>
      <Text accessibilityRole="header" style={entryStyles.heading}>Daily targets</Text>
      <Text style={entryStyles.muted}>
        Changes apply starting today. Logged workout calories are added to the base limit for that day.
      </Text>
      <Field label="Base calorie limit (kcal)" inputMode="decimal" value={calories} editable={!saving}
        error={attempted && calorieInvalid ? 'Enter a base calorie limit greater than zero.' : undefined}
        onChangeText={value => { setCalories(value); setStatus(null); }} />
      <Field label="Protein minimum (g)" inputMode="decimal" value={protein} editable={!saving}
        error={attempted && proteinInvalid ? 'Enter a protein minimum greater than zero.' : undefined}
        onChangeText={value => { setProtein(value); setStatus(null); }} />
      <Action label={saving ? 'Saving…' : 'Save targets'} onPress={submit} disabled={saving} />
      {status === 'saved' && <Text style={entryStyles.body} accessibilityLiveRegion="polite">Daily targets saved.</Text>}
      {status === 'error' && <FormError>Couldn’t save your targets. Your changes are still in the form.</FormError>}
    </View>
  );
}
