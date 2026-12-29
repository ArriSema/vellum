import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService } from './toast.service';

@Component({
  selector: 'vl-toast-host',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="pointer-events-none fixed bottom-5 left-1/2 z-50 flex -translate-x-1/2 flex-col items-center gap-2"
      role="status"
      aria-live="polite"
    >
      @for (toast of toasts.items(); track toast.id) {
        <div
          class="pointer-events-auto flex items-center gap-2.5 rounded-full border px-4 py-2 text-sm font-medium shadow-lg backdrop-blur"
          [class]="
            toast.tone === 'danger'
              ? 'border-danger/30 bg-danger-soft text-danger'
              : toast.tone === 'success'
                ? 'border-ok/30 bg-ok-soft text-ok'
                : 'border-line bg-surface text-ink'
          "
        >
          <span>{{ toast.message }}</span>
          <button
            type="button"
            class="ml-1 rounded-full p-0.5 opacity-60 transition-opacity hover:opacity-100"
            (click)="toasts.dismiss(toast.id)"
            aria-label="Dismiss notification"
          >
            ✕
          </button>
        </div>
      }
    </div>
  `
})
export class ToastHostComponent {
  protected readonly toasts = inject(ToastService);
}
