import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

import { localDateKey } from '../db/goals';

export function useLocalDay() {
  const [day, setDay] = useState(localDateKey);

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function refresh() {
      clearTimeout(timer);
      const now = new Date();
      setDay(localDateKey(now));
      const nextDay = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = setTimeout(refresh, nextDay.getTime() - now.getTime());
    }

    refresh();
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') refresh();
      else clearTimeout(timer);
    });
    return () => {
      clearTimeout(timer);
      subscription.remove();
    };
  }, []);

  return day;
}
