export interface BasketItem {
  slug: string;
  variantId: number | null;
  qty: number;
  note?: string;
}
const KEY = 'qh_basket';

/** Inquiry basket, kept in this browser only; names and prices are looked up when shown. */
export function useBasket() {
  const items = useState<BasketItem[]>('basket', () => []);
  const save = () => {
    try {
      localStorage.setItem(KEY, JSON.stringify(items.value));
    } catch { /* storage blocked: the basket lasts until reload */ }
  };
  const same = (a: BasketItem, b: Pick<BasketItem, 'slug' | 'variantId'>) => a.slug === b.slug && a.variantId === b.variantId;
  return {
    items,
    restore() {
      try {
        const saved = JSON.parse(localStorage.getItem(KEY) ?? '[]') as BasketItem[];
        if (Array.isArray(saved)) items.value = saved.filter((i) => typeof i?.slug === 'string' && Number.isInteger(i.qty));
      } catch { /* unreadable: start empty */ }
    },
    add(item: BasketItem) {
      const found = items.value.find((i) => same(i, item));
      if (found) found.qty += item.qty;
      else items.value.push({ ...item });
      save();
    },
    update(item: BasketItem) {
      const found = items.value.find((i) => same(i, item));
      if (found) Object.assign(found, item);
      save();
    },
    remove(item: Pick<BasketItem, 'slug' | 'variantId'>) {
      items.value = items.value.filter((i) => !same(i, item));
      save();
    },
    clear() {
      items.value = [];
      save();
    },
  };
}
