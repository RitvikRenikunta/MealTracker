import { selectionAsync } from 'expo-haptics';
import { Drawer, DrawerContentScrollView, DrawerItemList, useDrawerStatus, type DrawerContentComponentProps } from 'expo-router/drawer';
import { useEffect } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { AppIcon } from '../../components/AppIcon';
import { entryStyles } from '../../components/EntryUI';
import { inventorySections } from '../../inventory/sections';

const sections = [
  { screen: 'index', label: 'Today', icon: 'today' },
  { screen: 'history', label: 'History', icon: 'history' },
  { screen: 'recipes', label: 'Recipes', icon: 'recipes' },
  { screen: 'inventory', label: 'Inventory', icon: 'inventory' },
  ...Object.values(inventorySections).map(({ href, menuLabel, icon }) => ({
    screen: href.slice(1), label: menuLabel, icon,
  })),
  { screen: 'workouts', label: 'Workouts', icon: 'workouts' },
] as const;

export default function NavigationLayout() {
  return (
    <Drawer
      drawerContent={props => <Sidebar {...props} />}
      screenOptions={{
        header: ({ navigation }) => <MenuHeader onOpen={navigation.openDrawer} />,
        drawerPosition: 'left',
        drawerType: 'front',
        swipeEnabled: true,
        swipeEdgeWidth: 28,
        drawerStyle: styles.sidebar,
        drawerActiveBackgroundColor: '#e0efe4',
        drawerActiveTintColor: '#205542',
        drawerInactiveTintColor: '#334d41',
        drawerLabelStyle: styles.destinationLabel,
        overlayColor: 'rgba(17, 43, 33, 0.35)',
        overlayAccessibilityLabel: 'Close navigation menu',
        sceneStyle: entryStyles.screen,
      }}>
      {sections.map(({ screen, label, icon }) => (
        <Drawer.Screen key={screen} name={screen} options={{
          title: label,
          drawerIcon: ({ color, size }) => <AppIcon name={icon} color={color} size={size} />,
          drawerItemStyle: screen.startsWith('inventory/') ? styles.inventorySubItem : undefined,
        }} />
      ))}
    </Drawer>
  );
}

function MenuHeader({ onOpen }: { onOpen: () => void }) {
  const open = useDrawerStatus() === 'open';
  return (
    <SafeAreaView edges={['top', 'left', 'right']} style={styles.headerBackground}>
      <View style={styles.header}>
        <Pressable accessibilityRole="button" accessibilityLabel="Open navigation menu"
          accessibilityState={{ expanded: open }} onPress={onOpen}
          style={({ pressed }) => [styles.menuButton, pressed && styles.pressed]}>
          <AppIcon name="menu" color="#205542" />
          <Text style={styles.menuLabel}>Menu</Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

function Sidebar(props: DrawerContentComponentProps) {
  const status = useDrawerStatus();
  const closeMenu = props.navigation.closeDrawer;
  useEffect(() => {
    if (status === 'open') void selectionAsync().catch(() => {});
  }, [status]);

  return (
    <DrawerContentScrollView {...props} onAccessibilityEscape={closeMenu}>
      <View style={styles.panelHeader}>
        <Text accessibilityRole="header" style={entryStyles.heading}>Menu</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Close navigation menu" onPress={closeMenu}
          style={({ pressed }) => [styles.closeButton, pressed && styles.pressed]}>
          <AppIcon name="close" color="#205542" size={20} />
        </Pressable>
      </View>
      <DrawerItemList {...props} />
    </DrawerContentScrollView>
  );
}

const styles = StyleSheet.create({
  headerBackground: { backgroundColor: '#eef3ed' },
  header: { minHeight: 60, paddingHorizontal: 16, paddingVertical: 6, justifyContent: 'center',
    borderBottomWidth: 1, borderBottomColor: '#d9e4d8' },
  menuButton: { alignSelf: 'flex-start', minHeight: 46, paddingHorizontal: 12, paddingVertical: 7,
    flexDirection: 'row', alignItems: 'center', gap: 8, borderRadius: 12, backgroundColor: '#dfece1' },
  menuLabel: { color: '#205542', fontSize: 16, fontWeight: '700' },
  sidebar: { backgroundColor: '#fff' },
  panelHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    paddingLeft: 12, marginBottom: 8, gap: 8 },
  closeButton: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10 },
  destinationLabel: { fontSize: 16, fontWeight: '600' },
  inventorySubItem: { marginStart: 36 },
  pressed: { opacity: 0.65 },
});
