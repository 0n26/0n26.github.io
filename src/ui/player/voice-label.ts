// Нейтральная подпись скрытой озвучки («Озвучка», «Озвучка 2» из
// displayVoiceNames): подписи вида «Озвучка: Озвучка» не строим.
export function isNeutralVoiceName(name: string): boolean {
  return /^Озвучка(?: \d+)?$/.test(name);
}
