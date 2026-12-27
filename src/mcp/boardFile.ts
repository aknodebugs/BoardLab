// Platinendatei samt dem, was daneben liegt und dazugehört (nur Hauptprozess und MCP – braucht das Dateisystem).
import { readFileSync, statSync } from 'node:fs'
import { readFile, stat } from 'node:fs/promises'
import { basename } from 'node:path'
import { eagleSchematicOf, importBoard, kicadProjectOf, kicadRulesOf } from '../core/importBoard'
import type { Board } from '../core/model'
import { eprj3Board } from './eprj3'

/** größer ist keine Projektdatei von KiCad */
const SIDE_MAX = 20e6
/** Dieselbe Grenze wie bei den Werkzeugen (files.ts): Mehr kann keine Platine sein, und Node liest höchstens 2 GB am Stück */
const BOARD_MAX = 400e6
const fits = (path: string, size: number) => { if (size > BOARD_MAX) throw new Error(`„${basename(path)}" ist mit ${Math.round(size / 1e6)} MB zu groß (Grenze ${BOARD_MAX / 1e6} MB). Eine Platinendatei ist das vermutlich nicht.`) }
const plain = (t: string) => t.replace(/^\uFEFF/, '')

/** project, rules: Inhalt der .kicad_pro und .kicad_dru neben einer KiCad-Platine; schematic: die .sch neben einer EAGLE-Platine */
export interface BoardFile { name: string; path: string; bytes: Uint8Array; project?: string; rules?: string; schematic?: string }

/** .eprj3 (EasyEDA-Pro-Ordnerprojekt): Platine aus dem Unterordner pcb, Name und Pfad bleiben die der .eprj3.
 *  .kicad_pcb: dazu die Projektdatei gleichen Namens, denn dort stehen Entwurfsregeln und Netzklassen, und die eigenen Regeln. */
export async function readBoardFile(path: string): Promise<BoardFile> {
  fits(path, (await stat(path)).size)
  const bytes = eprj3Board(path)?.bytes ?? new Uint8Array(await readFile(path))
  const near = async (p: string) => { if (p) try { if ((await stat(p)).size < SIDE_MAX) return plain(await readFile(p, 'utf8')) } catch { /* liegt nicht daneben */ } return undefined }
  const project = await near(kicadProjectOf(path)), rules = await near(kicadRulesOf(path)), schematic = await near(eagleSchematicOf(path))
  return { name: basename(path), path, bytes, ...(project ? { project } : {}), ...(rules ? { rules } : {}), ...(schematic ? { schematic } : {}) }
}

/** Platine über ihren Pfad laden. board: welche, wenn die Datei mehrere enthält (siehe SideFiles.board) – ohne diese
 *  Angabe meldet BoardChoice bei einem Zip-Archiv, welche darin liegen. */
export function loadBoardFile(path: string, board?: string): Board {
  fits(path, statSync(path).size)
  const near = (p: string) => { if (p) try { if (statSync(p).size < SIDE_MAX) return plain(readFileSync(p, 'utf8')) } catch { /* liegt nicht daneben */ } return undefined }
  const project = near(kicadProjectOf(path)), rules = near(kicadRulesOf(path)), schematic = near(eagleSchematicOf(path))
  return importBoard(basename(path), eprj3Board(path)?.bytes ?? new Uint8Array(readFileSync(path)), { project, ...(rules ? { rules } : {}), ...(schematic ? { schematic } : {}), ...(board !== undefined ? { board } : {}) })
}
