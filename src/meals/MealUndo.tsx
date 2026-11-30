import { createContext, useContext, useRef, useState, type Dispatch, type PropsWithChildren, type SetStateAction } from 'react';
import { Text, View } from 'react-native';

import { Action, FormError, entryStyles } from '../components/EntryUI';
import { useDatabase } from '../db/databaseContext';
import { deleteMeal } from '../db/meals';

type UndoState = { mealId: string | null; setMealId: Dispatch<SetStateAction<string | null>> };
const UndoContext = createContext<UndoState | null>(null);

export function MealUndoProvider({ children }: PropsWithChildren) {
  const [mealId, setMealId] = useState<string | null>(null);
  return <UndoContext.Provider value={{ mealId, setMealId }}>{children}</UndoContext.Provider>;
}

export function useMealUndo() {
  const state = useContext(UndoContext);
  if (!state) throw new Error('MealUndoProvider is required.');
  return state;
}

export function MealUndo({ onUndone }: { onUndone?: () => void }) {
  const { mealId, setMealId } = useMealUndo();
  return mealId ? <UndoNotice key={mealId} mealId={mealId}
    onClose={() => setMealId(current => current === mealId ? null : current)} onUndone={onUndone} /> : null;
}

function UndoNotice({ mealId, onClose, onUndone }: { mealId: string; onClose: () => void; onUndone?: () => void }) {
  const database = useDatabase();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  async function undo() {
    if (!database || inFlight.current) return;
    inFlight.current = true;
    setBusy(true);
    setError(false);
    try {
      await deleteMeal(database, mealId);
    } catch {
      setError(true);
      return;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
    onUndone?.();
    onClose();
  }

  return (
    <View style={entryStyles.card}>
      <Text style={entryStyles.body} accessibilityLiveRegion="polite">Meal logged.</Text>
      {error && <FormError>Couldn’t undo the meal log. Try again.</FormError>}
      <View style={entryStyles.row}>
        <Action label={busy ? 'Undoing…' : 'Undo'} tone="secondary" onPress={undo} disabled={busy || !database} />
        <Action label="Dismiss" tone="secondary" onPress={onClose} disabled={busy} />
      </View>
    </View>
  );
}
