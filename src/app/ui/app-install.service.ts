import { Injectable, inject, signal } from '@angular/core';
import { SwUpdate } from '@angular/service-worker';
import { PdfStudioService } from '../engine/pdf-worker.service';

interface InstallPrompt extends Event {
  prompt(): Promise<unknown>;
}

/** Installing Vellum as an app of its own, and moving to a new version of it. */
@Injectable({ providedIn: 'root' })
export class AppInstallService {
  private readonly studio = inject(PdfStudioService);
  /** The browser's offer to install, where it makes one. */
  readonly offer = signal<InstallPrompt | null>(null);

  constructor() {
    window.addEventListener('beforeinstallprompt', (event) => {
      event.preventDefault();
      this.offer.set(event as InstallPrompt);
    });
    window.addEventListener('appinstalled', () => this.offer.set(null));
    const updates = inject(SwUpdate);
    if (!updates.isEnabled) return;
    updates.versionUpdates.subscribe((event) => {
      // Never under someone's work: a window with a document open moves to the new version when next opened.
      if (event.type === 'VERSION_READY' && !this.studio.hasDocument() && !this.studio.busy() && !this.studio.locked()) location.reload();
    });
  }

  async install(): Promise<void> {
    await this.offer()?.prompt();
    this.offer.set(null);
  }
}
