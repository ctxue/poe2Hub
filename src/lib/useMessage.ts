import { useEffect } from 'react';
import { toast } from './message';
/** Feedback lives outside document flow; a stable id replaces repeated messages. */
export function useMessage(message: string, id: string, enabled = true) {
  useEffect(() => {
    if (message && enabled) toast.error(message, { id, duration: 6500 });
    return () => {
      toast.dismiss(id);
    };
  }, [message, id, enabled]);
}
