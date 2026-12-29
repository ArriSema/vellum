import { ChangeDetectionStrategy, Component, ElementRef, effect, inject, signal, viewChild } from '@angular/core';
import { PdfStudioService } from '../engine/pdf-worker.service';
import { IconComponent } from '../ui/icon/icon.component';
import { ToastService } from '../ui/toast.service';
import { Ink, pictureOf, trimmed } from './ink';

const WIDTH = 1200;
const HEIGHT = 480;

/** Where a signature is drawn, or taken from a picture. */
@Component({
  selector: 'vl-signature-dialog',
  standalone: true,
  imports: [IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <dialog #dialog class="vl-dialog" style="width: min(36rem, calc(100vw - 2rem))" aria-labelledby="sign-title" (close)="studio.signing.set(false)">
      <div class="px-6 py-5">
        <h2 id="sign-title" class="text-base font-bold">Your signature</h2>
        <p class="mb-3 mt-1 text-sm text-ink-soft">
          Draw it, or use a picture of it. It stays on this device, and is forgotten when you close this window.
        </p>
        @if (picture(); as ink) {
          <div class="flex aspect-[5/2] items-center justify-center rounded-2xl border border-line bg-white p-4">
            <img [src]="ink.url" alt="Your signature" class="max-h-full max-w-full object-contain" />
          </div>
          <label class="mt-3 flex cursor-pointer items-center gap-2 text-sm text-ink-soft">
            <input type="checkbox" class="h-4 w-4 accent-accent" [checked]="clearPaper()" (change)="setClearPaper(paperBox.checked)" #paperBox />
            Take out the paper behind it
          </label>
        } @else {
          <canvas
            #pad
            width="1200"
            height="480"
            class="block aspect-[5/2] w-full cursor-crosshair touch-none rounded-2xl border border-line bg-white"
            aria-label="Draw your signature here"
            role="img"
            (pointerdown)="start($event)"
            (pointermove)="move($event)"
            (pointerup)="last = null"
            (pointercancel)="last = null"
          ></canvas>
        }
        <div class="mt-3 flex flex-wrap items-center gap-2">
          <button type="button" class="vl-btn-secondary" (click)="file.click()">
            <vl-icon name="image" [size]="16" />
            Use a picture
          </button>
          <button type="button" class="vl-btn" [disabled]="empty() && !picture()" (click)="clear()">Start again</button>
          <input #file type="file" accept="image/png,image/jpeg,image/webp" class="hidden" (change)="choose(file)" />
        </div>
      </div>
      <footer class="flex flex-wrap justify-end gap-2 border-t border-line px-6 py-4">
        <button type="button" class="vl-btn-secondary" (click)="dialog.close()">Cancel</button>
        <button type="button" class="vl-btn-primary" [disabled]="empty() && !picture()" (click)="done()">Use signature</button>
      </footer>
    </dialog>
  `
})
export class SignatureDialogComponent {
  protected readonly studio = inject(PdfStudioService);
  private readonly toast = inject(ToastService);
  private readonly dialog = viewChild.required<ElementRef<HTMLDialogElement>>('dialog');
  private readonly pad = viewChild<ElementRef<HTMLCanvasElement>>('pad');

  protected readonly empty = signal(true);
  protected readonly picture = signal<Ink | null>(null);
  protected readonly clearPaper = signal(true);
  private source: File | null = null;
  protected last: { x: number; y: number; width: number; time: number } | null = null;

  constructor() {
    effect(() => {
      const dialog = this.dialog().nativeElement;
      if (this.studio.signing() && !dialog.open) {
        this.clear();
        dialog.showModal();
      } else if (!this.studio.signing() && dialog.open) dialog.close();
    });
  }

  protected clear(): void {
    this.picture.set(null);
    this.source = null;
    this.empty.set(true);
    this.last = null;
    this.pad()?.nativeElement.getContext('2d')!.clearRect(0, 0, WIDTH, HEIGHT);
  }

  protected start(event: PointerEvent): void {
    if (event.button !== 0) return;
    const pad = event.currentTarget as HTMLCanvasElement;
    pad.setPointerCapture(event.pointerId);
    this.last = { ...this.at(event), width: 7, time: event.timeStamp };
    this.empty.set(false);
    // A dot, for a tap.
    const pen = pad.getContext('2d')!;
    pen.fillStyle = '#14213D';
    pen.beginPath();
    pen.arc(this.last.x, this.last.y, 3.5, 0, 2 * Math.PI);
    pen.fill();
  }

  protected move(event: PointerEvent): void {
    if (!this.last) return;
    const pen = (event.currentTarget as HTMLCanvasElement).getContext('2d')!;
    pen.strokeStyle = '#14213D';
    pen.lineCap = 'round';
    const steps = event.getCoalescedEvents?.() ?? [];
    for (const step of steps.length > 0 ? steps : [event]) {
      const to = this.at(step);
      const distance = Math.hypot(to.x - this.last.x, to.y - this.last.y);
      if (distance < 1) continue;
      // Thinner when quicker, as a pen's line is.
      const speed = distance / Math.max(1, step.timeStamp - this.last.time);
      const width: number = this.last.width * 0.7 + Math.max(4, 9 - speed * 1.2) * 0.3;
      pen.lineWidth = width;
      pen.beginPath();
      pen.moveTo(this.last.x, this.last.y);
      pen.lineTo(to.x, to.y);
      pen.stroke();
      this.last = { ...to, width, time: step.timeStamp };
    }
  }

  private at(event: PointerEvent): { x: number; y: number } {
    const box = this.pad()!.nativeElement.getBoundingClientRect();
    return { x: ((event.clientX - box.left) / box.width) * WIDTH, y: ((event.clientY - box.top) / box.height) * HEIGHT };
  }

  protected choose(input: HTMLInputElement): void {
    this.source = input.files?.[0] ?? null;
    input.value = '';
    void this.readPicture();
  }

  protected setClearPaper(on: boolean): void {
    this.clearPaper.set(on);
    void this.readPicture();
  }

  private async readPicture(): Promise<void> {
    if (!this.source) return;
    try {
      const ink = await trimmed(await pictureOf(this.source, this.clearPaper()));
      if (ink) this.picture.set(ink);
      else this.toast.show('Nothing was found in that picture. Try one with darker ink.', 'danger');
    } catch {
      this.toast.show('That picture could not be opened.', 'danger');
    }
  }

  protected async done(): Promise<void> {
    const ink = this.picture() ?? (await trimmed(this.pad()!.nativeElement));
    if (!ink) return;
    this.studio.signature.set(ink);
    this.studio.setTool('sign');
    this.dialog().nativeElement.close();
  }
}
