import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { Action, EntryScreen, Field, FormError, StorageStatus, entryStyles } from '../components/EntryUI';
import { confirmMealWarning, mealSavedFeedback } from '../components/mealFeedback';
import { useDatabase } from '../db/databaseContext';
import { deleteGroceryItem, saveGroceryItem, type GroceryItem } from '../db/groceryItems';
import { createPreppedMealFromRecipe, deletePreppedMeal, RecipeStockWarning, savePreppedMeal, type PreppedMeal } from '../db/preppedMeals';
import { listRecipes, type RecipeSummary } from '../db/recipes';
import { useStorageQuery } from '../db/useStorageQuery';
import { editableNumber, parseQuantity } from '../nutrition';
import { inventorySections } from './sections';

export type InventoryEntry =
  | { section: 'groceries'; item: GroceryItem | null }
  | { section: 'prepped'; meal: PreppedMeal | null; sourceRecipe?: RecipeSummary };

type RecipeLink = Pick<RecipeSummary, 'id' | 'name'>;

export function InventoryEditor({ entry }: { entry: InventoryEntry }) {
  const database = useDatabase();
  const grocery = entry.section === 'groceries';
  const item = grocery ? entry.item : null;
  const meal = grocery ? null : entry.meal;
  const sourceRecipe = grocery ? undefined : entry.sourceRecipe;
  const id = item?.id ?? meal?.id;
  const entryType = grocery ? 'grocery item' : 'prepped meal';
  const [name, setName] = useState(item?.name ?? meal?.name ?? sourceRecipe?.name ?? '');
  const [amountText, setAmountText] = useState(() => editableNumber(
    item?.quantity ?? meal?.servings_on_hand ?? sourceRecipe?.servings,
  ));
  const [unit, setUnit] = useState(item?.unit ?? '');
  const [brand, setBrand] = useState(item?.brand ?? '');
  const [preparation, setPreparation] = useState(item?.preparation ?? '');
  const [recipe, setRecipe] = useState<RecipeLink | null>(() => meal?.recipe_id && meal.recipe_name
    ? { id: meal.recipe_id, name: meal.recipe_name }
    : null);
  const [choosingRecipe, setChoosingRecipe] = useState(false);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState<'save' | 'delete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const inFlight = useRef(false);
  const focused = useRef(false);

  useFocusEffect(useCallback(() => {
    focused.current = true;
    return () => { focused.current = false; };
  }, []));

  const amount = parseQuantity(amountText, { allowZero: id !== undefined });
  const amountError = id === undefined
    ? 'Enter a number or fraction greater than zero.'
    : 'Enter a number or fraction of zero or more.';
  const validName = !!name.trim();
  const validUnit = !grocery || !!unit.trim();
  const editable = busy === null;

  async function save(allowStockShortage = false) {
    if (!database || inFlight.current) return;
    setAttempted(true);
    setError(null);
    if (!validName || !validUnit || amount === null) return;

    inFlight.current = true;
    setBusy('save');
    try {
      if (grocery) {
        await saveGroceryItem(database, { name, quantity: amount, unit, brand, preparation }, id);
      } else if (sourceRecipe) {
        const { hasOptionalShortage } = await createPreppedMealFromRecipe(database, sourceRecipe.id, name, amount, allowStockShortage);
        mealSavedFeedback(hasOptionalShortage);
      } else {
        await savePreppedMeal(database, { name, servings_on_hand: amount, recipe_id: recipe?.id }, id);
      }
      close();
    } catch (error) {
      if (error instanceof RecipeStockWarning) {
        if (focused.current) {
          const details = error.issues.slice(0, 4).join('\n');
          const more = error.issues.length > 4 ? '\nSee the recipe for other ingredients to check.' : '';
          confirmMealWarning('Check required ingredients', details + more, 'Create anyway', () => {
            if (focused.current) void save(true);
          }, 'error');
        }
      } else {
        setError('Couldn’t save stock. Your changes are still in the form. Try saving again.');
      }
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  async function remove() {
    if (!database || !id || inFlight.current) return;
    inFlight.current = true;
    setBusy('delete');
    setError(null);
    try {
      if (grocery) await deleteGroceryItem(database, id);
      else await deletePreppedMeal(database, id);
      close();
    } catch {
      setError('Couldn’t delete this inventory entry. Try again.');
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  }

  function close() {
    if (!focused.current) return;
    if (sourceRecipe) router.dismissTo(inventorySections.prepped.href);
    else if (router.canGoBack()) router.back();
    else router.replace(inventorySections[entry.section].href);
  }

  function confirmRemoval() {
    const savedName = item?.name ?? meal?.name;
    Alert.alert(`Delete ${entryType}?`, `This permanently removes ${savedName} from Inventory.`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void remove(); } },
    ]);
  }

  return (
    <EntryScreen>
      <View style={entryStyles.card}>
        <Field label={grocery ? 'Ingredient name' : 'Dish name'} value={name} onChangeText={setName}
          editable={editable} error={attempted && !validName ? 'Enter a name.' : undefined} />
        <Field label={grocery ? 'Quantity on hand' : 'Servings on hand'} value={amountText}
          onChangeText={setAmountText} editable={editable} placeholder="e.g. 1.5 or 1/2"
          inputMode="text" error={attempted && amount === null ? amountError : undefined} />
        {id && <Text style={entryStyles.muted}>Saving zero removes this entry from Inventory.</Text>}
        {sourceRecipe && <Text style={entryStyles.muted}>Linked recipe · {sourceRecipe.name}</Text>}
        {grocery && (
          <>
            <Field label="Unit" value={unit} onChangeText={setUnit} editable={editable}
              autoCapitalize="none" placeholder="e.g. cups, g, cans or each"
              error={attempted && !validUnit ? 'Enter a unit.' : undefined} />
            <Field label="Brand (optional)" value={brand} onChangeText={setBrand} editable={editable} />
            <Field label="Preparation (optional)" value={preparation} onChangeText={setPreparation}
              editable={editable} placeholder="e.g. raw or cooked" />
          </>
        )}
      </View>
      {!grocery && !sourceRecipe && (
        <View style={entryStyles.card}>
          <Text accessibilityRole="header" style={entryStyles.heading}>Saved recipe (optional)</Text>
          <Text style={entryStyles.body}>{recipe?.name ?? 'No recipe linked'}</Text>
          <Action label={choosingRecipe ? 'Close recipe list' : recipe ? 'Change recipe' : 'Link a recipe'}
            tone="secondary" disabled={!editable} onPress={() => setChoosingRecipe(open => !open)} />
          {recipe && (
            <Action label="Clear recipe link" tone="secondary" disabled={!editable}
              onPress={() => { setRecipe(null); setChoosingRecipe(false); }} />
          )}
          {choosingRecipe && (
            <RecipePicker disabled={!editable} onSelect={choice => { setRecipe(choice); setChoosingRecipe(false); }} />
          )}
        </View>
      )}
      {error && <FormError>{error}</FormError>}
      <Action label={busy === 'save' ? 'Saving…' : sourceRecipe ? 'Add to Inventory' : 'Save stock'}
        onPress={() => { void save(); }} disabled={!editable} />
      {id && (
        <Action label={busy === 'delete' ? 'Deleting…' : `Delete ${entryType}`} tone="destructive"
          onPress={confirmRemoval} disabled={!editable} />
      )}
    </EntryScreen>
  );
}

