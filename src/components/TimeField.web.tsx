import { Text } from 'react-native';

import { isTimeKey } from '../meals/calendar';
import { entryStyles } from './EntryUI';
import type { TimeFieldProps } from './TimeField';

export function TimeField({ label, value, onChange, disabled }: TimeFieldProps) {
  return (
    <label style={{ display: 'grid', gap: 5 }}>
      <Text style={entryStyles.label}>{label}</Text>
      <input type="time" value={value} disabled={disabled} required
        style={{ ...entryStyles.input, boxSizing: 'border-box' }}
        onChange={event => {
          const time = event.currentTarget.value;
          if (isTimeKey(time)) onChange(time);
        }} />
    </label>
  );
}
