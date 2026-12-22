import { ref } from 'vue';
import { defineStore } from 'pinia';

export const useUiStore = defineStore('ui', () => {
  const captureOpen = ref(false);
  const dataVersion = ref(0);
  const toast = ref('');
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  function openCapture(): void {
    captureOpen.value = true;
  }

  function closeCapture(): void {
    captureOpen.value = false;
  }

  function notify(message: string): void {
    toast.value = message;
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
    }
    toastTimer = setTimeout(() => {
      toast.value = '';
      toastTimer = null;
    }, 3200);
  }

  function bumpData(): void {
    dataVersion.value += 1;
  }

  return { captureOpen, dataVersion, toast, openCapture, closeCapture, notify, bumpData };
});
