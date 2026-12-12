import { useEffect, useState } from 'react';
import { ActivityIndicator, Modal, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, EntryScreen, Field, FormError, entryStyles } from '../components/EntryUI';
import { editableNumber, formatNumber, missingRequiredIngredientNutrients, nutrients, parseQuantity, type NutrientValues } from '../nutrition';
import { fetchFood, searchFoods } from './client';
import { matchingPortions, measurementKey, resolveFood, type Conversion, type FoodSource } from './conversion';
import type { FoodDetails, FoodIdentity, FoodKind } from './food';

type Measurement = Parameters<typeof resolveFood>[1];
type Result<T> = { key: string } & ({ data: T } | { error: string });

const kinds: { value: FoodKind; label: string }[] = [
  { value: 'all', label: 'All' }, { value: 'generic', label: 'Generic' }, { value: 'branded', label: 'Branded' },
];

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Food lookup failed. Retry or enter nutrition manually.';
}

export function FoodLookup({ name, initialBrand, measurement, onClose, onApply, onManual }: {
  name: string;
  initialBrand: string;
  measurement: Measurement;
  onClose: () => void;
  onApply: (source: FoodSource) => void;
  onManual: (values?: NutrientValues) => void;
}) {
  const [query, setQuery] = useState(name.slice(0, 100));
  const [brand, setBrand] = useState(initialBrand.slice(0, 100));
  const [kind, setKind] = useState<FoodKind>('all');
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [conversion, setConversion] = useState<Conversion | null>(null);
  const [search, setSearch] = useState<Result<Awaited<ReturnType<typeof searchFoods>>>>();
  const [detail, setDetail] = useState<Result<FoodDetails>>();
  const term = query.trim().replace(/\s+/g, ' ');
  const brandTerm = brand.trim().replace(/\s+/g, ' ');
  const searchKind = brandTerm ? 'branded' : kind;
  const searchKey = JSON.stringify([term, searchKind, brandTerm, page, attempt]);
  const detailKey = JSON.stringify([selectedId, attempt]);
  const currentSearch = search?.key === searchKey ? search : null;
  const currentDetail = detail?.key === detailKey ? detail : null;
  const food = currentDetail && 'data' in currentDetail ? currentDetail.data : undefined;
  const resolved = food ? resolveFood(food, measurement, conversion) : null;
  const usableNutrition = resolved && !missingRequiredIngredientNutrients(resolved.values).length ? resolved : null;

  useEffect(() => {
    if (term.length < 2 || selectedId !== null) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      void searchFoods(term, searchKind, brandTerm, page, controller.signal).then(
        data => { if (!controller.signal.aborted) setSearch({ key: searchKey, data }); },
        error => { if (!controller.signal.aborted) setSearch({ key: searchKey, error: errorMessage(error) }); },
      );
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [brandTerm, page, searchKey, searchKind, selectedId, term]);

  useEffect(() => {
    if (selectedId === null) return;
    const controller = new AbortController();
    void fetchFood(selectedId, controller.signal).then(
      data => { if (!controller.signal.aborted) setDetail({ key: detailKey, data }); },
      error => { if (!controller.signal.aborted) setDetail({ key: detailKey, error: errorMessage(error) }); },
    );
    return () => controller.abort();
  }, [detailKey, selectedId]);

  const retry = () => setAttempt(value => value + 1);

  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={onClose}>
      <SafeAreaView style={entryStyles.screen} edges={['top', 'bottom']}>
        <EntryScreen>
          <Text accessibilityRole="header" style={entryStyles.heading}>Look up ingredient</Text>
          <View style={entryStyles.row}>
            <Action label="Close" tone="secondary" onPress={onClose} />
            <Action label="Enter nutrition manually" tone="secondary" onPress={() => onManual(resolved?.values)} />
          </View>
          {selectedId === null ? (
            <>
              <Field label="Search USDA foods" value={query} maxLength={100} autoCorrect={false} returnKeyType="search"
                onChangeText={value => { setQuery(value); setPage(1); }} />
              <Field label="Brand (optional)" value={brand} maxLength={100} autoCorrect={false} returnKeyType="search"
                onChangeText={value => { setBrand(value); setPage(1); }} />
              <View style={entryStyles.row}>
                {kinds.map(option => (
                  <Action key={option.value} label={option.label} tone={searchKind === option.value ? 'primary' : 'secondary'}
                    onPress={() => {
                      setKind(option.value);
                      if (option.value !== 'branded') setBrand('');
                      setPage(1);
                    }} />
                ))}
              </View>
              {term.length < 2 ? <Text style={entryStyles.muted}>Enter at least two characters.</Text> :
                !currentSearch ? <ActivityIndicator accessibilityLabel="Searching USDA foods" /> :
                  'error' in currentSearch ? <LookupError message={currentSearch.error} retry={retry} /> : (
                    <>
                      {currentSearch.data.results.length === 0 && <Text style={entryStyles.muted}>No matching foods.</Text>}
                      {currentSearch.data.results.map((item, index) => (
                        <View key={`${item.fdcId}-${index}`} style={entryStyles.card}>
                          <FoodTitle food={item} />
                          <Action label="Select food" tone="secondary" onPress={() => {
                            setConversion(null);
                            setDetail(undefined);
                            setSelectedId(item.fdcId);
                          }} />
                        </View>
                      ))}
                      <View style={entryStyles.row}>
                        {page > 1 && <Action label="Previous page" tone="secondary" onPress={() => setPage(page - 1)} />}
                        {currentSearch.data.nextPage !== null && <Action label="Next page" tone="secondary" onPress={() => setPage(page + 1)} />}
                      </View>
                    </>
                  )}
            </>
          ) : (
            <>
              <Action label="Back to results" tone="secondary" onPress={() => setSelectedId(null)} />
              {!currentDetail ? <ActivityIndicator accessibilityLabel="Loading USDA food" /> :
                'error' in currentDetail ? <LookupError message={currentDetail.error} retry={retry} /> : (
                  <>
                    <FoodConversion food={currentDetail.data} measurement={measurement} conversion={conversion}
                      onChoose={setConversion} />
                    <Action label="Apply USDA nutrition" disabled={!usableNutrition}
                      onPress={() => { if (usableNutrition) onApply(usableNutrition.source); }} />
                  </>
                )}
            </>
          )}
        </EntryScreen>
      </SafeAreaView>
    </Modal>
  );
}

