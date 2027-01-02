import { ChangeDetectionStrategy, Component, ElementRef, computed, effect, inject, linkedSignal, output, signal, viewChild } from '@angular/core';
import { OutlineEntry } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';

interface Row {
  key: string;
  entry: OutlineEntry;
  depth: number;
  open: boolean;
}

/** The document's own bookmarks, as a table of contents, and where they are added and changed. */
@Component({
  selector: 'vl-contents-list',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    <ul class="flex flex-col">
      @for (row of rows(); track row.key) {
        <li class="group flex items-start" [style.padding-left.rem]="Math.min(row.depth, 5) * 0.75">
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
          @if (renaming() === row.key) {
            <input
              #nameBox
              class="vl-input min-w-0 flex-1 rounded-lg px-1.5 py-1 text-xs"
              aria-label="Name of the bookmark"
              maxlength="200"
              [value]="row.entry.title"
              (keydown.enter)="nameBox.blur()"
              (keydown.escape)="renaming.set(null)"
              (blur)="rename(row, nameBox.value)"
            />
          } @else {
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
          <span class="flex flex-none opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 [@media(hover:none)]:opacity-100">
            <button type="button" class="vl-icon-btn h-6 w-6" [disabled]="studio.busy()" (click)="renaming.set(row.key)" title="Rename" [attr.aria-label]="'Rename ' + row.entry.title">
              <vl-icon name="edit" [size]="14" />
            </button>
            <button
              type="button"
              class="vl-icon-btn h-6 w-6 hover:text-danger"
              [disabled]="studio.busy()"
              (click)="studio.editBookmarks({ kind: 'delete', path: pathOf(row) })"
              [title]="row.entry.children.length > 0 ? 'Delete, with those under it' : 'Delete'"
              [attr.aria-label]="'Delete ' + row.entry.title"
            >
              <vl-icon name="delete" [size]="14" />
            </button>
          </span>
          }
        </li>
      }
    </ul>
    <div class="sticky bottom-0 bg-canvas pt-1">
    @if (adding() !== null) {
      <input
        #nameBox
        id="new-bookmark"
        class="vl-input rounded-lg px-2 py-1.5 text-xs"
        aria-label="Name of the new bookmark"
        maxlength="200"
        [attr.value]="'Page ' + (adding()! + 1)"
        (keydown.enter)="add(nameBox.value)"
        (keydown.escape)="adding.set(null)"
        (blur)="nameBox.value === nameBox.defaultValue ? adding.set(null) : add(nameBox.value)"
      />
    } @else {
      @if (rows().length === 0) {
        <p class="px-2 py-2 text-xs leading-5 text-ink-soft">This PDF has no bookmarks yet.</p>
      }
      <button
        type="button"
        id="btn-add-bookmark"
        class="vl-round-btn w-full justify-center text-xs"
        [disabled]="studio.busy()"
        (click)="adding.set(studio.activePageIndex())"
      >
        <vl-icon name="bookmark_add" [size]="16" />
        <span>Bookmark page {{ studio.activePageIndex() + 1 }}</span>
      </button>
    }
    </div>
  `
})
export class ContentsListComponent {
  protected readonly studio = inject(PdfStudioService);
  protected readonly Math = Math;
  readonly followed = output<void>();

  /** The bookmark being renamed, and the page one is being made for. */
  protected readonly renaming = signal<string | null>(null);
  protected readonly adding = signal<number | null>(null);
  private readonly nameBox = viewChild<ElementRef<HTMLInputElement>>('nameBox');

  constructor() {
    effect(() => {
      const box = this.nameBox()?.nativeElement;
      box?.focus();
      box?.select();
    });
  }

  protected pathOf(row: Row): number[] {
    return row.key.split('.').map(Number);
  }

  protected rename(row: Row, typed: string): void {
    // Left with Escape, or already done.
    if (this.renaming() !== row.key) return;
    this.renaming.set(null);
    const title = typed.trim();
    if (title && title !== row.entry.title) void this.studio.editBookmarks({ kind: 'rename', path: this.pathOf(row), title });
  }

  protected add(typed: string): void {
    const pageIndex = this.adding();
    this.adding.set(null);
    if (pageIndex !== null && typed.trim()) void this.studio.editBookmarks({ kind: 'add', title: typed.trim(), pageIndex });
  }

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
