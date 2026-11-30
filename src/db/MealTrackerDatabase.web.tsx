import type { PropsWithChildren } from 'react';

// Browser routes render their storage-unavailable state without opening the native database.
export function MealTrackerDatabase({ children }: PropsWithChildren) {
  return <>{children}</>;
}
