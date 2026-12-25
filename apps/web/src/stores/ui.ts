import { ref } from 'vue';
import { defineStore } from 'pinia';

export type ThemeMode = 'light' | 'dark' | 'system';

const THEME_KEY = 'lifeos.theme';
const MENU_KEY = 'lifeos.showPlanned';
const ASSISTANT_KEY = 'lifeos.assistantOpen';

function readTheme(): ThemeMode {
  try {
    const value = localStorage.getItem(THEME_KEY);
    if (value === 'light' || value === 'dark' || value === 'system') {
      return value;
    }
  } catch {
    // Ignore storage access errors.
  }
  return 'light';
}

function readBool(key: string, fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(key);
    if (value === 'true' || value === 'false') {
      return value === 'true';
    }
  } catch {
    // Ignore storage access errors.
  }
  return fallback;
}

function applyTheme(mode: ThemeMode): void {
  if (typeof document === 'undefined') {
    return;
  }
  const prefersDark =
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-color-scheme: dark)').matches;
  const resolved = mode === 'system' ? (prefersDark ? 'dark' : 'light') : mode;
  if (resolved === 'dark') {
    document.documentElement.dataset['theme'] = 'dark';
  } else {
    delete document.documentElement.dataset['theme'];
  }
}

export const useUiStore = defineStore('ui', () => {
  const captureOpen = ref(false);
  const dataVersion = ref(0);
  const toast = ref('');
  const theme = ref<ThemeMode>(readTheme());
  const showPlanned = ref(readBool(MENU_KEY, true));
  const assistantOpen = ref(readBool(ASSISTANT_KEY, true));
  let toastTimer: ReturnType<typeof setTimeout> | null = null;

  applyTheme(theme.value);

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
      if (theme.value === 'system') {
        applyTheme('system');
      }
    });
  }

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

  function setTheme(mode: ThemeMode): void {
    theme.value = mode;
    applyTheme(mode);
    try {
      localStorage.setItem(THEME_KEY, mode);
    } catch {
      // Ignore storage access errors.
    }
  }

  function setShowPlanned(value: boolean): void {
    showPlanned.value = value;
    try {
      localStorage.setItem(MENU_KEY, String(value));
    } catch {
      // Ignore storage access errors.
    }
  }

  function setAssistantOpen(value: boolean): void {
    assistantOpen.value = value;
    try {
      localStorage.setItem(ASSISTANT_KEY, String(value));
    } catch {
      // Ignore storage access errors.
    }
  }

  return {
    captureOpen,
    dataVersion,
    toast,
    theme,
    showPlanned,
    assistantOpen,
    openCapture,
    closeCapture,
    notify,
    bumpData,
    setTheme,
    setShowPlanned,
    setAssistantOpen,
  };
});
