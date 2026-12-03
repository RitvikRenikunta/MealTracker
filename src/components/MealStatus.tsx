import { StyleSheet, Text, View } from 'react-native';

import { AppIcon } from './AppIcon';

export function MealStatus({ label, tone }: { label: string; tone: 'prepped' | 'ready' | 'warning' }) {
  const color = tone === 'prepped' ? '#ffffff' : tone === 'ready' ? '#195239' : '#8d2722';
  return (
    <View style={[styles.badge, styles[tone]]}>
      <AppIcon name={tone === 'prepped' ? 'meal' : tone} color={color} size={17} />
      <Text style={[styles.label, { color }]}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', maxWidth: '100%', gap: 7,
    paddingVertical: 7, paddingHorizontal: 10, borderRadius: 10 },
  label: { flexShrink: 1, fontSize: 14, fontWeight: '700' },
  prepped: { backgroundColor: '#205542' },
  ready: { backgroundColor: '#e0efe4' },
  warning: { backgroundColor: '#fae8e4' },
});
