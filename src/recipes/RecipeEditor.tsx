import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';

import { Action, EntryScreen, Field, FormError, StorageStatus, entryStyles } from '../components/EntryUI';
import { useDatabase } from '../db/databaseContext';
import { saveRecipe, type Recipe } from '../db/recipes';
import { nutrients, requiredIngredientNutrients, type NutrientKey } from '../nutrition';
import { FoodConversion, FoodLookup } from '../usda/FoodLookup';
import { preparationKey } from '../usda/conversion';
import {
  hasNutrition, measurementKey, needsNutritionReview, newIngredient, toManualNutrition, toRecipeDraft,
  validateRecipeDraft, type IngredientDraft,
} from './recipeDraft';

const optionalNutrients = nutrients.filter(({ key }) => !requiredIngredientNutrients.some(nutrient => nutrient.key === key));

export function RecipeEditor({ initial }: { initial?: Recipe }) {
  const database = useDatabase();
  const [draft, setDraft] = useState(() => toRecipeDraft(initial));
  const [attempted, setAttempted] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const [saving, setSaving] = useState(false);
  const submitting = useRef(false);
  const nextKey = useRef(1);
  const instructionLayouts = useRef(new Map<string, { y: number; height: number }>());
  const dragStart = useRef(0);
  const [drag, setDrag] = useState<{ key: string; offset: number } | null>(null);
  const errors = attempted ? validateRecipeDraft(draft).errors : {};

  function moveInstruction(key: string, target: number) {
    setDraft(previous => {
      const instructions = [...previous.instructions];
      const source = instructions.findIndex(step => step.key === key);
      if (source < 0 || target === source || target < 0 || target >= instructions.length) return previous;
      const [step] = instructions.splice(source, 1);
      instructions.splice(target, 0, step);
      return { ...previous, instructions };
    });
  }

  function updateField(field: 'name' | 'servings' | 'cookedWeight', value: string) {
    setDraft(previous => ({ ...previous, [field]: value }));
  }

  function updateIngredient(key: string, update: (ingredient: IngredientDraft) => IngredientDraft) {
    setDraft(previous => ({
      ...previous,
      ingredients: previous.ingredients.map(ingredient => ingredient.key === key ? update(ingredient) : ingredient),
    }));
  }

  async function submit() {
    if (!database || submitting.current) return;
    setAttempted(true);
    setSaveError(false);
    const { recipe } = validateRecipeDraft(draft);
    if (!recipe) return;

    submitting.current = true;
    setSaving(true);
    let id: string;
    try {
      id = await saveRecipe(database, recipe, initial?.id);
    } catch {
      setSaveError(true);
      return;
    } finally {
      submitting.current = false;
      setSaving(false);
    }
    const detail = { pathname: '/recipes/[id]' as const, params: { id } };
    if (initial) router.dismissTo(detail);
    else router.replace(detail);
  }

  if (!database) return <EntryScreen><StorageStatus status="unavailable" /></EntryScreen>;

  return (
    <EntryScreen scrollEnabled={!drag}>
      <View style={entryStyles.card}>
        <Field label="Recipe name" value={draft.name} editable={!saving} error={errors.name}
          onChangeText={value => updateField('name', value)} />
        <Field label="Batch yield (servings)" value={draft.servings} editable={!saving} error={errors.servings}
          onChangeText={value => updateField('servings', value)} />
        <Field label="Cooked batch weight (g, optional)" value={draft.cookedWeight} editable={!saving}
          error={errors.cookedWeight} inputMode="decimal" onChangeText={value => updateField('cookedWeight', value)} />
      </View>

      <Text accessibilityRole="header" style={entryStyles.heading}>Ingredients</Text>
      {draft.ingredients.map((ingredient, position) => (
        <IngredientEditor key={ingredient.key} ingredient={ingredient} position={position} saving={saving}
          errors={errors} update={update => updateIngredient(ingredient.key, update)}
          remove={() => setDraft(previous => ({
            ...previous, ingredients: previous.ingredients.filter(item => item.key !== ingredient.key),
          }))} />
      ))}
      {errors.ingredients && <FormError>{errors.ingredients}</FormError>}
      <Action label="Add ingredient" tone="secondary" disabled={saving} onPress={() => {
        const ingredient = newIngredient(`draft-${nextKey.current++}`);
        setDraft(previous => ({ ...previous, ingredients: [...previous.ingredients, ingredient] }));
      }} />

      <View style={entryStyles.card}>
        <Text accessibilityRole="header" style={entryStyles.heading}>Instructions (optional)</Text>
        {draft.instructions.map(({ key, body }, index) => {
          const dragging = drag?.key === key;
          const canReorder = !saving && draft.instructions.length > 1;
          function drop(pageY: number) {
              setDrag(null);
              const origin = instructionLayouts.current.get(key);
              if (!origin) return;
              const center = origin.y + origin.height / 2 + pageY - dragStart.current;
              let target = index;
              draft.instructions.forEach((step, position) => {
                const layout = instructionLayouts.current.get(step.key);
                if (!layout) return;
                const midpoint = layout.y + layout.height / 2;
                if (position < index && center < midpoint) target = Math.min(target, position);
                if (position > index && center > midpoint) target = Math.max(target, position);
              });
              moveInstruction(key, target);
          }
          return (
          <View key={key} onLayout={({ nativeEvent }) => instructionLayouts.current.set(key, nativeEvent.layout)}
            style={[styles.instructionRow, dragging && { zIndex: 1, opacity: 0.9, transform: [{ translateY: drag.offset }] }]}>
            <View style={[styles.reorderHandle, !canReorder && entryStyles.disabled]}
              onStartShouldSetResponder={() => canReorder}
              onResponderGrant={({ nativeEvent }) => { dragStart.current = nativeEvent.pageY; setDrag({ key, offset: 0 }); }}
              onResponderMove={({ nativeEvent }) => setDrag({ key, offset: nativeEvent.pageY - dragStart.current })}
              onResponderRelease={({ nativeEvent }) => drop(nativeEvent.pageY)}
              onResponderTerminationRequest={() => false} onResponderTerminate={() => setDrag(null)}
              accessible accessibilityRole="adjustable" accessibilityLabel={`Reorder step ${index + 1}`}
              accessibilityHint="Drag to reorder or adjust to move one position"
              accessibilityState={{ disabled: !canReorder }}
              accessibilityActions={[{ name: 'decrement', label: 'Move up' }, { name: 'increment', label: 'Move down' }]}
              onAccessibilityAction={({ nativeEvent }) => {
                if (canReorder) moveInstruction(key, index + (nativeEvent.actionName === 'increment' ? 1 : -1));
              }}>
              <View style={styles.grip} accessible={false}>
                <View style={styles.gripLine} />
                <View style={styles.gripLine} />
                <View style={styles.gripLine} />
              </View>
            </View>
            <View style={styles.instructionText}>
              <Field label={`Step ${index + 1}`} value={body} multiline editable={!saving}
                error={errors[`instruction.${key}`]} onChangeText={value => setDraft(previous => ({
                  ...previous,
                  instructions: previous.instructions.map(step => step.key === key ? { ...step, body: value } : step),
                }))} />
            </View>
            <Action label={`Remove step ${index + 1}`} tone="destructive" disabled={saving}
              onPress={() => setDraft(previous => ({
                ...previous, instructions: previous.instructions.filter(step => step.key !== key),
              }))} />
          </View>
          );
        })}
        <Action label="Add instruction" tone="secondary" disabled={saving} onPress={() => {
          const step = { key: `draft-${nextKey.current++}`, body: '' };
          setDraft(previous => ({ ...previous, instructions: [...previous.instructions, step] }));
        }} />
      </View>

      {Object.keys(errors).length > 0 && <FormError>Review the highlighted fields before saving.</FormError>}
      {saveError && <FormError>Couldn’t save this recipe. Your changes are still in the form.</FormError>}
      <Action label={saving ? 'Saving…' : 'Save recipe'} onPress={submit} disabled={saving} />
    </EntryScreen>
  );
}

