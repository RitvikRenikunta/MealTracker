import { SQLiteProvider, useSQLiteContext } from 'expo-sqlite';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Modal, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Action, EntryScreen, Field, FormError, entryStyles } from '../components/EntryUI';
import { mealSavedFeedback } from '../components/mealFeedback';
import { editableNumber, formatNumber, missingRequiredIngredientNutrients, nutrients, parseDecimal, parseQuantity, type NutrientValues } from '../nutrition';
import { saveCustomFood, searchCustomFoods } from '../db/customFoods';
import { useDatabase } from '../db/databaseContext';
import { fetchFood, searchFoods } from './catalog';
import { matchingPortions, measurementKey, resolveFood, type Conversion, type FoodSource } from './conversion';
import type { FoodDetails, FoodIdentity } from './food';

type Measurement = Parameters<typeof resolveFood>[1];
type Result<T> = { key: string } & ({ data: T } | { error: string });

const catalogAsset = { assetId: require('../../assets/usda-foundation-2026-10-legacy-2018-04.db') };

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : 'Food lookup failed. Retry or enter nutrition manually.';
}

type LookupProps = {
  name: string;
  measurement: Measurement;
  onClose: () => void;
  onApply: (source: FoodSource) => void;
  onManual: (values?: NutrientValues) => void;
};

export function FoodLookup(props: LookupProps) {
  const [catalogError, setCatalogError] = useState(false);
  return (
    <Modal animationType="slide" presentationStyle="pageSheet" onRequestClose={props.onClose}>
      <SafeAreaView style={entryStyles.screen} edges={['top', 'bottom']}>
        <EntryScreen>
          <Text accessibilityRole="header" style={entryStyles.heading}>Look up ingredient</Text>
          <Action label="Close" tone="secondary" onPress={props.onClose} />
          {catalogError ? (
            <LookupError message="Couldn’t open the offline USDA catalog." retry={() => setCatalogError(false)} />
          ) : (
            <SQLiteProvider databaseName="usda-foundation-2026-10-legacy-2018-04.db" assetSource={catalogAsset}
              onError={() => setCatalogError(true)}>
              <CatalogLookup {...props} />
            </SQLiteProvider>
          )}
          {catalogError && <Action label="Enter nutrition manually" tone="secondary" onPress={() => props.onManual()} />}
        </EntryScreen>
      </SafeAreaView>
    </Modal>
  );
}

