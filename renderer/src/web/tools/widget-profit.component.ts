import { ChangeDetectionStrategy, Component } from '@angular/core';
import { TPipe } from '../i18n/i18n';
import type { WidgetKind } from '../background/models';
import { IconComponent } from '../ui/icon.component';
import { WidgetBase } from './widget-base';

// Mini HUD of the profit session: only shows what the main window sends (no reading of the game or the screen).
@Component({
  selector: 'app-widget-profit',
  imports: [TPipe, IconComponent],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (snap()?.profit; as p) {
      <div class="card" [class.dragging]="dragging()">
        <div class="head">
          <app-icon name="coins" [size]="17" [stroke]="2" />
          <span class="title">{{ p.name || ('widget.profit' | t) }}</span>
          <button class="grip" [title]="'widget.drag' | t" (pointerdown)="dragStart($event)" (pointerup)="dragEnd($event)" (pointercancel)="dragEnd($event)">
            <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
              @for (d of dots; track $index) {
                <circle [attr.cx]="d[0]" [attr.cy]="d[1]" r="1.1" />
              }
            </svg>
          </button>
          <button class="x close" [title]="'widget.close' | t" (click)="cmd({ type: 'profit-close' })">×</button>
        </div>
        <div class="pstats">
          <div><span>{{ 'profit.time' | t }}</span><b>{{ p.time }}</b></div>
          <div><span>{{ 'profit.maps' | t }}</span><b>{{ p.maps }}</b></div>
          <div><span>{{ 'profit.mapsHour' | t }}</span><b>{{ p.mapsHour }}</b></div>
        </div>
        <div class="pmoney" [class.neg]="p.neg">
          <div><span>{{ 'profit.profit' | t }}</span><b>{{ p.profit }}</b></div>
          <div><span>{{ 'profit.perHour' | t }}</span><b>{{ p.perHour }}</b></div>
        </div>
      </div>
    }
  `,
  styleUrl: './widgets.scss',
})
export class WidgetProfitComponent extends WidgetBase {
  protected readonly dots = [[2, 2], [6, 2], [10, 2], [2, 6], [6, 6], [10, 6], [2, 10], [6, 10], [10, 10]];
  protected readonly kind: WidgetKind = 'profit';
}
