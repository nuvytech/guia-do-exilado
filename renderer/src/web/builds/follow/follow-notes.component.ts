import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { bridge } from '../../background/bridge';
import { I18n, TPipe } from '../../i18n/i18n';

// Plain text only (never HTML): blank lines split the notes into blocks, single line breaks stay.
// With the interface in Portuguese the notes are translated by the main process (gem names kept); the original is one click away.
@Component({
  selector: 'app-follow-notes',
  imports: [TPipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="bx-h">
      <h3>{{ heading() }}</h3>
      @if (source()) {
        <span>{{ source() }}</span>
      }
      @if (translated()) {
        <button type="button" class="swap" (click)="showOriginal.set(!showOriginal())">
          {{ (showOriginal() ? 'follow.notes.translation' : 'follow.notes.original') | t }}
        </button>
      }
    </div>
    @for (p of blocks(); track $index) {
      <p class="note">{{ p }}</p>
    }
  `,
  styleUrls: ['./follow-box.scss'],
  styles: `
    .note {
      margin: 0;
      padding: 4px 10px;
      border-left: 2px solid var(--copper-dim);
      border-radius: 0 6px 6px 0;
      background: rgba(201, 138, 82, 0.05);
      color: var(--text-2);
      font-size: var(--fs-sm);
      line-height: 1.5;
      white-space: pre-line;
      overflow-wrap: anywhere;
      & + & {
        margin-top: var(--space-sm);
      }
    }
    .swap {
      margin-left: auto;
      padding: 0;
      border: 0;
      background: none;
      color: var(--text-3, var(--text-2));
      font-size: var(--fs-xs, var(--fs-sm));
      text-decoration: underline;
      cursor: pointer;
      &:hover {
        color: var(--text-2);
      }
    }
  `,
})
export class FollowNotesComponent {
  private readonly i18n = inject(I18n);
  readonly text = input.required<string>();
  readonly heading = input('');
  readonly source = input('');
  // Names kept in English when the notes are translated (the build's gems).
  readonly terms = input<string[]>([]);

  protected readonly translated = signal<string | null>(null);
  protected readonly showOriginal = signal(false);
  // A new array with the same names (the build was saved again) must not ask again.
  private readonly termsKey = computed(() => this.terms().join('\n'));
  private requestId = 0;

  protected readonly shown = computed(() => {
    const t = this.translated();
    return t != null && !this.showOriginal() ? t : this.text();
  });
  protected readonly blocks = computed(() =>
    this.shown()
      .replace(/\r\n?/g, '\n')
      .split(/\n\s*\n/)
      .map((b) => b.trim())
      .filter(Boolean),
  );

  constructor() {
    effect(() => {
      const text = this.text();
      this.termsKey();
      const terms = untracked(this.terms);
      const pt = this.i18n.lang().startsWith('pt');
      const id = ++this.requestId;
      this.translated.set(null);
      if (!pt || !text.trim()) return;
      void bridge.follow.translateNotes(text, terms).then((res) => {
        // A newer request (text, terms or language changed) wins.
        if (id === this.requestId && res.ok) this.translated.set(res.data);
      });
    });
  }
}
