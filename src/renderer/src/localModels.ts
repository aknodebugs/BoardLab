// Lokale Modelle: Dasselbe Modell kann auf zwei Servern liegen (Ollama, eigene Adresse …) – Auswahl und Lernstand gehören darum
// immer zu „server:modell", nie zum bloßen Namen.
import type { ChatStatus, SetupProgress, WissenState } from './platform'

type Learned = WissenState['learned']
/** „local:ollama:qwen3:8b" → „ollama:qwen3:8b" */
export const localKey = (choice: string) => choice.startsWith('local:') ? choice.slice(6) : ''
export const localName = (choice: string) => localKey(choice).split(':').slice(1).join(':')
/**
 * Lernstand dieses Modells auf diesem Server. Unter dem bloßen Namen steht entweder ein Stand aus einer älteren Fassung (gilt)
 * oder der jüngste irgendeines Servers (gilt hier nicht).
 */
export function learnedOf(all: Learned | undefined, choice: string): Learned[string] | undefined {
  const key = localKey(choice), name = localName(choice)
  if (!all || !name) return undefined
  if (all[key]) return all[key]
  const old = all[name]
  return old && !Object.entries(all).some(([k, s]) => k !== name && s.model === name && s.at === old.at) ? old : undefined
}
/** Nach dem Einrichten: der Server, der das Modell wirklich anbietet. Läuft Ollama unter eigener Adresse, heißt er „custom". */
export function setupChoice(model: string, servers: ChatStatus['local']): string {
  const has = (servers ?? []).filter(s => s.models.some(m => m.name === model || m.name === model + ':latest'))
  const s = has.find(x => x.id === 'ollama') ?? has.find(x => x.id === 'custom') ?? has[0]
  return s ? `local:${s.id}:${s.models.find(m => m.name === model)?.name ?? model + ':latest'}` : `local:ollama:${model}`
}
export type SetupStep = SetupProgress['step']
/** Der letzte wirkliche Schritt: „Fehler" sagt nicht, woran es lag – den Schritt davor merken und markieren. */
export const stepBefore = (at: SetupStep, next: SetupStep): SetupStep => next === 'error' || next === 'done' ? at : next === 'verify' ? 'install' : next
/** Zustand eines Schritts in der Anzeige */
export function stepState(steps: readonly SetupStep[], s: SetupStep, at: SetupStep, now: SetupStep | undefined, failed: boolean): '' | 'ok' | 'run' | 'bad' {
  const i = steps.indexOf(s), cur = steps.indexOf(at)
  if (now === 'done' && !failed) return 'ok'
  return cur > i ? 'ok' : cur === i ? (failed ? 'bad' : 'run') : ''
}
