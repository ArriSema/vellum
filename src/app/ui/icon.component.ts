import { ChangeDetectionStrategy, Component, input } from '@angular/core';

export type IconName =
  | 'pointer'
  | 'blackout'
  | 'erase'
  | 'text'
  | 'search'
  | 'pages'
  | 'metadata'
  | 'upload'
  | 'download'
  | 'shield-check'
  | 'undo'
  | 'redo'
  | 'zoom-in'
  | 'zoom-out'
  | 'fit'
  | 'rotate-right'
  | 'rotate-left'
  | 'trash'
  | 'copy'
  | 'plus'
  | 'merge'
  | 'sun'
  | 'moon'
  | 'contrast'
  | 'chevron-left'
  | 'chevron-right'
  | 'arrow-up'
  | 'arrow-down'
  | 'eye'
  | 'x'
  | 'check'
  | 'sparkles'
  | 'sidebar'
  | 'file'
  | 'flame'
  | 'lock';

/**
 * Clean 24px monoline icons matching Lattice's Material Symbols weight and geometry.
 */
@Component({
  selector: 'vl-icon',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'inline-flex shrink-0 items-center justify-center' },
  template: `
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 24 24"
      [attr.width]="size()"
      [attr.height]="size()"
      fill="none"
      stroke="currentColor"
      stroke-width="1.85"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      @switch (name()) {
        @case ('pointer') {
          <path d="M5 3l14 9-6.5 1.5L10 20 5 3z" />
        }
        @case ('blackout') {
          <rect x="3" y="5" width="18" height="14" rx="2.5" fill="currentColor" fill-opacity="0.2" />
          <path d="M6 10h12M6 14h8" stroke-width="2.4" />
        }
        @case ('erase') {
          <path d="M7 21h13" />
          <path d="M16.5 3.5l4 4-10 10H5.5l-2-2 13-12z" />
          <path d="M11 9l4 4" />
        }
        @case ('text') {
          <path d="M4 6V4h16v2" />
          <path d="M12 4v16" />
          <path d="M9 20h6" />
        }
        @case ('search') {
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.8-3.8" />
        }
        @case ('pages') {
          <rect x="4" y="4" width="7" height="7" rx="1.5" />
          <rect x="13" y="4" width="7" height="7" rx="1.5" />
          <rect x="4" y="13" width="7" height="7" rx="1.5" />
          <rect x="13" y="13" width="7" height="7" rx="1.5" />
        }
        @case ('metadata') {
          <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" />
          <path d="M9.5 12h5M12 9.5v5" />
        }
        @case ('upload') {
          <path d="M12 16V4" />
          <path d="M7.5 8.5L12 4l4.5 4.5" />
          <path d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
        }
        @case ('download') {
          <path d="M12 4v12" />
          <path d="M7.5 11.5L12 16l4.5-4.5" />
          <path d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2" />
        }
        @case ('shield-check') {
          <path d="M12 3l7 3v5c0 4.5-3 8.3-7 10-4-1.7-7-5.5-7-10V6l7-3z" />
          <path d="M9 12.2l2 2 4-4.2" />
        }
        @case ('undo') {
          <path d="M9 14L4 9l5-5" />
          <path d="M20 20v-7a4 4 0 00-4-4H4" />
        }
        @case ('redo') {
          <path d="M15 14l5-5-5-5" />
          <path d="M4 20v-7a4 4 0 014-4h12" />
        }
        @case ('zoom-in') {
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.8-3.8M11 8v6M8 11h6" />
        }
        @case ('zoom-out') {
          <circle cx="11" cy="11" r="7" />
          <path d="M20 20l-3.8-3.8M8 11h6" />
        }
        @case ('fit') {
          <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
        }
        @case ('rotate-right') {
          <path d="M20 12a8 8 0 11-2.3-5.7" />
          <path d="M20 4v5h-5" />
        }
        @case ('rotate-left') {
          <path d="M4 12a8 8 0 102.3-5.7" />
          <path d="M4 4v5h5" />
        }
        @case ('trash') {
          <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v6M14 11v6" />
        }
        @case ('copy') {
          <rect x="9" y="9" width="11" height="11" rx="2" />
          <path d="M5 15H4a2 2 0 01-2-2V4a2 2 0 012-2h9a2 2 0 012 2v1" />
        }
        @case ('plus') {
          <path d="M12 5v14M5 12h14" />
        }
        @case ('merge') {
          <path d="M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01" />
        }
        @case ('sun') {
          <circle cx="12" cy="12" r="4" />
          <path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
        }
        @case ('moon') {
          <path d="M20.5 14.5A8.5 8.5 0 019.5 3.5a8.5 8.5 0 1011 11z" />
        }
        @case ('contrast') {
          <circle cx="12" cy="12" r="9" />
          <path d="M12 3v18a9 9 0 000-18z" fill="currentColor" />
        }
        @case ('chevron-left') {
          <path d="M15 6l-6 6 6 6" />
        }
        @case ('chevron-right') {
          <path d="M9 6l6 6-6 6" />
        }
        @case ('arrow-up') {
          <path d="M12 19V5M6 11l6-6 6 6" />
        }
        @case ('arrow-down') {
          <path d="M12 5v14M6 13l6 6 6-6" />
        }
        @case ('eye') {
          <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6-10-6-10-6z" />
          <circle cx="12" cy="12" r="2.5" />
        }
        @case ('x') {
          <path d="M6 6l12 12M18 6L6 18" />
        }
        @case ('check') {
          <path d="M5 13l4 4L19 7" />
        }
        @case ('sparkles') {
          <path d="M12 3l1.7 5.3L19 10l-5.3 1.7L12 17l-1.7-5.3L5 10l5.3-1.7L12 3z" />
          <path d="M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z" />
        }
        @case ('sidebar') {
          <rect x="3" y="4" width="18" height="16" rx="2.5" />
          <path d="M9 4v16" />
        }
        @case ('file') {
          <path d="M6 3h8l4 4v14H6V3z" />
          <path d="M14 3v4h4" />
        }
        @case ('flame') {
          <path d="M12 3c2.5 3 5 5.6 5 9a5 5 0 11-10 0c0-2 1-4 2.5-5.5C9.5 8.5 11 9 11 9s-1-3 1-6z" />
        }
        @case ('lock') {
          <rect x="5" y="11" width="14" height="9" rx="2" />
          <path d="M8 11V7a4 4 0 018 0v4" />
        }
      }
    </svg>
  `
})
export class IconComponent {
  readonly name = input.required<IconName>();
  readonly size = input(18);
}
