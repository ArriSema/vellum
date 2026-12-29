import { ChangeDetectionStrategy, Component, effect, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { SanitizeOptions } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon.component';

@Component({
  selector: 'vl-metadata-panel',
  standalone: true,
  imports: [FormsModule, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="flex h-full flex-col gap-3 overflow-y-auto p-4">
      <div>
        <span class="vl-eyebrow">Sanitization &amp; Privacy</span>
        <h3 class="mt-0.5 font-display text-base font-semibold text-ink">Metadata Scrubber</h3>
      </div>

      @if (studio.metadata(); as meta) {
        <!-- Detected hidden data audit summary -->
        <div class="vl-bento gap-2 rounded-2xl p-3">
          <div class="flex items-center justify-between">
            <span class="text-xs font-semibold text-ink">Hidden Data Audit</span>
            @if (studio.metadataIssueCount() === 0) {
              <span class="vl-pill bg-ok-soft text-ok">
                <vl-icon name="shield-check" [size]="12" />
                Clean
              </span>
            } @else {
              <span class="vl-pill bg-warn-soft text-warn">
                {{ studio.metadataIssueCount() }} detected
              </span>
            }
          </div>

          <div class="grid grid-cols-2 gap-1.5 text-xs">
            <div class="vl-tile flex items-center justify-between px-2.5 py-1.5">
              <span class="text-ink-soft">XMP Packet</span>
              <span class="font-mono text-[0.7rem] font-semibold" [class]="meta.hasXmp ? 'text-warn' : 'text-ok'">
                {{ meta.hasXmp ? formatBytes(meta.xmpByteLength) : 'None' }}
              </span>
            </div>
            <div class="vl-tile flex items-center justify-between px-2.5 py-1.5">
              <span class="text-ink-soft">Annotations</span>
              <span class="font-mono text-[0.7rem] font-semibold" [class]="meta.annotationCount > 0 ? 'text-warn' : 'text-ok'">
                {{ meta.annotationCount }}
              </span>
            </div>
            <div class="vl-tile flex items-center justify-between px-2.5 py-1.5">
              <span class="text-ink-soft">Attachments</span>
              <span class="font-mono text-[0.7rem] font-semibold" [class]="meta.embeddedFileCount > 0 ? 'text-warn' : 'text-ok'">
                {{ meta.embeddedFileCount }}
              </span>
            </div>
            <div class="vl-tile flex items-center justify-between px-2.5 py-1.5">
              <span class="text-ink-soft">Form / JS</span>
              <span
                class="font-mono text-[0.7rem] font-semibold"
                [class]="meta.formFieldCount > 0 || meta.hasJavaScript ? 'text-warn' : 'text-ok'"
              >
                {{ meta.formFieldCount }}{{ meta.hasJavaScript ? ' + JS' : '' }}
              </span>
            </div>
          </div>

          <button
            type="button"
            id="btn-scrub-all-metadata"
            class="vl-btn-danger mt-1 w-full py-2 text-xs"
            [disabled]="studio.busy()"
            (click)="studio.scrubAllMetadata()"
          >
            <vl-icon name="shield-check" [size]="15" />
            <span>Scrub All Selected Metadata</span>
          </button>
        </div>

        <!-- Scrubbing options -->
        <div class="flex flex-col gap-1.5 rounded-2xl border border-line/60 bg-canvas/60 p-3 text-xs">
          <span class="vl-eyebrow mb-0.5">What gets stripped</span>
          @for (opt of sanitizeCheckboxes; track opt.key) {
            <label class="flex cursor-pointer items-center justify-between py-0.5 text-ink-soft hover:text-ink">
              <span>{{ opt.label }}</span>
              <input
                type="checkbox"
                class="h-3.5 w-3.5 rounded accent-accent"
                [checked]="studio.sanitizeOptions()[opt.key]"
                (change)="toggleSanitizeOption(opt.key)"
              />
            </label>
          }
        </div>

        <!-- Editable Info Dictionary fields -->
        <form class="flex flex-col gap-2" (ngSubmit)="saveFields()">
          <span class="vl-eyebrow">Document Info Dictionary</span>
          <label class="flex flex-col gap-1 text-xs">
            <span class="text-ink-soft">Title</span>
            <input type="text" class="vl-input py-1.5 text-xs" [ngModel]="title()" (ngModelChange)="title.set($event)" name="title" placeholder="(empty)" />
          </label>
          <label class="flex flex-col gap-1 text-xs">
            <span class="text-ink-soft">Author</span>
            <input type="text" class="vl-input py-1.5 text-xs" [ngModel]="author()" (ngModelChange)="author.set($event)" name="author" placeholder="(empty)" />
          </label>
          <label class="flex flex-col gap-1 text-xs">
            <span class="text-ink-soft">Subject</span>
            <input type="text" class="vl-input py-1.5 text-xs" [ngModel]="subject()" (ngModelChange)="subject.set($event)" name="subject" placeholder="(empty)" />
          </label>
          <label class="flex flex-col gap-1 text-xs">
            <span class="text-ink-soft">Keywords</span>
            <input type="text" class="vl-input py-1.5 text-xs" [ngModel]="keywords()" (ngModelChange)="keywords.set($event)" name="keywords" placeholder="(empty)" />
          </label>
          <label class="flex flex-col gap-1 text-xs">
            <span class="text-ink-soft">Creator</span>
            <input type="text" class="vl-input py-1.5 text-xs" [ngModel]="creator()" (ngModelChange)="creator.set($event)" name="creator" placeholder="(empty)" />
          </label>
          <button type="submit" class="vl-btn-secondary mt-1 w-full py-1.5 text-xs" [disabled]="studio.busy()">
            Save Metadata Changes
          </button>
        </form>
      }
    </div>
  `
})
export class MetadataPanelComponent {
  protected readonly studio = inject(PdfStudioService);

  protected readonly title = signal('');
  protected readonly author = signal('');
  protected readonly subject = signal('');
  protected readonly keywords = signal('');
  protected readonly creator = signal('');

  protected readonly sanitizeCheckboxes: Array<{ key: keyof SanitizeOptions; label: string }> = [
    { key: 'scrubInfo', label: 'Info dictionary (Author, Title, Creator)' },
    { key: 'scrubXmp', label: 'XMP XML metadata stream' },
    { key: 'scrubAnnotations', label: 'Comments & annotations' },
    { key: 'scrubFormFields', label: 'AcroForm fields & widgets' },
    { key: 'scrubOutlines', label: 'Bookmarks / outlines' },
    { key: 'scrubEmbeddedFiles', label: 'Embedded file attachments' },
    { key: 'scrubJavaScript', label: 'Embedded JavaScript & actions' }
  ];

  constructor() {
    effect(() => {
      const m = this.studio.metadata();
      if (!m) return;
      this.title.set(m.title);
      this.author.set(m.author);
      this.subject.set(m.subject);
      this.keywords.set(m.keywords);
      this.creator.set(m.creator);
    });
  }

  protected toggleSanitizeOption(key: keyof SanitizeOptions): void {
    this.studio.sanitizeOptions.update((curr) => ({ ...curr, [key]: !curr[key] }));
  }

  protected saveFields(): void {
    void this.studio.saveMetadataFields({
      title: this.title(),
      author: this.author(),
      subject: this.subject(),
      keywords: this.keywords(),
      creator: this.creator()
    });
  }

  protected formatBytes(bytes: number): string {
    if (bytes < 1024) return `${bytes} B`;
    return `${(bytes / 1024).toFixed(1)} KB`;
  }
}
