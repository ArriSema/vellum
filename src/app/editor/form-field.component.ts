import { ChangeDetectionStrategy, Component, computed, inject, input, linkedSignal } from '@angular/core';
import { FormField } from '../engine/pdf-models';
import { PdfStudioService } from '../engine/pdf-worker.service';

/**
 * A form field, over its picture on the page. The words show through from the page itself; the box only comes forward
 * while it is typed in, so that what is seen is always what is in the file.
 */
@Component({
  selector: 'vl-form-field',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'absolute block', '(pointerdown)': '$event.stopPropagation()', '(click)': '$event.stopPropagation()' },
  template: `
    @switch (field().kind) {
      @case ('text') {
        @if (field().multiline) {
          <textarea
            class="vl-field resize-none"
            [class.vl-field--ahead]="ahead()"
            [attr.aria-label]="field().label"
            [title]="field().label"
            [style.font-size.px]="11 * studio.zoom()"
            [attr.maxlength]="field().maxLength || null"
            [value]="typed()"
            (input)="onType(box.value)"
            (blur)="commit()"
            #box
          ></textarea>
        } @else {
          <input
            class="vl-field"
            [class.vl-field--ahead]="ahead()"
            [type]="field().password ? 'password' : 'text'"
            autocomplete="off"
            [attr.aria-label]="field().label"
            [title]="field().label"
            [style.font-size.px]="fontSize()"
            [attr.maxlength]="field().maxLength || null"
            [value]="typed()"
            (input)="onType(box.value)"
            (keydown.enter)="box.blur()"
            (blur)="commit()"
            #box
          />
        }
      }
      @case ('choice') {
        <select
          class="vl-field cursor-pointer opacity-0 focus-visible:opacity-100"
          [attr.aria-label]="field().label"
          [title]="field().label"
          (change)="studio.fillField(field(), list.value)"
          #list
        >
          @if (unlisted()) {
            <option [value]="field().value" selected>{{ field().value }}</option>
          }
          @for (option of field().options; track $index) {
            <option [value]="option.value" [selected]="option.value === field().value">{{ option.label }}</option>
          }
        </select>
      }
      @default {
        <button
          type="button"
          class="vl-field cursor-pointer"
          [attr.role]="field().kind"
          [attr.aria-checked]="field().checked"
          [attr.aria-label]="field().label"
          [title]="field().label"
          (click)="toggle()"
        ></button>
      }
    }
  `
})
export class FormFieldComponent {
  readonly field = input.required<FormField>();
  protected readonly studio = inject(PdfStudioService);

  private readonly saved = computed(() => this.field().value);
  /** Begins again only when the value in the file does, and not when some other field has been saved meanwhile. */
  protected readonly typed = linkedSignal(() => this.saved());
  protected readonly ahead = computed(() => this.typed() !== this.field().value);
  protected readonly unlisted = computed(() => !this.field().options.some((o) => o.value === this.field().value));
  protected readonly fontSize = computed(() => {
    const [, y0, , y1] = this.field().rect;
    return Math.min(12, (y1 - y0) * 0.65) * this.studio.zoom();
  });

  protected onType(value: string): void {
    this.typed.set(value);
    this.studio.typing.set(this.ahead());
  }

  protected commit(): void {
    this.studio.typing.set(false);
    if (this.ahead()) void this.studio.fillField(this.field(), this.typed());
  }

  protected toggle(): void {
    // A radio button is let go of by choosing another.
    if (this.field().kind === 'radio' && this.field().checked) return;
    void this.studio.fillField(this.field(), !this.field().checked);
  }
}
