import { FlatList, StyleSheet, Text, View } from 'react-native';

import { AppIcon } from '../components/AppIcon';
import { Action, EntryCardLink, StorageStatus, entryStyles } from '../components/EntryUI';
import { listGroceryItems, type GroceryItem } from '../db/groceryItems';
import { listPreppedMeals, type PreppedMeal } from '../db/preppedMeals';
import { useStorageQuery } from '../db/useStorageQuery';
import { editableNumber } from '../nutrition';
import { inventorySections, type InventorySection } from './sections';

type StockEntry = GroceryItem | PreppedMeal;

export function InventoryStockList({ section }: { section: InventorySection }) {
  const category = inventorySections[section];
  const { result, retry } = useStorageQuery<StockEntry[]>(section === 'groceries' ? listGroceryItems : listPreppedMeals);

  return (
    <FlatList
      style={entryStyles.screen}
      contentContainerStyle={[entryStyles.content, styles.list]}
      data={result.status === 'ready' ? result.data : []}
      keyExtractor={item => item.id}
      ListHeaderComponent={(
        <View style={entryStyles.group}>
          <Text accessibilityRole="header" style={entryStyles.title}>{category.title}</Text>
          {result.status !== 'unavailable' && (
            <Action label={category.addLabel} href={{ pathname: '/inventory/[section]', params: { section } }} />
          )}
        </View>
      )}
      ListEmptyComponent={result.status === 'ready'
        ? <Text style={entryStyles.muted}>{category.emptyLabel}</Text>
        : <StorageStatus status={result.status} retry={retry} />}
      renderItem={({ item }) => <StockCard item={item} section={section} />}
    />
  );
}

function StockCard({ item, section }: { item: StockEntry; section: InventorySection }) {
  const quantity = 'quantity' in item ? item.quantity : item.servings_on_hand;
  const unit = 'unit' in item ? item.unit : quantity === 1 ? 'serving' : 'servings';
  const details = 'brand' in item
    ? [item.brand, item.preparation].filter(Boolean).join(' · ')
    : item.recipe_name && `Recipe ${item.recipe_name}`;

  return (
    <EntryCardLink href={{ pathname: '/inventory/[section]', params: { section, id: item.id } }} hint="Edit stock">
      <View style={styles.itemRow}>
        <View style={styles.itemIcon}>
          <AppIcon name={inventorySections[section].icon} color="#205542" size={18} />
        </View>
        <View style={styles.itemDetails}>
          <Text style={styles.itemName}>{item.name}</Text>
          <Text style={entryStyles.muted}>{editableNumber(quantity)} {unit}</Text>
          {!!details && <Text style={entryStyles.muted}>{details}</Text>}
        </View>
      </View>
    </EntryCardLink>
  );
}

const styles = StyleSheet.create({
  list: { gap: 10 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  itemIcon: { width: 34, height: 34, alignItems: 'center', justifyContent: 'center',
    borderRadius: 10, backgroundColor: '#edf3eb' },
  itemDetails: { flex: 1, gap: 3 },
  itemName: { color: '#152c25', fontSize: 17, fontWeight: '700' },
});
