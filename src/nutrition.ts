export const nutrients = [
  { key: 'kcal', label: 'Calories', unit: 'kcal' },
  { key: 'protein_g', label: 'Protein', unit: 'g' },
  { key: 'fiber_g', label: 'Fiber', unit: 'g' },
  { key: 'fat_g', label: 'Fat', unit: 'g' },
  { key: 'carbs_g', label: 'Carbs', unit: 'g' },
] as const;

export type NutrientKey = (typeof nutrients)[number]['key'];
export type NutrientValues = Record<NutrientKey, number | null>;

export const requiredIngredientNutrients = nutrients.filter(({ key }) => key === 'kcal' || key === 'protein_g');

export function missingRequiredIngredientNutrients(values: NutrientValues) {
  return requiredIngredientNutrients.filter(({ key }) => values[key] == null);
}

const fractionSymbols: Record<string, string> = {
  '¼': '1/4', '½': '1/2', '¾': '3/4',
  '⅐': '1/7', '⅑': '1/9', '⅒': '1/10', '⅓': '1/3', '⅔': '2/3',
  '⅕': '1/5', '⅖': '2/5', '⅗': '3/5', '⅘': '4/5', '⅙': '1/6',
  '⅚': '5/6', '⅛': '1/8', '⅜': '3/8', '⅝': '5/8', '⅞': '7/8',
};

export function parseDecimal(text: string) {
  const value = text.trim().replace(',', '.');
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(value)) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function parseQuantity(text: string, { allowZero = false } = {}) {
  const value = Array.from(text, character =>
    fractionSymbols[character] ? ` ${fractionSymbols[character]}` : character,
  ).join('').replaceAll('⁄', '/').trim();
  const fraction = /^(?:(\d+)\s+)?(\d+)\s*\/\s*(\d+)$/.exec(value);
  const quantity = fraction
    ? Number(fraction[1] ?? 0) + Number(fraction[2]) / Number(fraction[3])
    : parseDecimal(value);
  return quantity !== null && Number.isFinite(quantity) && (quantity > 0 || (allowZero && quantity === 0))
    ? quantity
    : null;
}

export function calculateBatchNutrition(ingredients: readonly NutrientValues[]) {
  return nutrients.map(nutrient => {
    let known = 0;
    let total = 0;
    for (const ingredient of ingredients) {
      const value = ingredient[nutrient.key];
      if (value !== null) {
        known += 1;
        total += value;
      }
    }
    return { ...nutrient, total: known ? total : null, complete: known > 0 && known === ingredients.length };
  });
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
const inputFormat = new Intl.NumberFormat('en-US', { useGrouping: false, maximumSignificantDigits: 21 });

export function formatNumber(value: number) {
  return numberFormat.format(value);
}

// Expand scientific notation when loading saved values into decimal fields.
export function editableNumber(value: number | null | undefined) {
  return value == null ? '' : inputFormat.format(value);
}
