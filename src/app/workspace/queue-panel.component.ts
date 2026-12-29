import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'vl-queue-panel',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col gap-3 overflow-hidden p-4">
      <div class="flex items-center justify-between">
        <div>
          <span class="vl-eyebrow">Staging Queue</span>
          <h3 class="mt-0.5 font-display text-base font-semibold text-ink">
            Pending Changes ({{ studio.pendingCount() }})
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
            <vl-icon name="shield-check" [size]="16" />
            <span>{{ ver.verified ? 'True Redaction Verified' : 'Verification Warning' }}</span>
          </div>
          <p class="mt-1 opacity-90">
            Checked {{ ver.checkedRegions }} redacted
            {{ ver.checkedRegions === 1 ? 'region' : 'regions' }}
            @if (ver.checkedTerms > 0) {
              and {{ ver.checkedTerms }} matched {{ ver.checkedTerms === 1 ? 'term' : 'terms' }}
            }
            — {{ ver.leakedRegions + ver.leakedTerms.length }} leaked.
          </p>
          @if (ver.sha256) {
            <p class="mt-1.5 truncate font-mono text-[0.65rem] opacity-75" [title]="'SHA-256: ' + ver.sha256">
              SHA-256: {{ ver.sha256.slice(0, 22) }}…
            </p>
          }
        </div>
      }

      <!-- Burn-in action card -->
      @if (studio.pendingCount() > 0) {
        <div class="vl-bento gap-2 rounded-2xl p-3">
          <label class="flex cursor-pointer items-center gap-2 text-xs text-ink-soft">
            <input
              type="checkbox"
              class="h-3.5 w-3.5 rounded accent-accent"
              [ngModel]="alsoScrubMetadata()"
              (ngModelChange)="alsoScrubMetadata.set($event)"
            />
            <span>Also scrub metadata &amp; XMP on burn</span>
          </label>
          <button
            type="button"
            class="vl-btn-danger w-full py-2 text-xs"
            [disabled]="studio.busy()"
            (click)="studio.applyPendingChanges(alsoScrubMetadata())"
          >
            <vl-icon name="flame" [size]="15" />
            <span>Apply &amp; Burn Permanently</span>
          </button>
          <p class="text-[0.6875rem] leading-4 text-ink-faint">
            MuPDF permanently strips underlying text glyphs, vector lines, and intersecting image pixels before saving.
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
              (click)="jumpToRedaction(mark.pageIndex, mark.id)"
            >
              <div class="flex items-center gap-1.5">
                <span
                  class="vl-pill px-1.5 py-0 text-[0.625rem] font-bold uppercase"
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
                <p class="mt-1 truncate font-mono text-[0.7rem] text-ink">{{ mark.matchedText }}</p>
              } @else {
                <p class="mt-1 text-[0.7rem] text-ink-faint">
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
              <vl-icon name="x" [size]="13" />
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
              (click)="jumpToTextEdit(edit.pageIndex, edit.id)"
            >
              <div class="flex items-center gap-1.5">
                <span class="vl-pill bg-accent-soft px-1.5 py-0 text-[0.625rem] font-bold uppercase text-accent">
                  {{ edit.kind === 'replace' ? 'Replace Text' : 'Add Text' }}
                </span>
                <span class="text-[0.6875rem] text-ink-faint">Page {{ edit.pageIndex + 1 }}</span>
              </div>
              <p class="mt-1 truncate text-[0.75rem] font-medium text-ink">{{ edit.text }}</p>
            </button>

            <button
              type="button"
              class="vl-icon-btn h-6 w-6 hover:text-danger"
              (click)="studio.removeTextEdit(edit.id)"
              aria-label="Remove text edit"
            >
              <vl-icon name="x" [size]="13" />
            </button>
          </div>
        }

        @if (studio.pendingCount() === 0) {
          <div class="flex flex-1 flex-col items-center justify-center rounded-2xl bg-canvas/70 p-6 text-center text-xs text-ink-faint">
            <vl-icon name="blackout" [size]="24" class="mb-2 opacity-50" />
            <p class="font-medium text-ink-soft">No staged marks yet</p>
            <p class="mt-1 leading-relaxed">
              Draw with <strong class="text-ink">Blackout</strong> or <strong class="text-ink">Erase</strong>, click
              text with <strong class="text-ink">Edit Text</strong>, or use <strong class="text-ink">Search</strong> to
              batch-stage redactions before burning.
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
  protected readonly alsoScrubMetadata = signal(true);

  protected jumpToRedaction(pageIndex: number, id: string): void {
    void this.studio.selectPage(pageIndex);
    this.studio.selectedRedactionId.set(id);
  }

  protected jumpToTextEdit(pageIndex: number, id: string): void {
    void this.studio.selectPage(pageIndex);
    this.studio.selectedTextEditId.set(id);
  }
}
