import { Stack } from "expo-router";

import { MealTrackerDatabase } from "../db/MealTrackerDatabase";
import { MealUndoProvider } from "../meals/MealUndo";

export default function RootLayout() {
  return (
    <MealTrackerDatabase>
      <MealUndoProvider>
        <Stack screenOptions={{ headerTransparent: false }}>
          <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        </Stack>
      </MealUndoProvider>
    </MealTrackerDatabase>
  );
}
