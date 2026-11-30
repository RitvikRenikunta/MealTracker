import { Stack } from "expo-router";

import { MealTrackerDatabase } from "../db/MealTrackerDatabase";

export default function RootLayout() {
  return (
    <MealTrackerDatabase>
      <Stack>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      </Stack>
    </MealTrackerDatabase>
  );
}
