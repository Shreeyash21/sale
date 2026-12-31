import {
  ChangeDetectionStrategy,
  Component,
  DestroyRef,
  ElementRef,
  PLATFORM_ID,
  effect,
  inject,
  input,
  viewChild,
} from '@angular/core';
import { isPlatformBrowser } from '@angular/common';
import {
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  DoughnutController,
  ArcElement,
  Legend,
  LinearScale,
  LineController,
  LineElement,
  PointElement,
  Tooltip,
} from 'chart.js';

Chart.register(
  BarController,
  BarElement,
  DoughnutController,
  ArcElement,
  LineController,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend
);

@Component({
  selector: 'app-chart-canvas',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="relative w-full" [style.height.px]="height()">
      <canvas #canvasEl [attr.aria-label]="ariaLabel()" role="img"></canvas>
    </div>
  `,
})
export class ChartCanvasComponent {
  private readonly platformId = inject(PLATFORM_ID);
  private readonly destroyRef = inject(DestroyRef);

  readonly config = input.required<ChartConfiguration>();
  readonly height = input<number>(260);
  readonly ariaLabel = input<string>('Analytics chart');

  private readonly canvasRef = viewChild<ElementRef<HTMLCanvasElement>>('canvasEl');
  private chartInstance: Chart | null = null;

  constructor() {
    effect(() => {
      const cfg = this.config();
      const canvas = this.canvasRef()?.nativeElement;
      if (!isPlatformBrowser(this.platformId) || !canvas) return;

      if (this.chartInstance) {
        this.chartInstance.destroy();
        this.chartInstance = null;
      }
      this.chartInstance = new Chart(canvas, cfg);
    });

    this.destroyRef.onDestroy(() => {
      this.chartInstance?.destroy();
      this.chartInstance = null;
    });
  }
}