function LookupError({ message, retry }: { message: string; retry: () => void }) {
  return <View style={entryStyles.group}><FormError>{message}</FormError><Action label="Retry" onPress={retry} tone="secondary" /></View>;
}

function FoodTitle({ food }: { food: FoodIdentity }) {
  return (
    <View style={entryStyles.group}>
      <Text style={entryStyles.label}>{food.description}</Text>
      <Text style={entryStyles.muted}>{[food.brand, food.preparation, food.dataType].filter(Boolean).join(' · ')}</Text>
    </View>
  );
}

export function FoodConversion({ food, measurement, conversion, onChoose, disabled }: {
  food: FoodDetails;
  measurement: Measurement;
  conversion: Conversion | null;
  onChoose: (conversion: Conversion) => void;
  disabled?: boolean;
}) {
  const key = measurementKey(measurement);
  const resolved = resolveFood(food, measurement, conversion);
  const missingNutrition = resolved ? missingRequiredIngredientNutrients(resolved.values) : [];
  const portions = matchingPortions(food, measurement.unit);
  const basis = food.basis;
  const amount = `${measurement.quantity.trim()} ${measurement.unit.trim()}`;
  const measurementType = basis?.unit === 'g' ? 'weight' : 'volume';
  const activeConversion = resolved?.source.conversion;
  const showPortionChoices = portions.length > 1 || (portions.length === 1 && activeConversion?.method !== 'portion');

  return (
    <View style={entryStyles.card}>
      <FoodTitle food={food} />
      <Text style={entryStyles.muted}>Source: USDA FoodData Central</Text>
      {!basis ? <FormError>USDA did not provide a usable measurement basis. Enter nutrition manually.</FormError> : !key ? (
        <FormError>Enter an amount and unit in the recipe editor to calculate nutrition.</FormError>
      ) : (
        <>
          <Text style={entryStyles.body}>
            {amount}
            {resolved ? ` = ${formatNumber(resolved.source.resolvedAmount)} ${basis.unit}` : ''}
          </Text>
          <Text style={entryStyles.muted}>
            USDA nutrition reference: {basis.kind === 'labelServing'
              ? `per label serving (${formatNumber(basis.amount)} ${basis.unit})`
              : `per ${formatNumber(basis.amount)} ${basis.unit}`}
          </Text>
          {!resolved && (
            <Text style={entryStyles.body}>
              {portions.length === 0
                ? `USDA has no matching portion. Enter the total ${measurementType} for ${amount}.`
                : `Choose a USDA portion that matches your ingredient or enter the total ${measurementType} for ${amount}.`}
            </Text>
          )}
          {activeConversion?.method !== 'direct' && (
            <>
              {showPortionChoices && portions.map(({ index, portion }) => (
                <Action key={index} label={`${portion.label} · ${formatNumber(portion.equivalent)} ${portion.unit}`}
                  tone={activeConversion?.method === 'portion' && activeConversion.index === index ? 'primary' : 'secondary'}
                  onPress={() => onChoose({ method: 'portion', index })} disabled={disabled} />
              ))}
              <EquivalentField key={key} unit={basis.unit} measurement={key} conversion={conversion} disabled={disabled} onChoose={onChoose} />
            </>
          )}
          {resolved && (
            <>
              <Text style={entryStyles.muted}>{resolved.source.conversion.method === 'equivalent' ? `Using your entered ${measurementType}` :
                resolved.source.conversion.method === 'portion'
                  ? `Using USDA portion: ${food.portions[resolved.source.conversion.index].label}`
                  : 'Using standard units (U.S. customary for household volume)'}</Text>
              {nutrients.map(({ key: nutrient, label, unit }) => (
                <Text key={nutrient} style={entryStyles.body}>
                  {label} · {resolved.values[nutrient] === null ? 'Unknown' : `${formatNumber(resolved.values[nutrient])} ${unit}`}
                </Text>
              ))}
              {missingNutrition.length > 0 && (
                <FormError>{`USDA does not report usable ${missingNutrition.map(({ label }) => label.toLowerCase()).join(' and ')}. Choose another food or enter nutrition manually.`}</FormError>
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}

function EquivalentField({ unit, measurement, conversion, disabled, onChoose }: {
  unit: NonNullable<FoodDetails['basis']>['unit'];
  measurement: string;
  conversion: Conversion | null;
  disabled?: boolean;
  onChoose: (conversion: Conversion) => void;
}) {
  const [text, setText] = useState(() => conversion?.method === 'equivalent' && conversion.measurementKey === measurement
    ? editableNumber(conversion.amount) : '');
  const amount = parseQuantity(text);
  const measurementType = unit === 'g' ? 'weight' : 'volume';
  return (
    <View style={entryStyles.group}>
      <Field label={`Total ${measurementType} (${unit})`} inputMode="decimal" value={text} onChangeText={setText} editable={!disabled}
        error={text.trim() && amount === null ? `Enter a ${measurementType} greater than zero.` : undefined} />
      <Action label={`Use this ${measurementType}`} tone="secondary" disabled={disabled || amount === null}
        onPress={() => { if (amount !== null) onChoose({ method: 'equivalent', amount, measurementKey: measurement }); }} />
    </View>
  );
}
