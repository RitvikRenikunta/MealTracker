import { nutrients, parseQuantity, type NutrientValues } from '../nutrition';
import { isFoodDetails, isPositive, isRecord, type FoodDetails, type FoodPortion } from './food';

type Measurement = { quantity: string; unit: string; preparation: string };
type PortionChoice = { method: 'portion'; index: number };
type EquivalentChoice = { method: 'equivalent'; measurementKey: string; amount: number };
export type Conversion = { method: 'direct' } | PortionChoice | EquivalentChoice;
export type FoodSource = {
  food: FoodDetails;
  conversion: Conversion;
  preparation: string;
  resolvedAmount: number;
};

const fluidOunce = 29.5735295625;
const units = new Map<string, { dimension: 'mass' | 'volume' | 'count'; unit: string; factor: number }>();

function addUnit(dimension: 'mass' | 'volume' | 'count', unit: string, factor: number, aliases: string[]) {
  for (const name of [unit, ...aliases]) units.set(name, { dimension, unit, factor });
}

addUnit('mass', 'g', 1, ['gram', 'grams', 'grm']);
addUnit('mass', 'kg', 1000, ['kilogram', 'kilograms']);
addUnit('mass', 'oz', 28.349523125, ['ounce', 'ounces', 'weight ounce', 'weight ounces']);
addUnit('mass', 'lb', 453.59237, ['lbs', 'pound', 'pounds']);
addUnit('volume', 'ml', 1, ['milliliter', 'milliliters', 'millilitre', 'millilitres', 'mlt']);
addUnit('volume', 'l', 1000, ['liter', 'liters', 'litre', 'litres']);
addUnit('volume', 'cup', fluidOunce * 8, ['cups', 'us cup', 'us cups', 'cup (us)']);
addUnit('volume', 'tbsp', fluidOunce / 2, ['tablespoon', 'tablespoons']);
addUnit('volume', 'tsp', fluidOunce / 6, ['teaspoon', 'teaspoons']);
addUnit('volume', 'fl oz', fluidOunce, ['fl. oz.', 'fluid ounce', 'fluid ounces']);
addUnit('count', 'piece', 1, ['pieces', 'pc', 'pcs', 'each']);
addUnit('count', 'serving', 1, ['servings']);
addUnit('count', 'slice', 1, ['slices']);
addUnit('count', 'egg', 1, ['eggs']);
addUnit('count', 'clove', 1, ['cloves']);

function normalizeUnit(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function standardUnitFactor(from: string, to: string) {
  const fromKey = normalizeUnit(from);
  const toKey = normalizeUnit(to);
  if (fromKey && fromKey === toKey) return 1;
  if ([fromKey, toKey].every(key => key === 'can' || key === 'cans')) return 1;
  const source = units.get(fromKey);
  const target = units.get(toKey);
  if (!source || !target || source.dimension !== target.dimension) return null;
  if (source.dimension === 'count' && source.unit !== target.unit &&
      !([source.unit, target.unit].includes('egg') && [source.unit, target.unit].includes('piece'))) return null;
  return source.factor / target.factor;
}

export function preparationKey(value: string) {
  return value.trim().toLowerCase().replace(/\s+/g, ' ');
}

export function measurementKey(measurement: Measurement) {
  const quantity = parseQuantity(measurement.quantity);
  const unit = normalizeUnit(measurement.unit);
  return quantity === null || !unit ? '' : JSON.stringify([quantity, unit, preparationKey(measurement.preparation)]);
}

function portionMeasure(portion: FoodPortion) {
  const measure = normalizeUnit(portion.measure ?? '');
  if (measure && measure !== 'undetermined' && measure !== 'quantity not specified') return measure;
  return normalizeUnit(portion.modifier ?? '').split(',')[0].trim();
}

function portionFactor(portion: FoodPortion, inputUnit: string) {
  if (portion.amount === null) return null;
  const sourceUnit = portionMeasure(portion);
  if (!sourceUnit) return null;
  const source = units.get(sourceUnit);
  const input = units.get(inputUnit);
  if (source && input && source.dimension === input.dimension &&
      (source.dimension !== 'count' || source.unit === input.unit)) {
    return input.factor / source.factor * (portion.equivalent / portion.amount);
  }
  if (sourceUnit === inputUnit) return portion.equivalent / portion.amount;
  return null;
}

export function matchingPortions(food: FoodDetails, unit: string) {
  const orderedUnit = normalizeUnit(unit);
  return food.portions.flatMap((portion, index) => {
    const factor = portionFactor(portion, orderedUnit);
    return portion.unit === food.basis?.unit && factor !== null && isPositive(factor) ? [{ index, portion, factor }] : [];
  });
}

export function resolveFood(food: FoodDetails, measurement: Measurement, conversion: Conversion | null) {
  const { basis } = food;
  const key = measurementKey(measurement);
  const quantity = parseQuantity(measurement.quantity);
  if (!basis || !key || quantity === null) return null;
  const canonical = normalizeUnit(measurement.unit);
  const input = units.get(canonical);
  let choice: Conversion;
  let resolvedAmount: number;

  if (input?.dimension === (basis.unit === 'g' ? 'mass' : 'volume')) {
    choice = { method: 'direct' };
    resolvedAmount = quantity * input.factor;
  } else if (conversion?.method === 'equivalent') {
    if (conversion.measurementKey !== key) return null;
    choice = conversion;
    resolvedAmount = conversion.amount;
  } else {
    const matches = matchingPortions(food, canonical);
    const selected = matches.find(match => conversion?.method === 'portion' && match.index === conversion.index);
    const portion = selected ?? (matches.length === 1 ? matches[0] : undefined);
    if (!portion) return null;
    choice = { method: 'portion', index: portion.index };
    resolvedAmount = quantity * portion.factor;
  }

  if (!isPositive(resolvedAmount)) return null;
  const ratio = resolvedAmount / basis.amount;
  if (!isPositive(ratio)) return null;
  const values: NutrientValues = { kcal: null, protein_g: null, fiber_g: null, fat_g: null, carbs_g: null };
  for (const { key } of nutrients) {
    const value = food.nutrients[key];
    if (value === null) continue;
    const scaled = value * ratio;
    if (!Number.isFinite(scaled)) return null;
    values[key] = scaled;
  }
  const source: FoodSource = {
    food, conversion: choice, resolvedAmount, preparation: preparationKey(measurement.preparation),
  };
  return { source, values };
}

export function readFoodSource(json: string): FoodSource {
  const value: unknown = JSON.parse(json);
  if (isRecord(value) && isFoodDetails(value.food) && value.food.basis && isPositive(value.resolvedAmount) &&
      typeof value.preparation === 'string' && isRecord(value.conversion)) {
    const choice = value.conversion;
    let conversion: Conversion | undefined;
    if (choice.method === 'direct') conversion = { method: 'direct' };
    if (choice.method === 'portion' && typeof choice.index === 'number' &&
        Number.isSafeInteger(choice.index) && value.food.portions[choice.index]) {
      conversion = { method: 'portion', index: choice.index };
    }
    if (choice.method === 'equivalent' && isPositive(choice.amount) && typeof choice.measurementKey === 'string') {
      conversion = { method: 'equivalent', amount: choice.amount, measurementKey: choice.measurementKey };
    }
    if (conversion) return { food: value.food, conversion, resolvedAmount: value.resolvedAmount, preparation: value.preparation };
  }
  throw new Error('Saved USDA data is invalid.');
}
