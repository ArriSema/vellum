import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { type IconName, SYMBOLS } from './symbols';

/**
 * One icon from the app's one set (Material Symbols, rounded), as in Lattice. Sized by the
 * text around it unless given a size; drawn in the current colour. An icon
 * is hidden from screen readers unless it has a `label` of its own, which it
 * needs only when nothing beside it says what it means.
 */
@Component({
  selector: 'vl-icon',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex flex-none items-center justify-center', '[attr.role]': 'label() ? "img" : null', '[attr.aria-label]': 'label() || null', '[attr.aria-hidden]': 'label() ? null : "true"' },
  template: `<svg viewBox="0 -960 960 960" [attr.width]="px()" [attr.height]="px()" fill="currentColor" focusable="false" aria-hidden="true"><path [attr.d]="path()" /></svg>`
})
export class IconComponent {
  readonly name = input.required<IconName>();
  /** In CSS pixels; 20 by default. */
  readonly size = input<number | string>(20);
  readonly label = input<string | null>(null);

  protected readonly path = computed(() => SYMBOLS[this.name()]);
  protected readonly px = computed(() => String(this.size()));
}

export type { IconName };
