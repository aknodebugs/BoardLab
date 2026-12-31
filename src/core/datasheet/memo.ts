// Zwischenspeicher für Rechnungen, in die Bauteildaten eingehen: Kommt ein Datenblatt dazu oder geht eins weg, gilt nichts Gemerktes mehr.
import { sheetsVersion } from './facts'

export class DataMemo<K extends object, V> {
  private m = new WeakMap<K, V>(); private at = -1
  private map() { const v = sheetsVersion(); if (v !== this.at) { this.m = new WeakMap(); this.at = v } return this.m }
  get(k: K): V | undefined { return this.map().get(k) }
  set(k: K, v: V): this { this.map().set(k, v); return this }
}
