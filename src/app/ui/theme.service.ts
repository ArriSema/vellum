import { Injectable, computed, effect, signal } from '@angular/core';

export type ThemeMode = 'system' | 'light' | 'dark';
export type ContrastMode = 'system' | 'standard' | 'high';

const KEY = 'vellum.theme';
const CONTRAST_KEY = 'vellum.contrast';
const THEME_COLOURS = { light: '#F4F2EE', dark: '#0E0F12' };

@Injectable({ providedIn: 'root' })
export class ThemeService {
  readonly mode = signal<ThemeMode>(readMode());
  private readonly systemDark = signal(matches('(prefers-color-scheme: dark)'));
  readonly dark = computed(() => (this.mode() === 'system' ? this.systemDark() : this.mode() === 'dark'));

  readonly contrastMode = signal<ContrastMode>(readContrast());
  private readonly systemContrast = signal(matches('(prefers-contrast: more)'));
  readonly highContrast = computed(() => (this.contrastMode() === 'system' ? this.systemContrast() : this.contrastMode() === 'high'));

  constructor() {
    try {
      window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (e) => this.systemDark.set(e.matches));
      window.matchMedia('(prefers-contrast: more)').addEventListener('change', (e) => this.systemContrast.set(e.matches));
    } catch {
      /* Default to light when matchMedia is unavailable. */
    }

    effect(() => {
      const dark = this.dark();
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name="theme-color"]')?.setAttribute('content', dark ? THEME_COLOURS.dark : THEME_COLOURS.light);
    });

    effect(() => {
      document.documentElement.classList.toggle('contrast', this.highContrast());
    });
  }

  set(mode: ThemeMode): void {
    this.mode.set(mode);
    try {
      localStorage.setItem(KEY, mode);
    } catch {
      /* Session only. */
    }
  }

  cycle(): void {
    const order: ThemeMode[] = ['light', 'dark', 'system'];
    this.set(order[(order.indexOf(this.mode()) + 1) % order.length]);
  }

  toggleContrast(): void {
    const next: ContrastMode = this.highContrast() ? 'standard' : 'high';
    this.contrastMode.set(next);
    try {
      localStorage.setItem(CONTRAST_KEY, next);
    } catch {
      /* Session only. */
    }
  }
}

function readMode(): ThemeMode {
  try {
    const saved = localStorage.getItem(KEY);
    return saved === 'light' || saved === 'dark' ? saved : 'system';
  } catch {
    return 'system';
  }
}

function readContrast(): ContrastMode {
  try {
    const saved = localStorage.getItem(CONTRAST_KEY);
    return saved === 'high' || saved === 'standard' ? saved : 'system';
  } catch {
    return 'system';
  }
}

function matches(query: string): boolean {
  try {
    return window.matchMedia(query).matches;
  } catch {
    return false;
  }
}
