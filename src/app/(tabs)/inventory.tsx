import { SectionList, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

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
          <View style={[entryStyles.group, styles.sectionHeader]}>
            <Text accessibilityRole="header" style={entryStyles.heading}>{section.title}</Text>
            {section.result.status === 'ready' && (
              <Text style={entryStyles.muted}>{section.data.filter(item => onHand(item) > 0).length} in stock</Text>
            )}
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
      <Text style={entryStyles.heading}>{item.name}</Text>
      <Text style={entryStyles.body}>{editableNumber(quantity)} {unit}</Text>
      {quantity === 0 && <Text style={entryStyles.error}>Out of stock</Text>}
      {!!details && <Text style={entryStyles.muted}>{details}</Text>}
    </EntryCardLink>
  );
}

const styles = StyleSheet.create({
  content: { gap: 0 },
  title: { marginBottom: 20 },
  sectionHeader: { marginBottom: 12 },
  sectionFooter: { marginBottom: 24 },
  separator: { height: 10 },
});
