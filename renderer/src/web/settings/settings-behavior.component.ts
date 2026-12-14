import { ChangeDetectionStrategy, Component, inject, signal } from '@angular/core';
import { bridge } from '../background/bridge';
import { TPipe } from '../i18n/i18n';
import { SettingsState } from './settings.state';

@Component({
  selector: 'app-settings-behavior',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { style: 'display: contents' },
  templateUrl: './settings-behavior.component.html',
  styleUrl: './settings-sections.scss',
})
export class SettingsBehaviorComponent {
  protected readonly state = inject(SettingsState);

  protected readonly exportNote = signal('');

  protected readonly exportDone = signal('');
  protected readonly exportFailed = signal(false);

  protected async exportData(): Promise<void> {
    this.exportNote.set(this.state.c().window.debugItems ? '' : 'set.export.warn');
    this.exportDone.set('');
    this.exportFailed.set(false);
    try {
      this.exportDone.set(await bridge.files.exportCharacterData());
    } catch {
      this.exportFailed.set(true);
    }
  }

  protected openItemLog(): void {
    void bridge.files.openItemLog();
  }
}
