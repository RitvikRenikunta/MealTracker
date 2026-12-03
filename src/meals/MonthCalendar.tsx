import { Pressable, StyleSheet, Text, View } from 'react-native';

import { entryStyles } from '../components/EntryUI';
import { calendarWeeks, formatDay, formatMonth, shiftMonth } from './calendar';

const weekdayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'short', timeZone: 'UTC' });
const weekdays = Array.from({ length: 7 }, (_, index) => weekdayFormat.format(new Date(Date.UTC(2026, 0, 4 + index))));

type Props = {
  month: string;
  selectedDay: string;
  today: string;
  markedDays?: readonly string[];
  workoutDays?: readonly string[];
  onMonthChange: (month: string) => void;
  onDaySelect: (day: string) => void;
};

export function MonthCalendar({ month, selectedDay, today, markedDays, workoutDays, onMonthChange, onDaySelect }: Props) {
  const marked = new Set(markedDays);
  const workedOut = new Set(workoutDays);
  const previous = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);

  return (
    <View style={styles.calendar}>
      <View style={styles.monthRow}>
        <MonthButton label="Previous month" symbol="‹" disabled={previous === month} onPress={() => onMonthChange(previous)} />
        <Text accessibilityRole="header" style={[entryStyles.heading, styles.monthName]}>{formatMonth(month)}</Text>
        <MonthButton label="Next month" symbol="›" disabled={next === month} onPress={() => onMonthChange(next)} />
      </View>
      <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {weekdays.map((weekday, index) => (
          <Text key={index} style={styles.weekday} maxFontSizeMultiplier={1.25}>{weekday}</Text>
        ))}
      </View>
      {calendarWeeks(month).map((week, index) => (
        <View style={styles.week} key={index}>
          {week.map((day, column) => {
            if (!day) return <View key={column} style={styles.cell} />;
            const selected = day === selectedDay;
            const hasMeals = marked.has(day);
            const hasWorkouts = workedOut.has(day);
            const dayLabel = [
              formatDay(day), day === today && 'today', hasMeals && 'meals logged', hasWorkouts && 'workouts logged',
            ].filter(Boolean).join(', ');
            return (
              <Pressable
                key={column}
                accessibilityRole="button"
                accessibilityLabel={dayLabel}
                accessibilityState={{ selected }}
                style={({ pressed }) => [styles.cell, selected && styles.selected, pressed && entryStyles.disabled]}
                onPress={() => onDaySelect(day)}
              >
                <Text style={[styles.day, day === today && styles.today, selected && styles.selectedText]}
                  maxFontSizeMultiplier={1.65}>{Number(day.slice(-2))}</Text>
                {(hasMeals || hasWorkouts) && <View style={[styles.marker, selected && styles.selectedMarker]} />}
              </Pressable>
            );
          })}
        </View>
      ))}
    </View>
  );
}

function MonthButton({ label, symbol, disabled, onPress }: {
  label: string; symbol: string; disabled: boolean; onPress: () => void;
}) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }}
      disabled={disabled} onPress={onPress}
      style={({ pressed }) => [styles.monthButton, (pressed || disabled) && entryStyles.disabled]}>
      <Text style={styles.arrow} maxFontSizeMultiplier={1.5}>{symbol}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  calendar: { ...entryStyles.card, paddingHorizontal: 6, paddingVertical: 12, gap: 4 },
  monthRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 6 },
  monthName: { flex: 1, textAlign: 'center' },
  monthButton: { minWidth: 44, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#e2ece3' },
  arrow: { fontSize: 26, color: '#205542', fontWeight: '700' },
  week: { flexDirection: 'row' },
  weekday: { flex: 1, textAlign: 'center', paddingTop: 8, paddingBottom: 4, color: '#4e6259', fontWeight: '600', fontSize: 12 },
  cell: { flex: 1, minHeight: 46, alignItems: 'center', justifyContent: 'center', borderRadius: 12 },
  day: { color: '#243c34', fontSize: 15 },
  today: { fontWeight: '800', color: '#205542' },
  selected: { backgroundColor: '#205542' },
  selectedText: { color: '#fff', fontWeight: '700' },
  marker: { position: 'absolute', bottom: 4, width: 5, height: 5, borderRadius: 3, backgroundColor: '#205542' },
  selectedMarker: { backgroundColor: '#fff' },
});
