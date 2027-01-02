import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, output, signal, viewChild } from '@angular/core';
import { NewFieldKind, ToolMode } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { PageArrangement } from '../reader/page-layout';
import { IconComponent, IconName } from '../ui/icon/icon.component';
import { ThemeService } from '../ui/theme.service';
import { GROUPS, GroupId, ToolGroup } from './tools';
import { ToolSettingsComponent } from './tool-settings.component';

interface Choice {
  id: string;
  label: string;
  run: () => void;
  icon?: IconName;
  about?: string;
  on?: boolean;
  off?: boolean;
  danger?: boolean;
  keys?: string;
  badge?: number;
  heading?: undefined;
}

/** A line of a menu: something to do, a heading over what follows, or a rule. */
type Line = Choice | { heading: string; id: string } | null;

const KEY = 'vellum.ribbon';

/**
 * The ribbon: a button for each kind of work, most of which open a menu, and
 * under it the settings of the tool in hand. It folds to the buttons' names
 * alone, which still open their menus.
 */
@Component({
  selector: 'vl-ribbon-bar',
  standalone: true,
  imports: [IconComponent, ToolSettingsComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    class: 'block flex-none',
    '(document:pointerdown)': 'onPointerDown($event)',
    '(window:resize)': 'close()',
    '(window:keydown)': 'onKey($event)'
  },
  template: `
    <nav
      #bar
      class="vl-ribbon-bar mx-2.5 flex items-center gap-0.5 overflow-x-auto bg-surface"
      [class]="folded() ? 'rounded-full p-1' : 'rounded-3xl p-1.5'"
      aria-label="Tools"
      (scroll)="follow()"
    >
      @for (group of groups; track group.id) {
        <button
          type="button"
          [id]="group.id === 'read' ? 'tool-select' : group.id === 'pan' ? 'tool-pan' : 'tab-' + group.id"
          class="vl-tab"
          [class.vl-tab--folded]="folded()"
          [class.vl-tab--on]="group === current() && !group.danger"
          [class.vl-tab--danger]="group === current() && group.danger"
          [class.vl-tab--open]="open() === group.id"
          [title]="group.title"
          [attr.aria-pressed]="group === current()"
          [attr.aria-haspopup]="hasMenu(group.id) ? 'menu' : null"
          [attr.aria-expanded]="hasMenu(group.id) ? open() === group.id : null"
          (click)="press(group, $event)"
          (keydown.arrowdown)="hasMenu(group.id) && press(group, $event)"
        >
          @if (!folded()) {
            <vl-icon [name]="group.icon" [size]="22" />
          }
          <span class="flex items-center">
            {{ group.label }}
            @if (hasMenu(group.id)) {
              <vl-icon class="vl-tab-arrow" name="keyboard_arrow_down" [size]="16" />
            }
          </span>
          @if (group.id === 'protect' && studio.metadataIssueCount() > 0) {
            <span class="vl-tab-badge" [attr.aria-label]="studio.metadataIssueCount() + ' kinds of hidden data'">{{ studio.metadataIssueCount() }}</span>
          }
        </button>
        @if (group.id === 'pan') {
          <span class="mx-1.5 w-px flex-none bg-line" [class]="folded() ? 'h-4' : 'h-8'"></span>
        }
      }

      <span class="min-w-0 flex-1"></span>
      <span class="mx-1.5 w-px flex-none bg-line" [class]="folded() ? 'h-4' : 'h-8'"></span>

      @for (button of ending(); track button.id) {
        <button
          type="button"
          [id]="button.domId"
          class="vl-tab"
          [class]="button.phone ? 'md:hidden' : ''"
          [class.vl-tab--folded]="folded()"
          [class.vl-tab--open]="open() === button.id"
          [disabled]="button.off"
          [title]="button.title"
          [attr.aria-label]="button.says ?? null"
          [attr.aria-haspopup]="button.menu ? 'menu' : null"
          [attr.aria-expanded]="button.menu ? open() === button.id : null"
          (click)="button.menu ? toggle(button.menu, $event) : button.run!()"
          (keydown.arrowdown)="button.menu && toggle(button.menu, $event)"
        >
          @if (!folded()) {
            <vl-icon [name]="button.icon" [size]="22" />
          }
          <span class="flex items-center tabular-nums">
            {{ button.label }}
            @if (button.menu) {
              <vl-icon class="vl-tab-arrow" name="keyboard_arrow_down" [size]="16" />
            }
          </span>
        </button>
      }

      <button
        type="button"
        id="btn-fold-ribbon"
        class="vl-icon-btn ml-0.5"
        [class]="folded() ? 'h-7 w-7' : 'self-end'"
        (click)="fold()"
        [title]="(folded() ? 'Show the whole ribbon' : 'Show only the names') + ' (Ctrl+F1)'"
        [attr.aria-label]="folded() ? 'Show the whole ribbon' : 'Show only the names'"
      >
        <vl-icon [name]="folded() ? 'keyboard_arrow_down' : 'keyboard_arrow_up'" [size]="18" />
      </button>
    </nav>

    <!-- Folded, it is there only while a tool has something to set -->
    @if (current(); as group) {
      @if (!folded() || settable()) {
        <!-- With nothing to set, it is only a word of help, for which a narrow window has no room -->
        <vl-tool-settings [group]="group" [class]="settable() ? '' : 'max-lg:hidden'" />
        @if (!settable()) {
          <div class="h-1.5 lg:hidden"></div>
        }
      } @else {
        <div class="h-1.5"></div>
      }
    } @else {
      <div class="h-1.5"></div>
    }

    @if (open(); as menu) {
      <div class="fixed inset-0 z-40 bg-slate-950/35 sm:hidden"></div>
      <div
        #menuBox
        role="menu"
        id="ribbon-menu"
        [attr.aria-label]="menuName()"
        class="vl-menu"
        [style.--x.px]="at().x"
        [style.--y.px]="at().y"
        (keydown)="onMenuKey($event)"
      >
        @for (line of lines(); track line?.id ?? $index) {
          @if (!line) {
            <div class="mx-2.5 my-1.5 h-px bg-line" role="separator"></div>
          } @else if (line.heading !== undefined) {
            <p class="vl-eyebrow px-2.5 pb-1 pt-2">{{ line.heading }}</p>
          } @else {
            <button
              type="button"
              role="menuitem"
              [id]="'do-' + line.id"
              class="vl-menu-item"
              [class.vl-menu-item--on]="line.on && menu !== 'redact'"
              [class.vl-menu-item--danger-on]="line.on && menu === 'redact'"
              [class.text-danger]="line.danger"
              [attr.aria-current]="line.on ? 'true' : null"
              [disabled]="line.off"
              (click)="pick(line)"
            >
              @if (line.icon) {
                <vl-icon [name]="line.icon" [size]="20" [class.text-ink-soft]="!line.on && !line.danger" />
              } @else {
                <span class="w-5 flex-none"></span>
              }
              <span class="min-w-0 flex-1">
                {{ line.label }}
                @if (line.about) {
                  <span class="block text-xs font-normal leading-4 text-ink-faint">{{ line.about }}</span>
                }
              </span>
              @if (line.badge) {
                <span class="rounded-full bg-warn-soft px-2 text-[0.6875rem] font-bold leading-4 text-warn">{{ line.badge }} found</span>
              }
              @if (line.keys) {
                <kbd class="hidden pl-4 font-mono text-[0.6875rem] text-ink-faint sm:inline">{{ line.keys }}</kbd>
              }
            </button>
          }
        }
      </div>
    }
  `
})
export class RibbonBarComponent {
  protected readonly studio = inject(PdfStudioService);
  private readonly theme = inject(ThemeService);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  readonly addFilesRequested = output<void>();
  readonly makePdfRequested = output<void>();

