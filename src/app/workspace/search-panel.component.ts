import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PII_PRESETS, PiiPreset, SearchMatch } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

@Component({
  selector: 'vl-search-panel',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col gap-3 overflow-hidden p-4">
      <div>
        <span class="vl-eyebrow">Search and redact</span>
        <h3 class="mt-0.5 font-display text-base font-semibold text-ink">Find across all pages</h3>
      </div>

      <!-- Search input -->
      <form class="flex flex-col gap-2" (ngSubmit)="studio.runSearch()">
        <div class="relative">
          <input
            id="search-redact-input"
            type="text"
            class="vl-input pr-9"
            placeholder="Word, phrase or regex…"
            [ngModel]="studio.searchQuery()"
            (ngModelChange)="studio.searchQuery.set($event)"
            name="searchQuery"
          />
          <button
            type="submit"
            class="vl-icon-btn absolute right-1.5 top-1/2 h-7 w-7 -translate-y-1/2 text-accent"
            aria-label="Run search"
          >
            <vl-icon name="search" [size]="16" />
          </button>
        </div>

        <div class="flex items-center justify-between gap-2">
          <div class="flex items-center gap-1.5">
            <button
              type="button"
              class="vl-pill border transition-colors"
              [class]="
                studio.searchRegex()
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line bg-canvas text-ink-soft hover:text-ink'
              "
              (click)="toggleRegex()"
            >
              .* Regex
            </button>
            <button
              type="button"
              class="vl-pill border transition-colors"
              [class]="
                studio.searchCaseSensitive()
                  ? 'border-accent bg-accent-soft text-accent'
                  : 'border-line bg-canvas text-ink-soft hover:text-ink'
              "
              (click)="toggleCase()"
            >
              Aa Case
            </button>
          </div>
          <button type="submit" class="vl-btn-primary py-1 text-xs" [disabled]="studio.searchBusy()">
            Find
          </button>
        </div>
      </form>

      @if (studio.pictures().length > 0) {
        <div class="rounded-2xl bg-warn-soft p-3 text-xs leading-5 text-warn" role="status">
          {{ studio.pictures().length === 1 ? 'Page ' + (studio.pictures()[0] + 1) + ' is a picture' : studio.pictures().length + ' pages are pictures' }}
          of text, which this does not search.
          <button type="button" class="font-semibold underline" [disabled]="studio.busy()" (click)="studio.readPictures()">Recognise text</button>
        </div>
      }

      <!-- One-click PII detection presets -->
      <div class="flex flex-col gap-1.5">
        <span class="vl-eyebrow">Personal details</span>
        <div class="flex flex-wrap gap-1.5">
          @for (preset of presets; track preset.id) {
            <button
              type="button"
              class="vl-pill border border-line bg-canvas text-ink-soft transition-colors hover:border-accent/50 hover:bg-accent-soft hover:text-accent"
              (click)="applyPreset(preset)"
              [title]="preset.description"
            >
              <vl-icon name="person_search" [size]="16" />
              <span>{{ preset.label }}</span>
            </button>
          }
        </div>
      </div>

      <!-- Batch actions when matches exist -->
      @if (studio.searchMatches().length > 0) {
        <div class="vl-bento gap-2 rounded-2xl p-2.5">
          <div class="flex items-center justify-between px-1 text-xs">
            <span class="font-semibold text-ink">
              {{ studio.searchMatches().length }}
              {{ studio.searchMatches().length === 1 ? 'match' : 'matches' }} found
            </span>
            <button
              type="button"
              class="text-ink-faint hover:text-ink"
              (click)="studio.searchMatches.set([])"
            >
              Clear
            </button>
          </div>
          <div class="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              id="btn-blackout-all-matches"
              class="vl-btn-danger py-1.5 text-xs"
              (click)="studio.stageMatchesForRedaction(studio.searchMatches(), 'blackout')"
            >
              <vl-icon name="ink_marker" [size]="16" />
              <span>Blackout all</span>
            </button>
            <button
              type="button"
              id="btn-erase-all-matches"
              class="vl-btn-secondary py-1.5 text-xs"
              (click)="studio.stageMatchesForRedaction(studio.searchMatches(), 'erase')"
            >
              <vl-icon name="ink_eraser" [size]="16" />
              <span>Erase all</span>
            </button>
          </div>
        </div>
      }

      <!-- Match list -->
      <div class="flex min-h-0 flex-1 flex-col gap-1.5 overflow-y-auto pr-0.5">
        @for (match of studio.searchMatches(); track match.id) {
          <div class="vl-tile flex flex-col gap-1.5 border border-line/50 p-2.5 text-xs">
            <div class="flex items-start justify-between gap-2">
              <button
                type="button"
                class="min-w-0 flex-1 text-left"
                (click)="studio.selectPage(match.pageIndex, match.rect[1], match.rect)"
              >
                <span class="font-mono font-semibold text-ink">{{ match.text }}</span>
                <p class="mt-0.5 truncate text-[0.6875rem] text-ink-faint">{{ match.context }}</p>
              </button>
              <span class="vl-pill shrink-0 bg-canvas text-[0.6875rem] text-ink-soft">
                P{{ match.pageIndex + 1 }}
              </span>
            </div>

            <div class="flex items-center justify-end gap-1 border-t border-line/50 pt-1.5">
              <button
                type="button"
                class="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold text-danger hover:bg-danger-soft"
                (click)="stageOne(match, 'blackout')"
              >
                Blackout
              </button>
              <button
                type="button"
                class="rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold text-ink-soft hover:bg-ink/10 hover:text-ink"
                (click)="stageOne(match, 'erase')"
              >
                Erase
              </button>
            </div>
          </div>
        } @empty {
          <div class="flex flex-1 flex-col items-center justify-center rounded-2xl bg-canvas/70 p-6 text-center text-xs text-ink-faint">
            <vl-icon name="search" [size]="24" class="mb-2 opacity-50" />
            <p class="font-medium text-ink-soft">Search for a word, or pick a kind of detail above</p>
            <p class="mt-1">Matches on every page can be marked together. Words inside pictures are not found: draw over those, or have a scan's text recognised first.</p>
          </div>
        }
      </div>
    </div>
  `
})
export class SearchPanelComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly presets = PII_PRESETS;

  protected toggleRegex(): void {
    const next = !this.studio.searchRegex();
    this.studio.searchRegex.set(next);
    if (this.studio.searchQuery().trim()) {
      void this.studio.runSearch(this.studio.searchQuery(), next, this.studio.searchCaseSensitive());
    }
  }

  protected toggleCase(): void {
    const next = !this.studio.searchCaseSensitive();
    this.studio.searchCaseSensitive.set(next);
    if (this.studio.searchQuery().trim()) {
      void this.studio.runSearch(this.studio.searchQuery(), this.studio.searchRegex(), next);
    }
  }

  protected applyPreset(preset: PiiPreset): void {
    void this.studio.runSearch(preset.pattern, true, !!preset.caseSensitive);
  }

  protected stageOne(match: SearchMatch, mode: 'blackout' | 'erase'): void {
    this.studio.selectPage(match.pageIndex, match.rect[1], match.rect);
    this.studio.stageMatchesForRedaction([match], mode);
  }
}
