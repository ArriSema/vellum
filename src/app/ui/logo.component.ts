import { ChangeDetectionStrategy, Component, input } from '@angular/core';

/**
 * Vellum's logo, in the family of Lattice's and Infer's and drawn inline so the
 * wordmark follows the text colour. The lettering is theirs: one line weight,
 * square corners, letters 100 units high on a 16 unit stroke. The V keeps the U's
 * upright stems and folds to a point, the one place a line leaves the square, so
 * that the two are told apart. The mark is that V on Lattice's brand tile
 * (#2B5FA8 in both themes), as Infer's mark is its own N.
 * The same drawings live as files in public/brand/.
 *
 * `variant`: 'lockup' (tile and wordmark), 'mark' (the tile alone) or
 * 'wordmark'. `size` is the height in pixels.
 */
@Component({
  selector: 'vl-logo',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex items-center align-middle', role: 'img', 'aria-label': 'Vellum' },
  template: `
    @if (variant() !== 'wordmark') {
      <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" [attr.width]="size()" [attr.height]="size()" aria-hidden="true" focusable="false">
        <rect width="120" height="120" rx="28" fill="#2B5FA8" />
        <path d="M34 34 V62 L60 88 L86 62 V34" fill="none" stroke="#ffffff" stroke-width="13" stroke-linecap="round" stroke-linejoin="round" />
      </svg>
    }
    @if (variant() !== 'mark') {
      <svg
        xmlns="http://www.w3.org/2000/svg"
        viewBox="-14 -14 630 128"
        [attr.height]="wordHeight()"
        [attr.width]="wordHeight() * 630 / 128"
        [style.margin-left.px]="variant() === 'lockup' ? size() * 0.26 : 0"
        fill="none"
        stroke="currentColor"
        stroke-width="16"
        stroke-linecap="round"
        stroke-linejoin="round"
        aria-hidden="true"
        focusable="false"
      >
        <path d="M8 8 V64 L36 92 L64 64 V8" />
        <path d="M166 8 H114 V92 H166" /><path d="M114 50 H154" />
        <path d="M216 8 V92 H264" /><path d="M314 8 V92 H362" />
        <path d="M412 8 V92 H468 V8" />
        <path d="M518 92 V8 H602 V92" /><path d="M560 8 V50" />
      </svg>
    }
  `
})
export class LogoComponent {
  readonly variant = input<'lockup' | 'mark' | 'wordmark'>('lockup');
  readonly size = input(28);
  /** The wordmark's box: its letters stand 100 of its 128 units, sized as in Lattice's lockup (letters 100 to the tile's 108). */
  protected wordHeight(): number {
    return this.variant() === 'wordmark' ? this.size() : (this.size() * 128) / 108;
  }
}
