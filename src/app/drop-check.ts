// Дроп карточки при просмотре: вызывает только плеер. Отдельный лёгкий
// модуль, чтобы проверка не жила ни в тяжёлом economy.ts (его импорт из
// плеера тянул весь магазинный клиент чанком рядом с плеером), ни в
// economy-header.ts оболочки (главный чанк в бюджете 150 KiB gzip).
import { apiRequest, getSession } from './api';
import {
  CARD_DROP_EVENT, emitEconomyChange, type DroppedCard,
} from './economy-header';

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

/**
 * Одна проверка на пару тайтл+серия за сессию страницы: сохранение позиции
 * идёт каждые несколько секунд, спамить drop-check нельзя. Ошибки молча:
 * просмотр важнее карточки. При дропе — событие для тоста в App.
 */
let checkedToken: string | undefined;
let dropChecked = new Set<string>();

export function maybeDropCheck(
  animeId: number, episode: number, options: { allowRetry?: boolean } = {},
): void {
  const token = getSession()?.sessionToken;
  if (!token || !Number.isSafeInteger(animeId) || animeId <= 0
    || !Number.isSafeInteger(episode) || episode <= 0) return;
  if (checkedToken !== token) {
    checkedToken = token;
    dropChecked = new Set<string>();
  }
  const checked = dropChecked;
  const key = `${animeId}:${episode}`;
  if (checked.has(key)) return;
  checked.add(key);
  void (async () => {
    try {
      const data = asRecord(await apiRequest('/api/economy/cards/drop-check', {
        method: 'POST', auth: true, body: { animeId, episode },
      }));
      if (data.dropped !== true) {
        if (options.allowRetry) checked.delete(key);
        return;
      }
      const rawCard = asRecord(data.card);
      const card: DroppedCard = {
        animeId: typeof rawCard.animeId === 'number' ? rawCard.animeId : animeId,
        cardNo: typeof rawCard.cardNo === 'number' ? rawCard.cardNo : null,
        name: asString(rawCard.name, 'Карточка'),
        rarity: asString(rawCard.rarity, 'common'),
      };
      emitEconomyChange();
      window.dispatchEvent(new CustomEvent<DroppedCard>(CARD_DROP_EVENT, { detail: card }));
    } catch {
      if (options.allowRetry) checked.delete(key);
      // Молча: нет backend/сессии/сети — просто нет карточки в этот раз.
      // Ключ не сбрасываем: повтор на каждом сохранении позиции — спам.
    }
  })();
}
