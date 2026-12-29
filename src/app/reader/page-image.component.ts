import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, effect, inject, input, signal } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { PageLoader } from './page-loader.service';

/** A picture of a page as the document now stands, drawn only while it is on screen. */
@Component({
  selector: 'vl-page-image',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'block' },
  template: `
    @if (url(); as src) {
      <img [src]="src" [alt]="'Page ' + (pageIndex() + 1)" class="block h-full w-full object-contain" draggable="false" />
    } @else {
      <span class="flex h-full w-full items-center justify-center text-xs text-slate-400">
        {{ failed() ? 'This page could not be drawn' : pageIndex() + 1 }}
      </span>
    }
  `
})
export class PageImageComponent {
  readonly pageIndex = input.required<number>();
  readonly scale = input.required<number>();
  /** Drawn before the others that are waiting: the page being read, ahead of the thumbnails. */
  readonly urgent = input(false);

  protected readonly url = signal<string | null>(null);
  protected readonly failed = signal(false);
  private readonly onScreen = signal(false);
  private shown = '';
  private shownPage = '';

  constructor() {
    const studio = inject(PdfStudioService);
    const loader = inject(PageLoader);
    const observer = new IntersectionObserver((entries) => this.onScreen.set(entries[entries.length - 1].isIntersecting), {
      rootMargin: '200px'
    });
    observer.observe(inject<ElementRef<HTMLElement>>(ElementRef).nativeElement);
    inject(DestroyRef).onDestroy(() => {
      observer.disconnect();
      this.show(null);
    });

    effect((onCleanup) => {
      const pageIndex = this.pageIndex();
      const scale = this.scale();
      const version = studio.version();
      const page = `${studio.layoutVersion()}:${pageIndex}`;
      const wanted = `${version}:${page}:${scale}`;
      const visible = this.onScreen();
      // The old picture stays until the new one is drawn, unless it is of another page.
      if (page !== this.shownPage) this.show(null);
      this.shownPage = page;
      if (!visible || wanted === this.shown) return;
      onCleanup(
        loader.load<{ png: Uint8Array<ArrayBuffer> }>({ type: 'renderPage', pageIndex, scale }, this.urgent(), (result) => {
          this.failed.set(!result);
          this.show(result ? URL.createObjectURL(new Blob([result.png], { type: 'image/png' })) : null);
          this.shown = result ? wanted : '';
        })
      );
    });
  }

  private show(url: string | null): void {
    const old = this.url();
    if (old) URL.revokeObjectURL(old);
    this.url.set(url);
    this.shown = '';
  }
}
