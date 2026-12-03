import { FlatList, Text, View } from 'react-native';

import { Action, StorageStatus, entryStyles } from '../../components/EntryUI';
import { useStorageQuery } from '../../db/useStorageQuery';
import { listWorkouts } from '../../db/workouts';
import { WorkoutCard } from '../../workouts/WorkoutList';

export default function Workouts() {
  const { result, retry } = useStorageQuery(listWorkouts);

  return (
    <FlatList
      style={entryStyles.screen}
      contentContainerStyle={entryStyles.content}
      data={result.status === 'ready' ? result.data : []}
      keyExtractor={workout => workout.id}
      ListHeaderComponent={(
        <View style={entryStyles.group}>
          <Text accessibilityRole="header" style={entryStyles.title}>Workouts</Text>
          {result.status !== 'unavailable' && <Action label="Log workout" href="/workouts/new" />}
        </View>
      )}
      ListEmptyComponent={result.status === 'ready'
        ? <Text style={entryStyles.muted}>No workouts logged yet.</Text>
        : <StorageStatus status={result.status} retry={retry} />}
      renderItem={({ item }) => <WorkoutCard workout={item} showDate />}
    />
  );
}
