import type { SQLiteDatabase } from 'expo-sqlite';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { Alert, Text, View } from 'react-native';

import { Action, EntryScreen, FormError, StorageStatus, entryStyles } from '../../components/EntryUI';
import { useDatabase } from '../../db/databaseContext';
import { deleteRecipe, getRecipe } from '../../db/recipes';
import { useStorageQuery } from '../../db/useStorageQuery';
import { useLocalDay } from '../../hooks/useLocalDay';
import { MealUndo } from '../../meals/MealUndo';
import { calculateBatchNutrition, formatNumber } from '../../nutrition';

export default function RecipeDetail() {
  const today = useLocalDay();
  const { id } = useLocalSearchParams<{ id: string }>();
  const database = useDatabase();
  const { result, retry } = useStorageQuery(useCallback((connection: SQLiteDatabase) => getRecipe(connection, id), [id]));
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState(false);
  const submitting = useRef(false);
  const recipe = result.status === 'ready' ? result.data : null;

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
      <MealUndo />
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
            {recipe.ingredients.map(ingredient => (
              <View key={ingredient.id} style={entryStyles.group}>
                <Text style={entryStyles.body}>{ingredient.quantity_text} {ingredient.unit} {ingredient.name}</Text>
                {(ingredient.brand || ingredient.preparation) && (
                  <Text style={entryStyles.muted}>{[ingredient.brand, ingredient.preparation].filter(Boolean).join(' · ')}</Text>
                )}
                {ingredient.foodSource && (
                  <Text style={entryStyles.muted}>
                    USDA FoodData Central · {ingredient.foodSource.food.description}
                    {ingredient.foodSource.food.brand ? ` · ${ingredient.foodSource.food.brand}` : ''}
                  </Text>
                )}
              </View>
            ))}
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
          <Action label="Log meal" disabled={deleting} href={{ pathname: '/meals/new', params: { recipeId: id, day: today } }} />
          <Action label="Edit recipe" tone="secondary" disabled={deleting} href={{ pathname: '/recipes/[id]/edit', params: { id } }} />
          <Action label={deleting ? 'Deleting…' : 'Delete recipe'} tone="destructive" onPress={confirmDelete} disabled={deleting} />
          {deleteError && <FormError>Couldn’t delete the recipe. Try again.</FormError>}
        </>
      )}
    </EntryScreen>
  );
}
