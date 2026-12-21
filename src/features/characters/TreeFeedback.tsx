import { useEffect, useMemo, useState } from 'react';
import { createFeedbackDisplay } from '../../lib/feedbackDisplay';

export function TreeFeedback({ text }: { text: string }) {
  const [display, setDisplay] = useState({ text: '', visible: false });
  const feedback = useMemo(() => createFeedbackDisplay(setDisplay), []);
  useEffect(() => {
    feedback.update(text);
  }, [feedback, text]);
  useEffect(() => () => feedback.dispose(), [feedback]);
  return (
    <div
      className="tree-node-feedback"
      data-visible={display.visible}
      aria-hidden={!display.visible}
      role="status"
      aria-live="polite"
    >
      {display.text}
    </div>
  );
}
