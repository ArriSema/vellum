import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Vellum's logo in Lattice's exact visual family: the #2B5FA8 rounded brand tile
 * with a clean monoline V + redaction bar mark, paired with geometric monoline
 * lettering that inherits the active theme's text colour.
 */
@Component({
  selector: 'vl-logo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex items-center align-middle select-none', role: 'img', 'aria-label': 'Vellum' },
  template: `
    @if (variant() !== 'wordmark') {
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="0 0 120 120"
        [attr.width]="size()"
        [attr.height]="size()"
        aria-hidden="true"
        focusable="false"
      >
        <rect width="120" height="120" rx="28" fill="#2B5FA8" />
        <path
          d="M32 34 L60 88 L88 34"
          fill="none"
          stroke="#ffffff"
          stroke-width="11"
          stroke-linecap="round"
          stroke-linejoin="round"
        />
        <path d="M44 58 H76" fill="none" stroke="#ffffff" stroke-width="11" stroke-linecap="round" />
      </svg>
    }
    @if (variant() !== 'mark') {
      <span
        class="font-display font-bold tracking-tight text-ink"
        [style.margin-left.px]="variant() === 'lockup' ? size() * 0.28 : 0"
        [style.font-size.px]="size() * 0.62"
        [style.line-height]="1"
      >
        Vellum
      </span>
    }
  `
})
export class LogoComponent {
  readonly variant = input<'lockup' | 'mark' | 'wordmark'>('lockup');
  readonly size = input(28);
}
