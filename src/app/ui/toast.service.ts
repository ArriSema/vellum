import { Injectable, signal } from '@angular/core';

export type ToastTone = 'info' | 'success' | 'danger';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
}

@Injectable({ providedIn: 'root' })
export class ToastService {
  private nextId = 1;
  readonly items = signal<ToastItem[]>([]);

  show(message: string, tone: ToastTone = 'info', durationMs = 3600): void {
    const id = this.nextId++;
    this.items.update((list) => [...list.slice(-3), { id, message, tone }]);
    window.setTimeout(() => this.dismiss(id), durationMs);
  }

  dismiss(id: number): void {
    this.items.update((list) => list.filter((item) => item.id !== id));
  }
}