  protected readonly groups = GROUPS;
  protected readonly current = computed(() => GROUPS.find((g) => g.tools.some((t) => t.id === this.studio.activeTool())) ?? null);
  /** Whether the tool in hand has settings, rather than only a word about how it is used. */
  protected readonly settable = computed(() => !!this.current()?.inRow || ['text', 'crop', 'sign', 'field'].includes(this.studio.activeTool()));

  protected readonly folded = signal(readFolded());
  protected readonly open = signal<GroupId | null>(null);
  protected readonly at = signal({ x: 0, y: 0 });
  private opener: HTMLElement | null = null;
  private readonly menuBox = viewChild<ElementRef<HTMLElement>>('menuBox');

  protected readonly ending = computed(() => {
    const plain = { menu: undefined as GroupId | undefined, run: undefined as (() => void) | undefined, off: false, phone: false, says: undefined as string | undefined };
    const buttons: (typeof plain & { id: string; domId: string; label: string; icon: IconName; title: string })[] = [
      { ...plain, id: 'view', domId: 'tab-view', label: 'Page view', icon: 'two_pager', title: 'One page across, or two', menu: 'view' },
      {
        ...plain,
        id: 'zoom',
        domId: 'tab-zoom',
        label: `${Math.round(this.studio.zoom() * 100)}%`,
        icon: 'zoom_in',
        title: 'How large the page is shown',
        says: `Zoom, ${Math.round(this.studio.zoom() * 100)}%`,
        menu: 'zoom'
      },
      { ...plain, id: 'full', domId: 'btn-full-screen', label: 'Full screen', icon: 'fullscreen', title: 'Show only the page', run: () => this.fullScreen() },
      { ...plain, id: 'print', domId: 'btn-print', label: 'Print', icon: 'print', title: 'Print (Ctrl+P)', off: this.studio.busy(), run: () => void this.studio.printPdf() },
      { ...plain, id: 'undo', domId: 'tab-undo', label: 'Undo', icon: 'undo', title: 'Undo', phone: true, off: !this.studio.canUndo() || this.studio.busy(), run: () => void this.studio.undo() },
      { ...plain, id: 'redo', domId: 'tab-redo', label: 'Redo', icon: 'redo', title: 'Redo', phone: true, off: !this.studio.canRedo() || this.studio.busy(), run: () => void this.studio.redo() },
      { ...plain, id: 'theme', domId: 'tab-theme', label: 'Theme', icon: 'light_mode', title: 'Light, dark, or as the device', phone: true, run: () => this.theme.cycle() }
    ];
    return buttons;
  });

