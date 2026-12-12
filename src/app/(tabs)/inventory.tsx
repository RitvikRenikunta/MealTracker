import { StyleSheet, Text, View } from 'react-native';

import { AppIcon } from '../../components/AppIcon';
import { Action, EntryScreen, entryStyles } from '../../components/EntryUI';
import { inventorySections } from '../../inventory/sections';

export default function Inventory() {
  return (
    <EntryScreen>
      <Text accessibilityRole="header" style={entryStyles.title}>Inventory</Text>
      {Object.values(inventorySections).map(section => (
        <View key={section.href} style={[styles.card, section.icon === 'meal' && styles.preppedCard]}>
          <View style={entryStyles.row}>
            <View style={styles.icon}>
              <AppIcon name={section.icon} color="#205542" size={25} />
            </View>
            <Text accessibilityRole="header" style={[entryStyles.heading, styles.title]}>{section.title}</Text>
          </View>
          <Action label={section.viewLabel} href={section.href} />
        </View>
      ))}
    </EntryScreen>
  );
}

const styles = StyleSheet.create({
  card: { padding: 14, gap: 12, borderRadius: 18, backgroundColor: '#e6efe5' },
  preppedCard: { backgroundColor: '#f0ecdf' },
  icon: { width: 45, height: 45, alignItems: 'center', justifyContent: 'center',
    borderRadius: 14, backgroundColor: '#ffffff' },
  title: { flex: 1 },
});
