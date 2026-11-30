import { SQLiteProvider, useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { Component, type PropsWithChildren } from 'react';
import { Button, StyleSheet, Text, View } from 'react-native';

import { DatabaseContext } from './databaseContext';
import { migrateDatabase } from './migrations';

async function initializeDatabase(database: SQLiteDatabase) {
  try {
    await migrateDatabase(database);
  } catch (error) {
    // The provider has not taken ownership of the connection if initialization fails.
    await database.closeAsync().catch(() => undefined);
    throw error;
  }
}

export function MealTrackerDatabase({ children }: PropsWithChildren) {
  return (
    <DatabaseErrorBoundary>
      <SQLiteProvider databaseName="mealtracker.db" onInit={initializeDatabase}>
        <DatabaseConnection>{children}</DatabaseConnection>
      </SQLiteProvider>
    </DatabaseErrorBoundary>
  );
}

function DatabaseConnection({ children }: PropsWithChildren) {
  const database = useSQLiteContext();
  return <DatabaseContext.Provider value={database}>{children}</DatabaseContext.Provider>;
}

class DatabaseErrorBoundary extends Component<PropsWithChildren, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  render() {
    if (this.state.failed) {
      return (
        <View style={styles.error}>
          <Text accessibilityRole="header">Couldn’t open MealTracker storage.</Text>
          <Button title="Try again" onPress={() => this.setState({ failed: false })} />
        </View>
      );
    }

    return this.props.children;
  }
}

const styles = StyleSheet.create({
  error: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    padding: 24,
  },
});
