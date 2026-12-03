import NativeTimePicker from '@expo/ui/community/datetime-picker';
import { useState } from 'react';
import { Platform, Text, View } from 'react-native';

import { formatTime, localTimeKey } from '../meals/calendar';
import { Action, entryStyles } from './EntryUI';

export type TimeFieldProps = {
  label: string;
  value: string;
  onChange: (time: string) => void;
  disabled: boolean;
};

const isIOS = Platform.OS === 'ios';
const is24Hour = !new Intl.DateTimeFormat(undefined, { hour: 'numeric' }).resolvedOptions().hour12;

export function TimeField({ label, value, onChange, disabled }: TimeFieldProps) {
  const [open, setOpen] = useState(false);
  const [hour, minute] = value.split(':').map(Number);
  // Keep the time-only picker independent of the entry date and its DST transitions.
  const selection = new Date(2000, 0, 15, hour, minute);

  return (
    <View style={entryStyles.field}>
      <Text style={entryStyles.label}>{label}</Text>
      <Action label={open && isIOS ? 'Done' : `Change time · ${formatTime(value)}`} tone="secondary"
        disabled={disabled} onPress={() => setOpen(!open)} />
      {open && (isIOS || !disabled) && (
        <NativeTimePicker value={selection} mode="time" display={isIOS ? 'spinner' : 'default'}
          presentation="dialog" themeVariant="light" is24Hour={is24Hour} disabled={disabled}
          onValueChange={(_, date) => {
            onChange(localTimeKey(date));
            if (!isIOS) setOpen(false);
          }}
          onDismiss={() => setOpen(false)} />
      )}
    </View>
  );
}
