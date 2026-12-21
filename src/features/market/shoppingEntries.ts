import type { ItemPreview } from '../characters/pobEngine';

export type ShoppingOffer = {
  id: string;
  league: string;
  price?: { amount: number; currency: string; label: string };
  recordedAt: number;
  marketUrl: string;
  repeatUrl?: string;
};

export type ShoppingEntry = ShoppingOffer & {
  slot: string;
  name: string;
  replaced: string | null;
  skill: string;
  planned: boolean;
  bought: boolean;
  stats: ItemPreview['delta'];
  requirements: string[];
  partial: boolean;
};

function sameSlot(a: ShoppingEntry, b: ShoppingEntry) {
  return a.slot === b.slot && a.league === b.league;
}

export function addShoppingEntry(
  entries: ShoppingEntry[],
  offer: ShoppingOffer,
  preview: ItemPreview,
  skill: string,
): ShoppingEntry[] {
  const previous = entries.find((entry) => entry.id === offer.id && entry.league === offer.league);
  const entry: ShoppingEntry = {
    ...offer,
    slot: preview.slot,
    name: preview.item,
    replaced: preview.replaces,
    skill,
    planned: false,
    bought: previous?.bought ?? false,
    stats: preview.delta,
    requirements: preview.requirementsShort,
    partial: Boolean(preview.notCounted.length || preview.warnings?.length),
  };
  const remaining = entries.filter((item) => item !== previous);
  entry.planned =
    !entry.bought &&
    !remaining.some((item) => sameSlot(item, entry) && (item.planned || item.bought));
  if (previous && sameSlot(previous, entry)) entry.planned = previous.planned && !entry.bought;
  return [entry, ...remaining];
}

export function planShoppingEntry(entries: ShoppingEntry[], chosen: ShoppingEntry) {
  if (chosen.bought) return entries;
  return entries.map((entry) => {
    if (!sameSlot(entry, chosen) || entry.bought) return entry;
    return { ...entry, planned: entry.id === chosen.id && !chosen.planned };
  });
}

export function toggleShoppingPurchase(entries: ShoppingEntry[], chosen: ShoppingEntry) {
  return entries.map((entry) => {
    if (!sameSlot(entry, chosen)) return entry;
    if (entry.id === chosen.id) return { ...entry, bought: !entry.bought, planned: false };
    return !chosen.bought && entry.planned ? { ...entry, planned: false } : entry;
  });
}

export function shoppingTotals(entries: ShoppingEntry[]) {
  const totals = new Map<string, { label: string; amount: number }>();
  let unpriced = 0;
  for (const { planned, bought, price } of entries) {
    if (!planned || bought) continue;
    if (!price) {
      unpriced++;
      continue;
    }
    totals.set(price.currency, {
      label: price.label,
      amount: (totals.get(price.currency)?.amount ?? 0) + price.amount,
    });
  }
  return { totals: [...totals.values()], unpriced };
}
