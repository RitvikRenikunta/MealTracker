export const foodTypes = ['Foundation', 'SR Legacy', 'Branded'];

const nutrientIds = { protein_g: 1003, fat_g: 1004, carbs_g: 1005, fiber_g: 1079 };
const labelFields = { kcal: 'calories', protein_g: 'protein', fat_g: 'fat', carbs_g: 'carbohydrates', fiber_g: 'fiber' };
const basisUnits = new Map([
  ['g', 'g'], ['grm', 'g'], ['gram', 'g'], ['grams', 'g'],
  ['ml', 'mL'], ['mlt', 'mL'], ['milliliter', 'mL'], ['milliliters', 'mL'],
]);

function text(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

function nutrientAmount(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function positiveAmount(value) {
  return Number.isFinite(value) && value > 0 ? value : null;
}

export function normalizeIdentity(food) {
  const description = text(food?.description);
  if (!description || !Number.isSafeInteger(food.fdcId) || food.fdcId <= 0 || !foodTypes.includes(food.dataType)) {
    return null;
  }

  return {
    fdcId: food.fdcId,
    description,
    dataType: food.dataType,
    brand: text(food.brandName) ?? text(food.brandOwner),
    preparation: text(food.preparationStateCode),
  };
}

function readNutrients(food) {
  const rows = Array.isArray(food.foodNutrients) ? food.foodNutrients : [];
  function read(id, unit) {
    const match = rows.find(row => row?.nutrient?.id === id &&
      text(row.nutrient.unitName)?.toLowerCase() === unit && nutrientAmount(row.amount) !== null);
    return match?.amount ?? null;
  }

  const energyIds = food.dataType === 'Foundation' ? [2047, 2048, 1008] : [1008];
  const kcal = energyIds.map(id => read(id, 'kcal')).find(value => value !== null) ?? null;
  return { kcal, ...Object.fromEntries(Object.entries(nutrientIds).map(([key, id]) => [key, read(id, 'g')])) };
}

function readPortions(food, unit) {
  const portions = Array.isArray(food.foodPortions) ? food.foodPortions : [];
  return portions.flatMap(portion => {
    // FoodPortion reports gramWeight. A volume on its own does not establish a mass.
    const equivalent = unit === 'g' ? positiveAmount(portion?.gramWeight) : null;
    if (equivalent === null) return [];

    const measure = text(portion.measureUnit?.name) ?? text(portion.measureUnit?.abbreviation);
    const modifier = text(portion.modifier);
    const amount = positiveAmount(portion.amount);
    const namedMeasure = measure?.toLowerCase() === 'undetermined' ? null : measure;
    const label = text(portion.portionDescription) ??
      [amount, namedMeasure, modifier].filter(value => value !== null).join(' ');
    if (!label || (!namedMeasure && !modifier && !text(portion.portionDescription))) return [];
    return [{ label, amount, measure: namedMeasure, modifier, equivalent, unit }];
  });
}

export function normalizeFood(food, fetchedAt) {
  const identity = normalizeIdentity(food);
  if (!identity) return null;

  const branded = identity.dataType === 'Branded';
  const unit = branded ? basisUnits.get(text(food.servingSizeUnit)?.toLowerCase()) : 'g';
  if (!unit) {
    return {
      ...identity, fetchedAt, basis: null,
      nutrients: Object.fromEntries(Object.keys(labelFields).map(key => [key, null])),
      portions: [],
    };
  }

  const standardized = readNutrients(food);
  const servingSize = branded ? positiveAmount(food.servingSize) : null;
  const label = Object.fromEntries(Object.entries(labelFields).map(
    ([key, field]) => [key, nutrientAmount(food.labelNutrients?.[field]?.value)],
  ));
  const useLabel = servingSize !== null && standardized.kcal === null &&
    (label.kcal !== null || (Object.values(standardized).every(value => value === null) &&
      Object.values(label).some(value => value !== null)));

  const portions = readPortions(food, unit);
  if (servingSize !== null) {
    portions.push({
      label: text(food.householdServingFullText) ?? 'Label serving',
      amount: 1, measure: 'serving', modifier: null, equivalent: servingSize, unit,
    });
  }

  return {
    ...identity,
    fetchedAt,
    basis: { amount: useLabel ? servingSize : 100, unit, kind: useLabel ? 'labelServing' : 'per100' },
    nutrients: useLabel ? label : standardized,
    portions,
  };
}
