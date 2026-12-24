import { useState } from 'react';
import { ExternalLink } from 'lucide-react';
import { Button } from '../../components/ui/button';
import { command } from '../../lib/desktop';

export function MarketBrowserButton({
  url,
  onError,
}: {
  url: string;
  onError: (message: string) => void;
}) {
  const [opening, setOpening] = useState(false);
  return (
    <Button
      variant="outline"
      size="sm"
      className="pc-browser"
      disabled={opening}
      onClick={async () => {
        setOpening(true);
        onError('');
        try {
          await command('price_market', { url });
        } catch (error) {
          onError(error instanceof Error ? error.message : String(error));
        } finally {
          setOpening(false);
        }
      }}
    >
      <ExternalLink size={13} />
      {opening ? '正在打开' : '浏览器打开市集'}
    </Button>
  );
}
