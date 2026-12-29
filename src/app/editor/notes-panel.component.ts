import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { PageNote } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent, IconName } from '../ui/icon/icon.component';

const KINDS: Record<string, { label: string; icon: IconName }> = {
  Highlight: { label: 'Highlight', icon: 'ink_highlighter' },
  Underline: { label: 'Underline', icon: 'format_underlined' },
  StrikeOut: { label: 'Strike out', icon: 'strikethrough_s' },
  Text: { label: 'Comment', icon: 'comment' }
};

/** Every highlight and comment in the document, to go to, read and delete. */
@Component({
  selector: 'vl-notes-panel',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col gap-3 overflow-hidden p-4">
      <div>
        <span class="vl-eyebrow">Mark-up</span>
        <h3 class="mt-0.5 font-display text-base font-semibold text-ink">In this document ({{ studio.notes().length }})</h3>
      </div>
      <ul class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        @for (note of studio.notes(); track note.pageIndex + ':' + note.index) {
          <li class="vl-tile flex items-start justify-between gap-2 border border-line/50 p-2.5 text-xs">
            <button type="button" class="min-w-0 flex-1 text-left" (click)="open(note)">
              <span class="flex items-center gap-1.5 font-semibold text-ink">
                <span class="h-2.5 w-2.5 flex-none rounded-full ring-1 ring-line" [style.background]="note.colorHex"></span>
                <vl-icon [name]="kind(note).icon" [size]="14" />
                {{ kind(note).label }}
                <span class="font-normal text-ink-faint">Page {{ note.pageIndex + 1 }}</span>
              </span>
              @if (note.contents) {
                <span class="mt-1 line-clamp-3 block whitespace-pre-line break-words text-ink-soft">{{ note.contents }}</span>
              }
            </button>
            <button
              type="button"
              class="vl-icon-btn h-6 w-6 hover:text-danger"
              [disabled]="studio.busy()"
              (click)="studio.deleteNote(note)"
              [attr.aria-label]="'Delete ' + kind(note).label.toLowerCase() + ' on page ' + (note.pageIndex + 1)"
            >
              <vl-icon name="delete" [size]="14" />
            </button>
          </li>
        }
      </ul>
    </div>
  `
})
export class NotesPanelComponent {
  protected readonly studio = inject(PdfStudioService);

  protected kind(note: PageNote): { label: string; icon: IconName } {
    return KINDS[note.type] ?? { label: note.type, icon: 'edit' };
  }

  protected open(note: PageNote): void {
    this.studio.selectPage(note.pageIndex, note.rect[1], note.rect);
    this.studio.openNote(note);
  }
}
