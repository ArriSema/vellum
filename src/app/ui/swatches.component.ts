import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

/** A few colours to choose from, and a last one for any other. */
@Component({
  selector: 'vl-swatches',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'flex items-center gap-1.5', role: 'group', 'aria-label': 'Colour' },
  template: `
    @for (swatch of colors(); track swatch.hex) {
      <button
        type="button"
        class="h-4 w-4 rounded-full border border-line"
        [style.background]="swatch.hex"
        [class.ring-2]="value() === swatch.hex"
        [class.ring-accent]="value() === swatch.hex"
        [class.ring-offset-1]="value() === swatch.hex"
        (click)="picked.emit(swatch.hex)"
        [title]="swatch.name"
        [attr.aria-label]="swatch.name"
        [attr.aria-pressed]="value() === swatch.hex"
      ></button>
    }
    <label
      class="vl-any-colour relative block h-4 w-4 cursor-pointer overflow-hidden rounded-full border border-line focus-within:ring-2 focus-within:ring-accent"
      [class.ring-2]="other()"
      [class.ring-accent]="other()"
      [class.ring-offset-1]="other()"
      [style.background]="other() ? value() : null"
      title="Another colour"
    >
      <input
        #any
        type="color"
        class="absolute inset-0 h-full w-full cursor-pointer opacity-0"
        aria-label="Another colour"
        [value]="value().toLowerCase()"
        (change)="picked.emit(any.value.toUpperCase())"
      />
    </label>
  `
})
export class SwatchesComponent {
  readonly colors = input.required<readonly { name: string; hex: string }[]>();
  readonly value = input.required<string>();
  readonly picked = output<string>();
  protected readonly other = computed(() => !this.colors().some((c) => c.hex === this.value()));
}
