import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';

import { Action, EntryScreen, FormError, StorageStatus, entryStyles } from '../../components/EntryUI';
import { MealStatus } from '../../components/MealStatus';
import { useDatabase } from '../../db/databaseContext';
import { listGroceryItems } from '../../db/groceryItems';
import { deleteRecipe, getRecipe } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { formatDay } from '../../meals/calendar';
import { createGroceryChecker } from '../../meals/stock';
import { calculateBatchNutrition, formatNumber } from '../../nutrition';

export default function RecipeDetail() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const database = useDatabase();
  const { result, retry } = useStorageQuery(useCallback((connection: SQLiteDatabase) => getRecipe(connection, id), [id]));
  const stock = useStorageQuery(listGroceryItems);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const submitting = useRef(false);
  const recipe = result.status === 'ready' ? result.data : null;
  const availability = recipe && stock.result.status === 'ready'
    ? createGroceryChecker(stock.result.data)(recipe.ingredients)
    : null;
  const ingredientIssues = new Map<number, string>();
  const requiredIssues = availability && 'issues' in availability ? availability.issues : [];
  for (const issue of [...requiredIssues, ...(availability?.optionalIssues ?? [])]) {
    for (const index of issue.ingredientIndexes) ingredientIssues.set(index, issue.message);
  }

  async function remove() {
    if (!database || submitting.current) return;
    submitting.current = true;
    setDeleting(true);
    setDeleteError(false);
    try {
      await deleteRecipe(database, id);
    } catch {
      setDeleteError(true);
      return;
    } finally {
      submitting.current = false;
      setDeleting(false);
    }
    router.dismissTo('/recipes');
  }

  function confirmDelete() {
    Alert.alert('Delete recipe?', 'Earlier meal entries will remain in History.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: remove },
    ]);
  }

  return (
    <EntryScreen>
      <Stack.Screen options={{ title: 'Recipe' }} />
      {result.status !== 'ready' && <StorageStatus status={result.status} retry={retry} />}
      {result.status === 'ready' && !recipe && <Text style={entryStyles.body}>This recipe couldn’t be found.</Text>}
      {recipe && (
        <>
          <View style={entryStyles.group}>
            <Text accessibilityRole="header" style={entryStyles.title}>{recipe.name}</Text>
            <Text style={entryStyles.muted}>
              {formatNumber(recipe.servings)} servings
              {recipe.cooked_weight_g !== null ? ` · ${formatNumber(recipe.cooked_weight_g)} g cooked` : ''}
            </Text>
            <Text style={entryStyles.muted}>
              {recipe.last_logged_date ? `Last logged ${formatDay(recipe.last_logged_date)}` : 'Never logged'}
            </Text>
            {availability ? (
              <MealStatus tone={availability.status === 'cook' ? 'ready' : 'warning'}
                label={availability.status === 'cook' ? (availability.optionalIssues ? 'Required ingredients available' : 'You can make the full batch') :
                  availability.status === 'check' ? 'Check ingredients for the full batch' : 'Missing ingredients for the full batch'} />
            ) : <StorageStatus status={stock.result.status === 'ready' ? 'loading' : stock.result.status} retry={stock.retry} />}
          </View>
          <View style={entryStyles.card}>
            <Text accessibilityRole="header" style={entryStyles.heading}>Nutrition</Text>
            {calculateBatchNutrition(recipe.ingredients).map(({ key, label, total, unit, complete }) => (
              <View key={key} style={entryStyles.group}>
                <Text style={entryStyles.label}>{label}</Text>
                <Text style={entryStyles.body}>{total === null ? 'Unknown' :
                  `${formatNumber(total)} ${unit} per batch · ${formatNumber(total / recipe.servings)} ${unit} per serving`}
                </Text>
                {total !== null && !complete && <Text style={entryStyles.muted}>Incomplete</Text>}
              </View>
            ))}
          </View>
          <View style={entryStyles.card}>
            <Text accessibilityRole="header" style={entryStyles.heading}>Ingredients</Text>
            {recipe.ingredients.map((ingredient, index) => {
              const issue = ingredientIssues.get(index);
              const issueColor = ingredient.required ? styles.requiredIssue : styles.optionalIssue;
              return (
                <View key={ingredient.id} style={[entryStyles.group, issue && styles.highlightedIngredient,
                  issue && (ingredient.required ? styles.requiredShortage : styles.optionalShortage)]}>
                  <Text style={[entryStyles.body, issue && styles.shortName, issue && issueColor]}>
                    {ingredient.quantity_text} {ingredient.unit} {ingredient.name}
                    {!ingredient.required && ' · Optional'}
                  </Text>
                  {issue && <Text style={[entryStyles.muted, issueColor]}>{issue}</Text>}
                  {(ingredient.brand || ingredient.preparation) && (
                    <Text style={entryStyles.muted}>{[ingredient.brand, ingredient.preparation].filter(Boolean).join(' · ')}</Text>
                  )}
                  {ingredient.foodSource && (
                    <Text style={entryStyles.muted}>
                      {ingredient.foodSource.food.dataType === 'Custom' ? 'Custom food' : 'USDA FoodData Central'} · {ingredient.foodSource.food.description}
                      {ingredient.foodSource.food.brand ? ` · ${ingredient.foodSource.food.brand}` : ''}
                    </Text>
                  )}
                </View>
              );
            })}
          </View>
          {recipe.instructions.length > 0 && (
            <View style={entryStyles.card}>
              <Text accessibilityRole="header" style={entryStyles.heading}>Instructions</Text>
              {recipe.instructions.map(({ position, body }) => (
                <View key={position} style={entryStyles.group}>
                  <Text style={entryStyles.label}>Step {position}</Text>
                  <Text style={entryStyles.body}>{body}</Text>
                </View>
              ))}
            </View>
          )}
          <Action label="Create meal" disabled={deleting}
            href={{ pathname: '/inventory/[section]', params: { section: 'prepped', recipeId: recipe.id } }} />
          <Action label="Edit recipe" tone="secondary" disabled={deleting} href={{ pathname: '/recipes/[id]/edit', params: { id } }} />
          <Action label={deleting ? 'Deleting…' : 'Delete recipe'} tone="destructive" onPress={confirmDelete} disabled={deleting} />
          {deleteError && <FormError>Couldn’t delete the recipe. Try again.</FormError>}
        </>
      )}
    </EntryScreen>
  );
}

const styles = StyleSheet.create({
  highlightedIngredient: { borderWidth: 1, borderRadius: 10, padding: 10 },
  requiredShortage: { backgroundColor: '#fae8e4', borderColor: '#e6b5af' },
  optionalShortage: { backgroundColor: '#fff3cd', borderColor: '#e1c36a' },
  requiredIssue: { color: '#8d2722' },
  optionalIssue: { color: '#6b4b00' },
  shortName: { fontWeight: '700' },
});
