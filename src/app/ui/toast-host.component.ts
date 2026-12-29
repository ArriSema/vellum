import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { IconComponent } from './icon/icon.component';
import { ToastService } from './toast.service';

@Component({
  selector: 'vl-toast-host',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div
      class="pointer-events-none fixed bottom-4 right-4 z-50 flex w-80 max-w-[calc(100vw-2rem)] flex-col gap-2"
      aria-live="polite"
      aria-relevant="additions"
    >
      @for (toast of toasts.items(); track toast.id) {
        <div
          class="pointer-events-auto flex items-start gap-3 rounded-lg border px-4 py-3 text-sm shadow-lg"
          [class]="toast.tone === 'danger' ? 'border-danger/30 bg-surface text-danger' : 'border-line bg-ink text-surface'"
          role="status"
        >
          <span class="min-w-0 flex-1 break-words">{{ toast.message }}</span>
          <button type="button" class="opacity-70 hover:opacity-100" (click)="toasts.dismiss(toast.id)" aria-label="Dismiss">
            <vl-icon name="close" [size]="20" />
          </button>
        </div>
      }
    </div>
  `
})
export class ToastHostComponent {
  protected readonly toasts = inject(ToastService);
}
