// Честное покрытие просмотра серии для автоматического прогресса.
//
// Серия засчитывается не по позиции playhead, а по объединению реально
// проигранных интервалов: перемотка с 0% на 90% не создаёт покрытие,
// повтор одного короткого отрезка не накручивает процент, а пауза и
// скорость воспроизведения учитываются через монотонное время вызова.

export const PLAYER_PROGRESS_THRESHOLD = 0.85;

type Interval = { start: number; end: number };

export class WatchCoverage {
  private intervals: Interval[] = [];
  private lastTime: number | null = null;
  private lastWallMs: number | null = null;

  /** Восстановленная позиция означает ранее просмотренное начало серии. */
  seed(seconds: number): void {
    if (!Number.isFinite(seconds) || seconds <= 0) return;
    this.add(0, seconds);
    this.lastTime = seconds;
    this.lastWallMs = null;
  }

  reset(): void {
    this.intervals = [];
    this.lastTime = null;
    this.lastWallMs = null;
  }

  /**
   * Один сэмпл timeupdate. Интервал засчитывается только если движение
   * playhead согласуется с прошедшим реальным временем и скоростью:
   * скачок перемотки больше допустимого просто переставляет точку отсчёта.
   */
  sample(time: number, wallMs: number, rate: number, playing: boolean): void {
    if (!Number.isFinite(time) || time < 0 || !Number.isFinite(wallMs)) return;
    if (this.lastTime == null || this.lastWallMs == null || !playing) {
      this.lastTime = time;
      this.lastWallMs = wallMs;
      return;
    }
    const mediaDelta = time - this.lastTime;
    const wallDelta = Math.max(0, (wallMs - this.lastWallMs) / 1000);
    const safeRate = Number.isFinite(rate) && rate > 0 ? rate : 1;
    // Допуск на дрожание timeupdate и смену качества, но не на перемотку.
    const maxDelta = wallDelta * safeRate * 1.5 + 0.75;
    if (mediaDelta > 0 && mediaDelta <= maxDelta) {
      this.add(this.lastTime, time);
    }
    this.lastTime = time;
    this.lastWallMs = wallMs;
  }

  /**
   * Пропуск опенинга/эндинга кнопкой или автопропуском: сегмент засчитывается
   * в покрытие. Иначе у коротких серий опенинг+эндинг съедают больше 15%
   * длительности и порог 85% недостижим даже при просмотре всего остального.
   * Ручная перемотка контента по-прежнему покрытия не создаёт (seek).
   */
  skipSegment(start: number, end: number, wallMs: number): void {
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return;
    this.add(Math.max(0, start), end);
    this.lastTime = end;
    this.lastWallMs = Number.isFinite(wallMs) ? wallMs : null;
  }

  /** Ручная перемотка: пропущенное покрытие не создаёт. */
  seek(time: number, wallMs: number): void {
    if (!Number.isFinite(time) || time < 0) return;
    this.lastTime = time;
    this.lastWallMs = Number.isFinite(wallMs) ? wallMs : null;
  }

  ratio(duration: number): number {
    if (!Number.isFinite(duration) || duration <= 0) return 0;
    let covered = 0;
    for (const interval of this.intervals) {
      covered += Math.max(0, Math.min(interval.end, duration) - Math.max(0, interval.start));
    }
    return Math.min(1, covered / duration);
  }

  reached(duration: number): boolean {
    return this.ratio(duration) >= PLAYER_PROGRESS_THRESHOLD;
  }

  private add(start: number, end: number): void {
    if (!(end > start)) return;
    this.intervals.push({ start, end });
    this.intervals.sort((a, b) => a.start - b.start);
    const merged: Interval[] = [];
    for (const interval of this.intervals) {
      const last = merged[merged.length - 1];
      if (last && interval.start <= last.end) {
        last.end = Math.max(last.end, interval.end);
      } else {
        merged.push({ ...interval });
      }
    }
    this.intervals = merged;
  }
}
