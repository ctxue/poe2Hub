import { createContext } from 'react';
import type { ShoppingOffer } from '../market/shoppingEntries';
export type TryOn = { text: string } | { offer: ShoppingOffer };
export const PricePreview = createContext<{ pending: TryOn; consume: () => void } | null>(null);
