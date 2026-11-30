import { Stack } from 'expo-router';

import { RecipeEditor } from '../../recipes/RecipeEditor';

export default function NewRecipe() {
  return (
    <>
      <Stack.Screen options={{ title: 'New recipe' }} />
      <RecipeEditor />
    </>
  );
}
