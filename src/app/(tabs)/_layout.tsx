import { Tabs } from 'expo-router';

export default function TabLayout() {
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: '#205542',
      tabBarLabelStyle: { fontSize: 14, fontWeight: '600' },
      tabBarIcon: () => null,
      tabBarIconStyle: { display: 'none' },
      tabBarItemStyle: { justifyContent: 'center' },
    }}>
      <Tabs.Screen name="index" options={{ title: 'Today' }} />
      <Tabs.Screen name="recipes" options={{ title: 'Recipes' }} />
      <Tabs.Screen name="history" options={{ title: 'History' }} />
      <Tabs.Screen name="inventory" options={{ title: 'Inventory' }} />
    </Tabs>
  );
}
