import { ChangeDetectionStrategy, Component, computed, inject, linkedSignal, output } from '@angular/core';
import { OutlineEntry } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

interface Row {
  key: string;
  entry: OutlineEntry;
  depth: number;
  open: boolean;
}

/** The document's own bookmarks, as a table of contents. */
@Component({
  selector: 'vl-contents-list',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="flex flex-col">
      @for (row of rows(); track row.key) {
        <li class="flex items-start" [style.padding-left.rem]="Math.min(row.depth, 5) * 0.75">
          @if (row.entry.children.length > 0) {
            <button
              type="button"
              class="vl-icon-btn mt-0.5 h-6 w-6 flex-none"
              (click)="toggle(row)"
              [attr.aria-expanded]="row.open"
              [attr.aria-label]="(row.open ? 'Fold ' : 'Unfold ') + row.entry.title"
            >
              <vl-icon [name]="row.open ? 'keyboard_arrow_down' : 'chevron_right'" [size]="14" />
            </button>
          } @else {
            <span class="w-6 flex-none"></span>
          }
          <button
            type="button"
            class="min-w-0 flex-1 rounded-lg px-1.5 py-1 text-left text-xs leading-5 transition-colors hover:bg-surface disabled:hover:bg-transparent"
            [class]="row.key === current() ? 'font-semibold text-accent' : 'text-ink-soft'"
            [attr.aria-current]="row.key === current() ? 'location' : null"
            [disabled]="!row.entry.target"
            (click)="go(row.entry)"
          >
            {{ row.entry.title }}
          </button>
        </li>
      }
    </ul>
  `
})
export class ContentsListComponent {
  private readonly studio = inject(PdfStudioService);
  protected readonly Math = Math;
  readonly followed = output<void>();

  /** Which entries are unfolded: at first the top level, unless that alone makes a long list. */
  private readonly open = linkedSignal<ReadonlySet<string>>(() => {
    const top = this.studio.outline();
    const shown = top.reduce((n, entry) => n + 1 + entry.children.length, 0);
    return new Set(shown <= 40 ? top.map((_, i) => `${i}`) : []);
  });

  protected readonly rows = computed<Row[]>(() => {
    const open = this.open();
    const rows: Row[] = [];
    const add = (entries: OutlineEntry[], depth: number, path: string) =>
      entries.forEach((entry, i) => {
        const key = path + i;
        rows.push({ key, entry, depth, open: open.has(key) });
        if (open.has(key)) add(entry.children, depth + 1, `${key}.`);
      });
    add(this.studio.outline(), 0, '');
    return rows;
  });

  /** The last entry that starts on or before the page being read. */
  protected readonly current = computed(() => {
    const page = this.studio.activePageIndex();
    return this.rows().reduce((key, row) => (row.entry.target && row.entry.target.pageIndex <= page ? row.key : key), '');
  });

  protected toggle(row: Row): void {
    this.open.update((keys) => {
      const next = new Set(keys);
      if (!next.delete(row.key)) next.add(row.key);
      return next;
    });
  }

  protected go(entry: OutlineEntry): void {
    if (!entry.target) return;
    this.studio.selectPage(entry.target.pageIndex, entry.target.y);
    this.followed.emit();
  }
}