function CatalogLookup({ name, measurement, onApply, onManual }: LookupProps) {
  const database = useSQLiteContext();
  const userDatabase = useDatabase();
  const [custom, setCustom] = useState(false);
  const [adding, setAdding] = useState(false);
  const [customFood, setCustomFood] = useState<FoodDetails | null>(null);
  const [query, setQuery] = useState(name.slice(0, 100));
  const [page, setPage] = useState(1);
  const [attempt, setAttempt] = useState(0);
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [conversion, setConversion] = useState<Conversion | null>(null);
  const [search, setSearch] = useState<Result<{ results: (FoodIdentity | FoodDetails)[]; nextPage: number | null }>>();
  const [detail, setDetail] = useState<Result<FoodDetails>>();
  const term = query.trim().replace(/\s+/g, ' ');
  const searchKey = JSON.stringify([term, page, attempt, custom]);
  const detailKey = JSON.stringify([selectedId, attempt]);
  const currentSearch = search?.key === searchKey ? search : null;
  const currentDetail = detail?.key === detailKey ? detail : null;
  const food = customFood ?? (currentDetail && 'data' in currentDetail ? currentDetail.data : undefined);
  const resolved = food ? resolveFood(food, measurement, conversion) : null;
  const usableNutrition = resolved && !missingRequiredIngredientNutrients(resolved.values).length ? resolved : null;

  useEffect(() => {
    if (adding || (!custom && term.length < 2) || selectedId !== null || customFood) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      const request = custom && userDatabase ? searchCustomFoods(userDatabase, term, page) : searchFoods(database, term, page);
      void request.then(
        data => { if (!controller.signal.aborted) setSearch({ key: searchKey, data }); },
        error => { if (!controller.signal.aborted) setSearch({ key: searchKey, error: errorMessage(error) }); },
      );
    }, 150);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [adding, custom, customFood, database, page, searchKey, selectedId, term, userDatabase]);

  useEffect(() => {
    if (selectedId === null) return;
    const controller = new AbortController();
    void fetchFood(database, selectedId).then(
      data => { if (!controller.signal.aborted) setDetail({ key: detailKey, data }); },
      error => { if (!controller.signal.aborted) setDetail({ key: detailKey, error: errorMessage(error) }); },
    );
    return () => controller.abort();
  }, [database, detailKey, selectedId]);

  const retry = () => setAttempt(value => value + 1);
  if (adding && userDatabase) return <CustomFoodForm database={userDatabase} onCancel={() => setAdding(false)}
    onSaved={foodName => { setAdding(false); setCustom(true); setPage(1); setQuery(foodName); retry(); }} />;

  return (
    <>
      <Action label="Enter nutrition manually" tone="secondary" onPress={() => onManual(resolved?.values)} />
      {selectedId === null && !customFood ? (
        <>
          {userDatabase && <View style={entryStyles.row}>
            <Action label="USDA foods" tone={custom ? 'secondary' : 'primary'} onPress={() => { setCustom(false); setPage(1); }} />
            <Action label="My foods" tone={custom ? 'primary' : 'secondary'} onPress={() => { setCustom(true); setPage(1); }} />
            <Action label="Add custom food" tone="secondary" onPress={() => setAdding(true)} />
          </View>}
          <Field label={custom ? 'Search my foods' : 'Search offline USDA foods'} value={query} maxLength={100} autoCorrect={false} returnKeyType="search"
            onChangeText={value => { setQuery(value); setPage(1); }} />
          {!custom && term.length < 2 ? <Text style={entryStyles.muted}>Enter at least two characters.</Text> :
            !currentSearch ? <ActivityIndicator accessibilityLabel="Searching USDA foods" /> :
              'error' in currentSearch ? <LookupError message={currentSearch.error} retry={retry} /> : (
                <>
                  {currentSearch.data.results.length === 0 && <Text style={entryStyles.muted}>No matching foods.</Text>}
                  {currentSearch.data.results.map(item => (
                    <View key={item.fdcId} style={entryStyles.card}>
                      <FoodTitle food={item} />
                      <Action label="Select food" tone="secondary" onPress={() => {
                        setConversion(null);
                        setDetail(undefined);
                        if ('nutrients' in item) setCustomFood(item);
                        else setSelectedId(item.fdcId);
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
          <Action label="Back to results" tone="secondary" onPress={() => { setSelectedId(null); setCustomFood(null); }} />
          {!food ? (currentDetail && 'error' in currentDetail
            ? <LookupError message={currentDetail.error} retry={retry} />
            : <ActivityIndicator accessibilityLabel="Loading food" />) : (
              <>
                <FoodConversion food={food} measurement={measurement} conversion={conversion}
                  onChoose={setConversion} />
                <Action label="Apply nutrition" disabled={!usableNutrition}
                  onPress={() => { if (usableNutrition) onApply(usableNutrition.source); }} />
              </>
            )}
        </>
      )}
    </>
  );
}

function CustomFoodForm({ database, onCancel, onSaved }: {
  database: Parameters<typeof saveCustomFood>[0]; onCancel: () => void; onSaved: (name: string) => void;
}) {
  const [name, setName] = useState('');
  const [fields, setFields] = useState<Partial<Record<keyof NutrientValues, string>>>({});
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  async function save() {
    if (pending.current) return;
    const values = Object.fromEntries(nutrients.map(({ key }) => [key, parseDecimal(fields[key] ?? '')])) as NutrientValues;
    if (!name.trim() || missingRequiredIngredientNutrients(values).length || nutrients.some(({ key }) => fields[key]?.trim() && values[key] === null)) {
      setError('Enter a name, calories, and protein. Use zero or a positive number for nutrition values.');
      return;
    }
    pending.current = true;
    setSaving(true);
    setError('');
    try {
      await saveCustomFood(database, name, values);
      mealSavedFeedback();
      onSaved(name.trim());
    } catch {
      setError('Couldn’t save this food. Try again.');
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }

  return <View style={entryStyles.card}>
    <Field label="Food name" value={name} onChangeText={setName} editable={!saving} maxLength={100} />
    <Text style={entryStyles.body}>Enter nutrition per 100 g.</Text>
    {nutrients.map(({ key, label, unit }) => (
      <Field key={key} label={`${label} (${unit}, ${key === 'kcal' || key === 'protein_g' ? 'required' : 'optional'})`}
        value={fields[key] ?? ''} inputMode="decimal" editable={!saving}
        onChangeText={value => setFields(previous => ({ ...previous, [key]: value }))} />
    ))}
    {error && <FormError>{error}</FormError>}
    <Action label="Save custom food" disabled={saving} onPress={() => void save()} />
    <Action label="Cancel" tone="secondary" disabled={saving} onPress={onCancel} />
  </View>;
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
      <Text style={entryStyles.muted}>{food.dataType === 'Custom' ? 'Custom food' : 'Source: USDA FoodData Central'}</Text>
      {!basis ? <FormError>USDA did not provide a usable measurement basis. Enter nutrition manually.</FormError> : !key ? (
        <FormError>Enter an amount and unit in the recipe editor to calculate nutrition.</FormError>
      ) : (
        <>
          <Text style={entryStyles.body}>
            {amount}
            {resolved ? ` = ${formatNumber(resolved.source.resolvedAmount)} ${basis.unit}` : ''}
          </Text>
          <Text style={entryStyles.muted}>
            Nutrition reference: {basis.kind === 'labelServing'
              ? `per label serving (${formatNumber(basis.amount)} ${basis.unit})`
              : `per ${formatNumber(basis.amount)} ${basis.unit}`}
          </Text>
          {!resolved && (
            <Text style={entryStyles.body}>
              {portions.length === 0
                ? `No matching portion. Enter the total ${measurementType} for ${amount}.`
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