  protected readonly menuName = computed(() => GROUPS.find((g) => g.id === this.open())?.label ?? (this.open() === 'zoom' ? 'Zoom' : 'Page view'));
  protected readonly lines = computed<Line[]>(() => {
    const open = this.open();
    return open ? this.menuOf(open) : [];
  });

  constructor() {
    // Opens at its button, unless it would run off the window there, with its first line ready for the keys.
    afterRenderEffect(() => {
      const box = this.menuBox()?.nativeElement;
      if (!box) return;
      this.open();
      this.at();
      const most = window.innerWidth - box.offsetWidth - 10;
      this.at.update((at) => (at.x > most ? { ...at, x: Math.max(10, most) } : at));
    });
    afterRenderEffect(() => {
      if (this.open()) this.menuBox()?.nativeElement.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true });
    });
  }

  protected hasMenu(id: GroupId): boolean {
    return id !== 'read' && id !== 'pan';
  }

  private menuOf(id: GroupId): Line[] {
    const s = this.studio;
    const busy = s.busy();
    const page = s.activePageIndex();
    const tool = (mode: ToolMode): Choice => {
      const t = GROUPS.flatMap((g) => g.tools).find((x) => x.id === mode)!;
      return { id: mode, label: t.label, icon: t.icon, about: t.about, on: s.activeTool() === mode, run: () => s.setTool(mode) };
    };
    const field = (kind: NewFieldKind, label: string, icon: IconName): Choice => ({
      id: `field-${kind}`,
      label,
      icon,
      on: s.activeTool() === 'field' && s.fieldKind() === kind,
      run: () => {
        s.fieldKind.set(kind);
        s.setTool('field');
      }
    });
    const view = (kind: PageArrangement, label: string, icon: IconName, about?: string): Choice => ({ id: `view-${kind}`, label, icon, about, on: s.view() === kind, run: () => s.setView(kind) });

    switch (id) {
      case 'edit':
        return [tool('text'), tool('crop')];
      case 'mark':
        return [tool('highlight'), tool('underline'), tool('strikeout'), null, tool('comment')];
      case 'redact':
        return [tool('blackout'), tool('erase'), null, { ...tool('search'), label: 'Search and redact' }];
      case 'convert': {
        const scans = s.pictures().length;
        return [
          { heading: 'Save a copy as', id: 'h1' },
          { id: 'pictures', label: 'Pictures…', icon: 'photo_library', about: 'Each page as JPG or PNG', off: busy, run: () => void s.exportOtherwise('pictures') },
          { id: 'smaller', label: 'A smaller PDF…', icon: 'compress', about: 'Sizes shown before you choose', off: busy, run: () => void s.exportOtherwise('smaller') },
          null,
          { heading: 'Take out', id: 'h2' },
          { id: 'images', label: 'The images in it…', icon: 'image', about: 'Each as good as it is in the file', off: busy, run: () => void s.exportOtherwise('images') },
          null,
          { heading: 'Scanned pages', id: 'h3' },
          {
            id: 'recognise',
            label: 'Recognise text',
            icon: 'document_scanner',
            about: scans > 0 ? `English. ${scans === 1 ? '1 page is a picture' : `${scans} pages are pictures`}` : 'No page here needs it',
            off: busy || scans === 0,
            run: () => void s.readPictures()
          },
          null,
          { heading: 'Other files', id: 'h4' },
          { id: 'make-pdf', label: 'Make one PDF…', icon: 'picture_as_pdf', about: 'From pictures and PDFs, joined', off: busy, run: () => this.makePdfRequested.emit() },
          { id: 'batch', label: 'Convert several files…', icon: 'dynamic_feed', about: 'To PDFs, smaller PDFs or pictures', run: () => s.batching.set(true) }
        ];
      }
      case 'pages':
        return [
          tool('pages'),
          null,
          { heading: 'Add', id: 'h1' },
          { id: 'add-files', label: 'PDFs or pictures…', icon: 'library_add', about: 'At the end', off: busy, run: () => this.addFilesRequested.emit() },
          { id: 'blank', label: 'Blank page', icon: 'note_add', about: `After page ${page + 1}`, off: busy, run: () => void s.insertBlankPage() },
          null,
          { heading: `Page ${page + 1}`, id: 'h2' },
          { id: 'rotate', label: 'Rotate', icon: 'rotate_right', off: busy, run: () => void s.rotatePage(page, 90) },
          { id: 'duplicate', label: 'Duplicate', icon: 'content_copy', off: busy, run: () => void s.duplicatePage(page) },
          { id: 'delete-page', label: 'Delete', icon: 'delete', danger: true, off: busy || s.pages().length <= 1, run: () => void s.deletePages([page]) },
          null,
          { id: 'split', label: 'Split into files…', icon: 'splitscreen', about: 'By pages, ranges or bookmarks', off: busy, run: () => void s.exportOtherwise('split') }
        ];
      case 'sign':
        return [
          {
            id: 'fill-in',
            label: 'Fill in this form',
            icon: 'edit_note',
            about: s.fields().length > 0 ? 'Click a field and type' : 'This PDF has no fields to fill in',
            off: s.fields().length === 0,
            run: () => this.fillIn()
          },
          tool('sign'),
          null,
          { heading: 'Make a form', id: 'h1' },
          field('text', 'Text box', 'text_fields'),
          field('checkbox', 'Tick box', 'check_box'),
          field('choice', 'List of choices', 'list_alt')
        ];
      case 'protect':
        return [
          { id: 'password', label: 'Set a password…', icon: 'key', about: 'On the copy you download', off: busy, run: () => void s.exportOtherwise('protect', [], true) },
          { id: 'flatten', label: 'Flatten…', icon: 'layers', about: 'Fix answers and mark-up in place', off: busy, run: () => void s.exportOtherwise('protect', [], false) },
          null,
          { ...tool('metadata'), badge: s.metadataIssueCount() }
        ];
      case 'view':
        return [
          view('column', 'One page across', 'article'),
          view('pairs', 'Two pages across', 'two_pager'),
          view('book', 'Two, after the cover', 'auto_stories', 'As a printed book opens')
        ];
      case 'zoom': {
        const size = (pct: number): Choice => ({ id: `zoom-${pct}`, label: `${pct}%`, on: Math.round(s.zoom() * 100) === pct, off: !s.zoomer, run: () => s.zoomer?.(pct / 100 / s.zoom()) });
        return [
          { id: 'zoom-in', label: 'Zoom in', icon: 'zoom_in', keys: 'Ctrl +', off: !s.zoomer, run: () => s.zoomer?.(1.15) },
          { id: 'zoom-out', label: 'Zoom out', icon: 'zoom_out', keys: 'Ctrl −', off: !s.zoomer, run: () => s.zoomer?.(1 / 1.15) },
          null,
          ...[50, 100, 150, 200].map(size),
          null,
          { id: 'fit-width', label: 'Fit the width', icon: 'fit_width', on: s.fit() === 'width', run: () => s.setFit('width') },
          { id: 'fit-page', label: 'Fit the whole page', icon: 'fit_page', on: s.fit() === 'page', run: () => s.setFit('page') }
        ];
      }
      default:
        return [];
    }
  }

  protected press(group: ToolGroup, event: Event): void {
    if (this.hasMenu(group.id)) return this.toggle(group.id, event);
    this.close();
    this.studio.setTool(group.tools[0].id);
  }

  protected toggle(id: GroupId, event: Event): void {
    event.preventDefault();
    event.stopPropagation();
    if (this.open() === id) return this.close();
    this.opener = event.currentTarget as HTMLElement;
    const box = this.opener.getBoundingClientRect();
    this.at.set({ x: box.left, y: box.bottom + (this.folded() ? 6 : 10) });
    this.open.set(id);
  }

  /** The ribbon can be scrolled on a narrow screen, and its button may come into view only as it is pressed. */
  protected follow(): void {
    const left = this.opener?.getBoundingClientRect().left;
    if (this.open() && left !== undefined) this.at.update((at) => ({ ...at, x: Math.max(10, left) }));
  }

  protected close(andBack = false): void {
    if (!this.open()) return;
    this.open.set(null);
    if (andBack) this.opener?.focus({ preventScroll: true });
  }

  protected pick(line: Choice): void {
    // First, so that a window this opens gives the focus back there when it closes.
    this.close(true);
    line.run();
  }

  private fillIn(): void {
    this.studio.setTool('select');
    const page = this.studio.activePageIndex();
    const fields = this.studio.fields();
    const next = fields.find((f) => f.pageIndex >= page) ?? fields[0];
    if (next.pageIndex !== page) this.studio.selectPage(next.pageIndex, Math.max(0, next.rect[1] - 40));
  }

  private fullScreen(): void {
    if (!['select', 'pan'].includes(this.studio.activeTool())) this.studio.setTool('select');
    this.studio.fullScreen.set(true);
  }

  protected fold(): void {
    this.close();
    this.folded.update((f) => !f);
    try {
      localStorage.setItem(KEY, this.folded() ? 'folded' : 'whole');
    } catch {
      /* For this window only. */
    }
  }

  protected onPointerDown(event: Event): void {
    const target = event.target as Element;
    if (this.open() && !target.closest('#ribbon-menu') && !(this.host.contains(target) && target.closest('[aria-haspopup]'))) this.close();
  }

  protected onKey(event: KeyboardEvent): void {
    if ((event.ctrlKey || event.metaKey) && event.key === 'F1') {
      event.preventDefault();
      this.fold();
    } else if (event.key === 'Escape') {
      this.close(true);
    }
  }

  protected onMenuKey(event: KeyboardEvent): void {
    const lines = [...this.menuBox()!.nativeElement.querySelectorAll<HTMLElement>('button:not(:disabled)')];
    const at = lines.indexOf(document.activeElement as HTMLElement);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: lines.length - 1 }[event.key];
    if (to !== undefined) lines.at(to % lines.length)?.focus();
    else if (event.key === 'Escape') this.close(true);
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') this.beside(event.key === 'ArrowRight' ? 1 : -1);
    else if (event.key === 'Tab') return this.close(true);
    else if (event.key === 'Enter' || event.key === ' ') return event.stopPropagation();
    // Ctrl and a letter still reach the rest of the app.
    else return;
    event.preventDefault();
    event.stopPropagation();
  }

  /** Opens the menu next along. */
  private beside(by: 1 | -1): void {
    const buttons = [...this.host.querySelectorAll<HTMLElement>('nav [aria-haspopup]')];
    const next = buttons[(buttons.indexOf(this.opener!) + by + buttons.length) % buttons.length];
    next.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    next.click();
  }
}

function readFolded(): boolean {
  try {
    return localStorage.getItem(KEY) === 'folded';
  } catch {
    return false;
  }
}
