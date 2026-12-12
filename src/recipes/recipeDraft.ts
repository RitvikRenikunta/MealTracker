import type { IngredientInput, Recipe, RecipeInput } from '../db/recipes';
import {
  editableNumber, missingRequiredIngredientNutrients, nutrients, parseDecimal, parseQuantity, requiredIngredientNutrients,
  type NutrientKey, type NutrientValues,
} from '../nutrition';
import { preparationKey, resolveFood, type FoodSource } from '../usda/conversion';

export type IngredientDraft = Record<NutrientKey, string> & {
  key: string;
  id?: string;
  name: string;
  quantity: string;
  unit: string;
  brand: string;
  preparation: string;
  required: boolean;
  nutritionMeasurement: string;
  foodSource: FoodSource | null;
};

export function newIngredient(key: string): IngredientDraft {
  return {
    key, name: '', quantity: '', unit: '', brand: '', preparation: '', required: true, nutritionMeasurement: '', foodSource: null,
    kcal: '', protein_g: '', fiber_g: '', fat_g: '', carbs_g: '',
  };
}

export function measurementKey(ingredient: Pick<IngredientDraft, 'quantity' | 'unit'>) {
  const quantity = parseQuantity(ingredient.quantity);
  const unit = ingredient.unit.trim().toLowerCase();
  return quantity === null || !unit ? '' : JSON.stringify([quantity, unit]);
}

export function hasNutrition(ingredient: IngredientDraft) {
  return nutrients.some(({ key }) => ingredient[key].trim() !== '');
}

export function needsNutritionReview(ingredient: IngredientDraft) {
  return hasNutrition(ingredient) && measurementKey(ingredient) !== ingredient.nutritionMeasurement;
}

export function linkedNutrition(ingredient: IngredientDraft) {
  const source = ingredient.foodSource;
  if (!source || source.preparation !== preparationKey(ingredient.preparation)) return null;
  return resolveFood(source.food, ingredient, source.conversion);
}

export function toManualNutrition(ingredient: IngredientDraft, values?: NutrientValues): IngredientDraft {
  if (!values && !ingredient.foodSource) return ingredient;
  const nutrition = values ?? linkedNutrition(ingredient)?.values;
  return {
    ...ingredient, foodSource: null, nutritionMeasurement: measurementKey(ingredient),
    kcal: editableNumber(nutrition?.kcal), protein_g: editableNumber(nutrition?.protein_g),
    fiber_g: editableNumber(nutrition?.fiber_g), fat_g: editableNumber(nutrition?.fat_g),
    carbs_g: editableNumber(nutrition?.carbs_g),
  };
}

export function toRecipeDraft(recipe?: Recipe) {
  return {
    name: recipe?.name ?? '',
    servings: recipe ? editableNumber(recipe.servings) : '1',
    cookedWeight: editableNumber(recipe?.cooked_weight_g),
    instructions: recipe?.instructions.map(({ position, body }) => ({ key: `saved-${position}`, body })) ?? [],
    ingredients: recipe?.ingredients.map(ingredient => {
      const draft = {
        ...ingredient,
        key: ingredient.id,
        quantity: ingredient.quantity_text,
        brand: ingredient.brand ?? '',
        preparation: ingredient.preparation ?? '',
        kcal: editableNumber(ingredient.kcal),
        protein_g: editableNumber(ingredient.protein_g),
        fiber_g: editableNumber(ingredient.fiber_g),
        fat_g: editableNumber(ingredient.fat_g),
        carbs_g: editableNumber(ingredient.carbs_g),
      };
      return { ...draft, nutritionMeasurement: measurementKey(draft) };
    }) ?? [newIngredient('draft-0')],
  };
}

type RecipeDraft = ReturnType<typeof toRecipeDraft>;
type FieldErrors = Record<string, string>;

export function validateRecipeDraft(draft: RecipeDraft) {
  const errors: FieldErrors = {};
  const name = draft.name.trim();
  const servings = parseQuantity(draft.servings);
  const cookedWeight = parseQuantity(draft.cookedWeight);

  if (!name) errors.name = 'Enter a recipe name.';
  if (servings === null) errors.servings = 'Enter a serving yield greater than zero.';
  if (draft.cookedWeight.trim() && cookedWeight === null) {
    errors.cookedWeight = 'Enter a cooked weight greater than zero.';
  }
  if (!draft.ingredients.length) errors.ingredients = 'Add at least one ingredient.';

  const ingredients: IngredientInput[] = draft.ingredients.map(ingredient => {
    const { key, id, quantity: quantityText } = ingredient;
    const quantity = parseQuantity(quantityText);
    const unit = ingredient.unit.trim();
    if (!ingredient.name.trim()) errors[`${key}.name`] = 'Enter an ingredient name.';
    if (quantity === null) errors[`${key}.quantity`] = 'Enter an amount such as 0.5, ½, or 1 1/2.';
    if (!unit) errors[`${key}.unit`] = 'Enter a unit such as g, cup, or piece.';

    const linked = linkedNutrition(ingredient);
    if (ingredient.foodSource && !linked) {
      errors[`${key}.foodSource`] = 'Check the food match and conversion, or enter nutrition manually.';
    } else if (linked && missingRequiredIngredientNutrients(linked.values).length) {
      errors[`${key}.foodSource`] = 'USDA nutrition must include calories and protein. Enter nutrition manually or choose a different food.';
    }
    for (const nutrient of ingredient.foodSource ? [] : nutrients) {
      const text = ingredient[nutrient.key].trim();
      if (!text && requiredIngredientNutrients.some(required => required.key === nutrient.key)) {
        errors[`${key}.${nutrient.key}`] = `Enter ${nutrient.label.toLowerCase()} for this ingredient. Use 0 if it has none.`;
      } else if (text && parseDecimal(text) === null) {
        errors[`${key}.${nutrient.key}`] = 'Enter zero or a positive number.';
      }
    }
    if (!ingredient.foodSource && needsNutritionReview(ingredient)) {
      errors[`${key}.nutrition`] = 'Confirm the nutrition for the new amount or clear the values.';
    }

    return {
      id, name: ingredient.name.trim(), quantity_text: quantityText.trim(), quantity: quantity ?? 0,
      unit, brand: ingredient.brand.trim() || null, preparation: ingredient.preparation.trim() || null, required: ingredient.required,
      kcal: parseDecimal(ingredient.kcal), protein_g: parseDecimal(ingredient.protein_g),
      fiber_g: parseDecimal(ingredient.fiber_g), fat_g: parseDecimal(ingredient.fat_g),
      carbs_g: parseDecimal(ingredient.carbs_g),
      ...linked?.values,
      foodSource: linked?.source ?? null,
    };
  });

  const instructions = draft.instructions.map(({ key, body }) => {
    const instruction = body.trim();
    if (!instruction) errors[`instruction.${key}`] = 'Enter an instruction or remove this row.';
    return instruction;
  });

  const recipe: RecipeInput | null = servings !== null && !Object.keys(errors).length ? {
    name, servings, cooked_weight_g: cookedWeight, instructions, ingredients,
  } : null;
  return { errors, recipe };
}
