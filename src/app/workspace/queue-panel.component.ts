import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RedactionMark, SignatureItem, TextEditItem } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

@Component({
  selector: 'vl-queue-panel',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col gap-3 overflow-hidden p-4">
      <div class="flex items-center justify-between">
        <div>
          <span class="vl-eyebrow">Staged</span>
          <h3 class="mt-0.5 font-display text-base font-semibold text-ink">
            Waiting to be applied ({{ studio.pendingCount() }})
          </h3>
        </div>
        @if (studio.redactions().length > 0) {
          <button
            type="button"
            class="text-xs font-medium text-ink-faint hover:text-danger"
            (click)="studio.clearStagedRedactions()"
          >
            Clear
          </button>
        }
      </div>

      <!-- Verification result card (shown after applying true redactions) -->
      @if (studio.lastVerification(); as ver) {
        <div
          class="rounded-2xl border p-3 text-xs"
          [class]="ver.verified ? 'border-ok/30 bg-ok-soft text-ok' : 'border-danger/30 bg-danger-soft text-danger'"
        >
          <div class="flex items-center gap-1.5 font-semibold">
            <vl-icon name="verified_user" [size]="16" />
            <span>{{ ver.verified ? 'Checked: nothing left' : 'Something is left' }}</span>
          </div>
          <p class="mt-1 opacity-90">
            Checked {{ ver.checkedRegions }} redacted
            {{ ver.checkedRegions === 1 ? 'region' : 'regions' }}
            @if (ver.checkedTerms > 0) {
              and {{ ver.checkedTerms }} matched {{ ver.checkedTerms === 1 ? 'term' : 'terms' }}
            }
            in the saved file.
          </p>
          @if (ver.leakedRegions > 0) {
            <p class="mt-1">
              {{ ver.leakedRegions }} {{ ver.leakedRegions === 1 ? 'region still has' : 'regions still have' }} text under
              {{ ver.leakedRegions === 1 ? 'it' : 'them' }}. Undo, and mark a slightly larger area.
            </p>
          }
          @if (ver.hiddenTerms.length > 0) {
            <p class="mt-1 break-words">
              Still in the file's hidden data (its details, bookmarks, comments or fields):
              <strong>{{ ver.hiddenTerms.join(', ') }}</strong>. Scrub it under Metadata.
            </p>
          }
          @if (!ver.metadataClean) {
            <p class="mt-1">Some metadata could not be removed.</p>
          }
          @if (ver.sha256) {
            <p class="mt-1.5 truncate font-mono text-[0.6875rem] opacity-75" [title]="'SHA-256: ' + ver.sha256">
              SHA-256: {{ ver.sha256.slice(0, 22) }}…
            </p>
          }
        </div>
      }

      <!-- Burn-in action card -->
      @if (studio.pendingCount() > 0) {
        <div class="vl-bento gap-2 rounded-2xl p-3">
          @if (studio.redactions().length > 0) {
            <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-soft">
              <input
                type="checkbox"
                class="h-3.5 w-3.5 rounded accent-accent"
                [ngModel]="studio.scrubOnApply()"
                (ngModelChange)="studio.scrubOnApply.set($event)"
              />
              <span>Also scrub metadata when applying</span>
            </label>
            @if (studio.scrubOnApply() && studio.sanitizeOptions().scrubAnnotations && studio.notes().length > 0) {
              <p class="text-xs leading-5 text-warn">
                This also deletes {{ studio.notes().length === 1 ? 'the highlight or comment' : 'all ' + studio.notes().length + ' highlights and comments' }}
                in the document.
              </p>
            }
          }
          <button
            type="button"
            class="w-full py-2 text-xs"
            [class]="studio.redactions().length > 0 ? 'vl-btn-danger' : 'vl-btn-primary'"
            [disabled]="studio.busy()"
            (click)="studio.applyPendingChanges()"
          >
            <vl-icon name="done_all" [size]="16" />
            <span>{{ studio.redactions().length > 0 ? 'Apply for good' : 'Apply' }}</span>
          </button>
          <p class="text-[0.6875rem] leading-4 text-ink-faint">
            {{
              studio.redactions().length > 0
                ? 'Removes the text, drawing and image pixels under each mark, then checks the saved file. You can still undo until you close it.'
                : 'Draws this into the page. You can still undo until you close it.'
            }}
          </p>
        </div>
      }

      <!-- Staged redactions & text edits list -->
      <div class="flex min-h-0 flex-1 flex-col gap-2 overflow-y-auto pr-0.5">
        @for (mark of studio.redactions(); track mark.id) {
          <div
            class="vl-tile flex items-center justify-between gap-2 border p-2.5 text-xs transition-colors"
            [class]="
              studio.selectedRedactionId() === mark.id
                ? 'border-accent bg-accent-soft/40'
                : 'border-line/50 hover:border-line'
            "
          >
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              (click)="jumpToRedaction(mark)"
            >
              <div class="flex items-center gap-1.5">
                <span
                  class="vl-pill px-1.5 py-0 text-[0.6875rem] font-semibold capitalize"
                  [class]="mark.mode === 'blackout' ? 'bg-ink text-surface' : 'bg-danger-soft text-danger'"
                >
                  {{ mark.mode }}
                </span>
                <span class="text-[0.6875rem] text-ink-faint">Page {{ mark.pageIndex + 1 }}</span>
                @if (mark.label) {
                  <span class="truncate text-[0.6875rem] font-semibold text-ink-soft">· {{ mark.label }}</span>
                }
              </div>
              @if (mark.matchedText) {
                <p class="mt-1 truncate font-mono text-[0.6875rem] text-ink">{{ mark.matchedText }}</p>
              } @else {
                <p class="mt-1 text-[0.6875rem] text-ink-faint">
                  Region {{ Math.round(mark.rect[2] - mark.rect[0]) }}×{{ Math.round(mark.rect[3] - mark.rect[1]) }} pt
                </p>
              }
            </button>

            <button
              type="button"
              class="vl-icon-btn h-6 w-6 hover:text-danger"
              (click)="studio.removeRedaction(mark.id)"
              aria-label="Remove redaction mark"
            >
              <vl-icon name="close" [size]="14" />
            </button>
          </div>
        }

        @for (edit of studio.textEdits(); track edit.id) {
          <div
            class="vl-tile flex items-center justify-between gap-2 border p-2.5 text-xs transition-colors"
            [class]="
              studio.selectedTextEditId() === edit.id
                ? 'border-accent bg-accent-soft/40'
                : 'border-line/50 hover:border-line'
            "
          >
            <button
              type="button"
              class="min-w-0 flex-1 text-left"
              (click)="jumpToTextEdit(edit)"
            >
              <div class="flex items-center gap-1.5">
                <span class="vl-pill bg-accent-soft px-1.5 py-0 text-[0.6875rem] font-semibold text-accent">
                  {{ edit.kind === 'replace' ? 'Replace' : 'Add' }}
                </span>
                <span class="text-[0.6875rem] text-ink-faint">Page {{ edit.pageIndex + 1 }}</span>
              </div>
              <p class="mt-1 truncate text-[0.75rem] font-medium text-ink">{{ edit.text || 'Line taken out' }}</p>
            </button>

            <button
              type="button"
              class="vl-icon-btn h-6 w-6 hover:text-danger"
              (click)="studio.removeTextEdit(edit.id)"
              aria-label="Remove text edit"
            >
              <vl-icon name="close" [size]="14" />
            </button>
          </div>
        }

        @for (item of studio.signatures(); track item.id) {
          <div
            class="vl-tile flex items-center justify-between gap-2 border p-2.5 text-xs transition-colors"
            [class]="studio.selectedSignatureId() === item.id ? 'border-accent bg-accent-soft/40' : 'border-line/50 hover:border-line'"
          >
            <button type="button" class="min-w-0 flex-1 text-left" (click)="jumpToSignature(item)">
              <span class="vl-pill bg-accent-soft px-1.5 py-0 text-[0.6875rem] font-semibold text-accent">Signature</span>
              <span class="ml-1.5 text-[0.6875rem] text-ink-faint">Page {{ item.pageIndex + 1 }}</span>
            </button>
            <button
              type="button"
              class="vl-icon-btn h-6 w-6 hover:text-danger"
              (click)="studio.removeSignature(item.id)"
              aria-label="Remove signature"
            >
              <vl-icon name="close" [size]="14" />
            </button>
          </div>
        }

        @if (studio.pendingCount() === 0) {
          <div class="flex flex-1 flex-col items-center justify-center rounded-2xl bg-canvas/70 p-6 text-center text-xs text-ink-faint">
            <vl-icon name="ink_marker" [size]="24" class="mb-2 opacity-50" />
            <p class="font-medium text-ink-soft">Nothing staged yet</p>
            <p class="mt-1 leading-relaxed">
              Draw with Blackout or Erase, or mark every match with Search. Nothing changes in the file until you apply.
            </p>
          </div>
        }
      </div>
    </div>
  `
})
export class QueuePanelComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly Math = Math;

  protected jumpToRedaction(mark: RedactionMark): void {
    this.studio.selectPage(mark.pageIndex, mark.rect[1], mark.rect);
    this.studio.select('mark', mark.id);
  }

  protected jumpToSignature(item: SignatureItem): void {
    this.studio.selectPage(item.pageIndex, item.rect[1], item.rect);
    this.studio.select('signature', item.id);
  }

  protected jumpToTextEdit(edit: TextEditItem): void {
    this.studio.selectPage(edit.pageIndex, edit.rect[1], edit.rect);
    this.studio.select('text', edit.id);
  }
}