const styles = StyleSheet.create({
  instructionRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', gap: 8 },
  reorderHandle: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center', backgroundColor: 'transparent' },
  grip: { gap: 4 },
  gripLine: { width: 16, height: 2, borderRadius: 1, backgroundColor: '#4e6259' },
  instructionText: { flex: 1, minWidth: 144 },
});

type IngredientEditorProps = {
  ingredient: IngredientDraft;
  position: number;
  saving: boolean;
  errors: Record<string, string>;
  update: (change: (ingredient: IngredientDraft) => IngredientDraft) => void;
  remove: () => void;
};

function IngredientEditor({ ingredient, position, saving, errors, update, remove }: IngredientEditorProps) {
  const [expanded, setExpanded] = useState(false);
  const [lookupOpen, setLookupOpen] = useState(false);
  const source = ingredient.foodSource;
  const preparationChanged = source !== null && source.preparation !== preparationKey(ingredient.preparation);
  const review = needsNutritionReview(ingredient);
  const showNutrition = expanded || review || optionalNutrients.some(({ key }) => errors[`${ingredient.key}.${key}`]);

  function updateNutrient(key: NutrientKey, value: string) {
    update(previous => ({
      ...previous,
      [key]: value,
      nutritionMeasurement: hasNutrition(previous) ? previous.nutritionMeasurement : measurementKey(previous),
    }));
  }

  return (
    <View style={entryStyles.card}>
      <Text accessibilityRole="header" style={entryStyles.heading}>{ingredient.name.trim() || `Ingredient ${position + 1}`}</Text>
      {([
        ['name', 'Ingredient name', undefined],
        ['quantity', 'Amount', 'e.g. ½ or 1 1/2'],
        ['unit', 'Unit', 'e.g. g, cup, or piece'],
        ['brand', 'Brand (optional)', undefined],
        ['preparation', 'Preparation (optional)', 'e.g. raw or cooked'],
      ] as const).map(([field, label, placeholder]) => (
        <Field key={field} label={label} placeholder={placeholder} value={ingredient[field]} editable={!saving}
          error={errors[`${ingredient.key}.${field}`]}
          onChangeText={value => update(previous => ({ ...previous, [field]: value }))} />
      ))}
      <View style={[entryStyles.row, { justifyContent: 'space-between' }]}>
        <Text style={entryStyles.label}>Required ingredient</Text>
        <Switch accessibilityLabel="Required ingredient" value={ingredient.required} disabled={saving}
          onValueChange={required => update(previous => ({ ...previous, required }))} />
      </View>
      <Action label={source ? 'Replace food match' : 'Look up ingredient'} tone="secondary"
        disabled={saving} onPress={() => setLookupOpen(true)} />
      {lookupOpen && (
        <FoodLookup name={ingredient.name} measurement={ingredient} onClose={() => setLookupOpen(false)}
          onApply={foodSource => {
            update(previous => ({ ...previous, name: previous.name.trim() ? previous.name : foodSource.food.description, foodSource }));
            setLookupOpen(false);
          }}
          onManual={values => {
            update(previous => toManualNutrition(previous, values));
            setExpanded(true);
            setLookupOpen(false);
          }}
        />
      )}
      {source ? (
        <>
              <FoodConversion key={`${source.food.dataType}:${source.food.fdcId}`} food={source.food} measurement={ingredient} conversion={source.conversion}
            disabled={saving} onChoose={conversion => update(previous => ({
              ...previous, foodSource: { ...source, conversion },
            }))} />
          {preparationChanged && (
            <View style={entryStyles.group}>
              <FormError>Preparation changed. Confirm the food still matches or select a different food.</FormError>
              <Action label="Confirm food match" tone="secondary" disabled={saving} onPress={() => update(previous => ({
                ...previous, foodSource: { ...source, preparation: preparationKey(previous.preparation) },
              }))} />
            </View>
          )}
          {errors[`${ingredient.key}.foodSource`] && <FormError>{errors[`${ingredient.key}.foodSource`]}</FormError>}
          <Action label="Enter nutrition manually" tone="secondary" disabled={saving} onPress={() => {
            update(previous => toManualNutrition(previous));
            setExpanded(true);
          }} />
        </>
      ) : (
        <>
          <View style={entryStyles.group}>
            <Text style={entryStyles.muted}>
              Enter nutrition for {measurementKey(ingredient) ? `${ingredient.quantity.trim()} ${ingredient.unit.trim()}` : 'the full ingredient amount'}.
            </Text>
            {requiredIngredientNutrients.map(({ key, label, unit }) => (
              <Field key={key} label={`${label} (${unit}, required)`} inputMode="decimal" value={ingredient[key]} editable={!saving}
                error={errors[`${ingredient.key}.${key}`]} onChangeText={value => updateNutrient(key, value)} />
            ))}
          </View>
          {!review && <Action label={showNutrition ? 'Hide optional nutrition' : 'Add optional nutrition'} tone="secondary"
            disabled={saving} onPress={() => setExpanded(!showNutrition)} />}
          {showNutrition && (
            <View style={entryStyles.group}>
              {optionalNutrients.map(({ key, label, unit }) => (
                <Field key={key} label={`${label} (${unit})`} inputMode="decimal" value={ingredient[key]} editable={!saving}
                  error={errors[`${ingredient.key}.${key}`]} onChangeText={value => updateNutrient(key, value)} />
              ))}
            </View>
          )}
          {review && (
            <View style={entryStyles.group}>
              <FormError>{errors[`${ingredient.key}.nutrition`] ?? 'The amount changed. Review the nutrition for this measurement.'}</FormError>
              <Action label="Use these values for this amount" tone="secondary" disabled={saving || !measurementKey(ingredient)}
                onPress={() => update(previous => ({ ...previous, nutritionMeasurement: measurementKey(previous) }))} />
              <Action label="Clear nutrition" tone="secondary" disabled={saving} onPress={() => update(previous => ({
                ...previous, kcal: '', protein_g: '', fiber_g: '', fat_g: '', carbs_g: '', nutritionMeasurement: '',
              }))} />
            </View>
          )}
        </>
      )}
      <Action label="Remove ingredient" tone="destructive" onPress={remove} disabled={saving} />
    </View>
  );
}
