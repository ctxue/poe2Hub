export function createFeedbackDisplay(show: (state: { text: string; visible: boolean }) => void) {
  let text = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    update(next: string) {
      clearTimeout(timer);
      if (next) {
        text = next;
        show({ text, visible: true });
      } else {
        timer = setTimeout(() => show({ text, visible: false }), 200);
      }
    },
    dispose() {
      clearTimeout(timer);
    },
  };
}
