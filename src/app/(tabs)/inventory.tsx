import { SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppIcon } from '../../components/AppIcon';
import { Action, EntryCardLink, StorageStatus, entryStyles } from '../../components/EntryUI';
import { listGroceryItems, type GroceryItem } from '../../db/groceryItems';
import { listPreppedMeals, type PreppedMeal } from '../../db/preppedMeals';
import { useStorageQuery } from '../../db/useStorageQuery';
import { editableNumber } from '../../nutrition';

type StockEntry = GroceryItem | PreppedMeal;

function onHand(item: StockEntry) {
  return 'quantity' in item ? item.quantity : item.servings_on_hand;
}

export default function Inventory() {
  const groceries = useStorageQuery(listGroceryItems);
  const preppedMeals = useStorageQuery(listPreppedMeals);
  const sections = [
    {
      key: 'groceries',
      title: 'Groceries / Items',
      addLabel: 'Add grocery item',
      emptyLabel: 'No grocery items yet.',
      ...groceries,
      data: groceries.result.status === 'ready' ? groceries.result.data : [],
    },
    {
      key: 'prepped',
      title: 'Prepped Meals',
      addLabel: 'Add prepped meal',
      emptyLabel: 'No prepped meals yet.',
      ...preppedMeals,
      data: preppedMeals.result.status === 'ready' ? preppedMeals.result.data : [],
    },
  ];

  return (
    <SafeAreaView style={entryStyles.screen} edges={['top']}>
      <SectionList<StockEntry, (typeof sections)[number]>
        style={entryStyles.screen}
        contentContainerStyle={[entryStyles.content, styles.content]}
        sections={sections}
        keyExtractor={item => item.id}
        stickySectionHeadersEnabled={false}
        ListHeaderComponent={<Text accessibilityRole="header" style={[entryStyles.title, styles.title]}>Inventory</Text>}
        ItemSeparatorComponent={() => <View style={styles.separator} />}
        renderSectionHeader={({ section }) => (
          <View style={[styles.sectionHeader, section.key === 'prepped' && styles.preppedHeader]}>
            <View style={styles.headerRow}>
              <View style={styles.sectionIcon}>
                <AppIcon name={section.key === 'groceries' ? 'groceries' : 'meal'} color="#205542" size={25} />
              </View>
              <View style={styles.sectionLabels}>
                <Text accessibilityRole="header" style={entryStyles.heading}>{section.title}</Text>
                {section.result.status === 'ready' && (
                  <Text style={entryStyles.muted}>{section.data.filter(item => onHand(item) > 0).length} in stock</Text>
                )}
              </View>
            </View>
            {section.result.status !== 'unavailable' && (
              <Action label={section.addLabel} href={{ pathname: '/inventory/[section]', params: { section: section.key } }} />
            )}
          </View>
        )}
        renderSectionFooter={({ section }) => (
          <View style={styles.sectionFooter}>
            {section.result.status !== 'ready'
              ? <StorageStatus status={section.result.status} retry={section.retry} />
              : section.data.length === 0 && <Text style={entryStyles.muted}>{section.emptyLabel}</Text>}
          </View>
        )}
        renderItem={({ item, section }) => (
          <StockCard item={item} section={section.key} />
        )}
      />
    </SafeAreaView>
  );
}

function StockCard({ item, section }: { item: StockEntry; section: string }) {
  const quantity = onHand(item);
  const unit = 'unit' in item ? item.unit : quantity === 1 ? 'serving' : 'servings';
  const details = 'brand' in item
    ? [item.brand, item.preparation].filter(Boolean).join(' · ')
    : item.recipe_name && `Recipe ${item.recipe_name}`;

  return (
    <EntryCardLink href={{ pathname: '/inventory/[section]', params: { section, id: item.id } }} hint="Edit stock">
      <View style={styles.itemRow}>
        <View style={[styles.itemIcon, quantity === 0 && styles.emptyIcon]}>
          <AppIcon name={section === 'groceries' ? 'groceries' : 'meal'}
            color={quantity === 0 ? '#8d2722' : '#205542'} size={18} />
        </View>
        <View style={styles.sectionLabels}>
          <Text style={styles.itemName}>{item.name}</Text>
          <Text style={quantity === 0 ? entryStyles.error : entryStyles.muted}>
            {quantity === 0 ? 'Out of stock · ' : ''}{editableNumber(quantity)} {unit}
          </Text>
          {!!details && <Text style={entryStyles.muted}>{details}</Text>}
        </View>
      </View>
    </EntryCardLink>
  );
}

const styles = StyleSheet.create({
  content: { gap: 0 },
  title: { marginBottom: 20 },
  sectionHeader: { marginBottom: 12, padding: 14, gap: 12, borderRadius: 18, backgroundColor: '#e6efe5' },
  preppedHeader: { backgroundColor: '#f0ecdf' },
  headerRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  sectionIcon: { width: 45, height: 45, alignItems: 'center', justifyContent: 'center',
    borderRadius: 14, backgroundColor: '#ffffff' },
  sectionLabels: { flex: 1, gap: 3 },
  itemRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  itemIcon: { width: 34, height: 34, borderRadius: 10, alignItems: 'center', justifyContent: 'center', backgroundColor: '#edf3eb' },
  emptyIcon: { backgroundColor: '#fae8e4' },
  itemName: { color: '#152c25', fontSize: 17, fontWeight: '700' },
  sectionFooter: { marginBottom: 24 },
  separator: { height: 10 },
});
