import { Text, View } from 'react-native';

import { EntryScreen, entryStyles } from '../../components/EntryUI';
import { useLocalDay } from '../../hooks/useLocalDay';
import { MealDay } from '../../meals/MealDay';
import { formatDay } from '../../meals/calendar';
import { WorkoutsForDay } from '../../workouts/WorkoutList';

export default function Today() {
  const day = useLocalDay();

  return (
    <EntryScreen>
      <View style={entryStyles.group}>
        <Text accessibilityRole="header" style={entryStyles.title}>Today</Text>
        <Text style={entryStyles.muted}>{formatDay(day)}</Text>
      </View>
      <MealDay day={day} showSettings showSuggestions />
      <WorkoutsForDay day={day} />
    </EntryScreen>
  );
}
