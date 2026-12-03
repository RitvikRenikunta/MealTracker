import { Tabs } from 'expo-router';

import { AppIcon } from '../../components/AppIcon';

export default function TabLayout() {
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: '#205542',
      tabBarLabelStyle: { fontSize: 14, fontWeight: '600' },
      tabBarInactiveTintColor: '#54675d',
    }}>
      <Tabs.Screen name="index" options={{ title: 'Today', tabBarIcon: ({ color, size }) => <AppIcon name="today" color={color} size={size} /> }} />
      <Tabs.Screen name="history" options={{ title: 'History', tabBarIcon: ({ color, size }) => <AppIcon name="history" color={color} size={size} /> }} />
      <Tabs.Screen name="recipes" options={{ title: 'Recipes', tabBarIcon: ({ color, size }) => <AppIcon name="recipes" color={color} size={size} /> }} />
      <Tabs.Screen name="inventory" options={{ title: 'Inventory', tabBarIcon: ({ color, size }) => <AppIcon name="inventory" color={color} size={size} /> }} />
    </Tabs>
  );
}
