import { SymbolView, type SymbolViewProps } from 'expo-symbols';

const icons = {
  menu: { ios: 'line.3.horizontal', android: 'menu', web: 'menu' },
  close: { ios: 'xmark', android: 'close', web: 'close' },
  today: { ios: 'sun.max', android: 'today', web: 'today' },
  recipes: { ios: 'book.closed', android: 'menu_book', web: 'menu_book' },
  history: { ios: 'calendar', android: 'calendar_month', web: 'calendar_month' },
  inventory: { ios: 'archivebox', android: 'inventory_2', web: 'inventory_2' },
  workouts: { ios: 'figure.run', android: 'fitness_center', web: 'fitness_center' },
  groceries: { ios: 'basket', android: 'shopping_basket', web: 'shopping_basket' },
  meal: { ios: 'fork.knife', android: 'restaurant', web: 'restaurant' },
  ready: { ios: 'checkmark.circle.fill', android: 'check_circle', web: 'check_circle' },
  warning: { ios: 'exclamationmark.triangle.fill', android: 'warning', web: 'warning' },
} as const satisfies Record<string, SymbolViewProps['name']>;

export function AppIcon({ name, color, size = 22 }: {
  name: keyof typeof icons; color: SymbolViewProps['tintColor']; size?: number;
}) {
  return <SymbolView name={icons[name]} size={size} tintColor={color}
    style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no" aria-hidden />;
}
