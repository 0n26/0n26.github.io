// Подпись озвучки без названия («Озвучка без названия» из
// displayVoiceNames) и прежние нейтральные подписи: фразы вида
// «Озвучка: Озвучка без названия» не строим.
export function isNeutralVoiceName(name: string): boolean {
  return /^Озвучка(?: \d+| без названия)?$/.test(name);
}
