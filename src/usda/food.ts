import { nutrients, type NutrientValues } from '../nutrition';

export type FoodKind = 'all' | 'generic' | 'branded';
export type BasisUnit = 'g' | 'mL';
export type FoodIdentity = {
  fdcId: number;
  description: string;
  dataType: 'Foundation' | 'SR Legacy' | 'Branded';
  brand: string | null;
  preparation: string | null;
};
export type FoodBasis = { amount: number; unit: BasisUnit; kind: 'per100' | 'labelServing' };
export type FoodPortion = {
  label: string;
  amount: number | null;
  measure: string | null;
  modifier: string | null;
  equivalent: number;
  unit: BasisUnit;
};
export type FoodDetails = FoodIdentity & {
  fetchedAt: string;
  basis: FoodBasis | null;
  nutrients: NutrientValues;
  portions: FoodPortion[];
};

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isPositive(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

function optionalText(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

export function isFoodIdentity(value: unknown): value is FoodIdentity {
  return isRecord(value) && isPositive(value.fdcId) && Number.isSafeInteger(value.fdcId) &&
    typeof value.description === 'string' && !!value.description.trim() &&
    (value.dataType === 'Foundation' || value.dataType === 'SR Legacy' || value.dataType === 'Branded') &&
    optionalText(value.brand) && optionalText(value.preparation);
}

function isBasisUnit(value: unknown): value is BasisUnit {
  return value === 'g' || value === 'mL';
}

export function isFoodDetails(value: unknown): value is FoodDetails {
  if (!isRecord(value)) return false;
  const { fetchedAt, basis, nutrients: values, portions } = value;
  return isFoodIdentity(value) && typeof fetchedAt === 'string' && Number.isFinite(Date.parse(fetchedAt)) &&
    (basis === null || (isRecord(basis) && isPositive(basis.amount) && isBasisUnit(basis.unit) &&
    (basis.kind === 'per100' || basis.kind === 'labelServing'))) &&
    isRecord(values) && nutrients.every(({ key }) => {
      const amount = values[key];
      return amount === null || amount === 0 || isPositive(amount);
    }) &&
    Array.isArray(portions) && portions.every(portion => isRecord(portion) &&
      typeof portion.label === 'string' && (portion.amount === null || isPositive(portion.amount)) &&
      optionalText(portion.measure) && optionalText(portion.modifier) &&
      isPositive(portion.equivalent) && isBasisUnit(portion.unit));
}
