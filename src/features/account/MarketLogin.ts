import { createContext } from 'react';

// The market and login screen share the same official window and login poll.
export const MarketLogin = createContext<{
  open: () => void;
  pending: boolean;
  completed: number;
} | null>(null);
