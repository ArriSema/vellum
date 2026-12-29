import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, afterNextRender, inject, viewChild } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

/** Find, as in any reader: type, and step through the matches. Marking them for redaction is Search's work. */
@Component({
  selector: 'vl-find-bar',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <div
      class="flex max-w-full items-center gap-0.5 rounded-full border border-line/70 bg-surface py-1 pl-3.5 pr-1.5 text-ink shadow-lg"
      role="search"
      (keydown.escape)="$event.stopPropagation(); studio.closeFind()"
    >
      <input
        #box
        id="find-input"
        type="text"
        class="w-32 min-w-0 bg-transparent text-sm text-ink placeholder:text-ink-faint focus:outline-none sm:w-52"
        placeholder="Find in this document"
        aria-label="Find in this document"
        autocomplete="off"
        spellcheck="false"
        [ngModel]="studio.searchQuery()"
        (ngModelChange)="onType($event)"
        (keydown.enter)="onEnter(1)"
        (keydown.shift.enter)="onEnter(-1)"
      />
      <span class="whitespace-nowrap px-1.5 text-xs text-ink-soft" role="status">{{ status() }}</span>
      <button
        type="button"
        class="vl-icon-btn h-7 w-7 text-xs font-semibold"
        [class.bg-accent-soft]="studio.searchCaseSensitive()"
        [class.text-accent]="studio.searchCaseSensitive()"
        [attr.aria-pressed]="studio.searchCaseSensitive()"
        title="Match capitals"
        aria-label="Match capitals"
        (click)="search(!studio.searchCaseSensitive())"
      >
        Aa
      </button>
      <button type="button" class="vl-icon-btn h-7 w-7" [disabled]="none()" (click)="studio.stepFind(-1)" title="Previous match (Shift+Enter)" aria-label="Previous match">
        <vl-icon name="keyboard_arrow_up" [size]="16" />
      </button>
      <button type="button" class="vl-icon-btn h-7 w-7" [disabled]="none()" (click)="studio.stepFind(1)" title="Next match (Enter)" aria-label="Next match">
        <vl-icon name="keyboard_arrow_down" [size]="16" />
      </button>
      <button type="button" class="vl-icon-btn h-7 w-7" (click)="studio.closeFind()" title="Close (Esc)" aria-label="Close find">
        <vl-icon name="close" [size]="16" />
      </button>
    </div>
  `
})
export class FindBarComponent {
  protected readonly studio = inject(PdfStudioService);
  private readonly box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  private timer = 0;

  constructor() {
    // A pattern left by Search and redact means nothing here.
    if (this.studio.searchRegex()) this.studio.searchQuery.set('');
    afterNextRender(() => {
      this.box().nativeElement.focus();
      this.box().nativeElement.select();
      if (this.studio.searchQuery().trim()) this.search();
    });
    inject(DestroyRef).onDestroy(() => window.clearTimeout(this.timer));
  }

  protected none(): boolean {
    return this.studio.searchMatches().length === 0;
  }

  protected status(): string {
    if (!this.studio.searchQuery().trim()) return '';
    if (this.studio.searchBusy() || this.timer) return 'Finding…';
    const count = this.studio.searchMatches().length;
    return count === 0 ? 'No matches' : `${this.studio.findIndex() + 1} of ${count}`;
  }

  protected onType(query: string): void {
    this.studio.searchQuery.set(query);
    window.clearTimeout(this.timer);
    this.timer = window.setTimeout(() => this.search(), 250);
  }

  protected onEnter(step: 1 | -1): void {
    if (this.timer) this.search();
    else this.studio.stepFind(step);
  }

  protected async search(caseSensitive = this.studio.searchCaseSensitive()): Promise<void> {
    window.clearTimeout(this.timer);
    this.timer = 0;
    const query = this.studio.searchQuery();
    await this.studio.runSearch(query, false, caseSensitive, true);
    if (!this.studio.findOpen() || this.studio.searchQuery() !== query || this.studio.searchBusy()) return;
    // The first match from the page being read, not from the start of the document.
    const from = this.studio.searchMatches().findIndex((m) => m.pageIndex >= this.studio.activePageIndex());
    this.studio.showMatch(Math.max(0, from));
  }
}