const recipePageSize = 8;

function RecipePicker({ disabled, onSelect }: { disabled: boolean; onSelect: (recipe: RecipeLink) => void }) {
  const { result, retry } = useStorageQuery(listRecipes);
  const [search, setSearch] = useState('');
  const [visibleCount, setVisibleCount] = useState(recipePageSize);
  const term = search.trim().toLocaleLowerCase();
  const matches = result.status === 'ready'
    ? result.data.filter(recipe => recipe.name.toLocaleLowerCase().includes(term))
    : [];

  if (result.status !== 'ready') return <StorageStatus status={result.status} retry={retry} />;

  return (
    <View style={entryStyles.group}>
      <Field label="Search saved recipes" value={search} editable={!disabled} autoCorrect={false}
        onChangeText={text => { setSearch(text); setVisibleCount(recipePageSize); }} />
      {matches.length === 0 && (
        <Text style={entryStyles.muted}>{term ? 'No recipes match your search.' : 'No recipes saved yet.'}</Text>
      )}
      {matches.slice(0, visibleCount).map(recipe => (
        <Action key={recipe.id} label={recipe.name} tone="secondary" disabled={disabled} onPress={() => onSelect(recipe)} />
      ))}
      {matches.length > visibleCount && (
        <Action label="Show more recipes" tone="secondary" disabled={disabled}
          onPress={() => setVisibleCount(count => count + recipePageSize)} />
      )}
    </View>
  );
}
