export const inventorySections = {
  groceries: {
    href: '/inventory/grocery-items',
    title: 'Groceries / Items',
    menuLabel: 'Groceries',
    viewLabel: 'View groceries',
    addLabel: 'Add grocery item',
    emptyLabel: 'No grocery items yet.',
    icon: 'groceries',
  },
  prepped: {
    href: '/inventory/prepped-meals',
    title: 'Prepped Meals',
    menuLabel: 'Prepped Meals',
    viewLabel: 'View prepped meals',
    addLabel: 'Add prepped meal',
    emptyLabel: 'No prepped meals yet.',
    icon: 'meal',
  },
} as const;

export type InventorySection = keyof typeof inventorySections;
