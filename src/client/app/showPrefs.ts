/**
 * dsh-workflow-lite — 画布的编辑 / 展示模式与展示模式显示哪些类型：按工作流记在浏览器里，不写进工作流文件。
 *
 * - 模式按「模板 / 实例」分开记：模板缺省编辑，实例缺省展示；在某个工作流上切过就记住这个工作流的最后选择。
 * - 显示哪些类型、带不带步骤说明、资源组拆不拆开：同一个工作流的模板和实例共用一份；
 *   没选过是「全部」、不带说明、资源组拆开。
 *
 * @module @xiaoso/dsh-workflow-lite/client/app/showPrefs
 */

import { useCallback, useSyncExternalStore } from 'react'
import { SHOW_TYPES, type ShowPick, type ShowType } from '../model/showLayout.ts'

const KEY = 'workflow-lite.show'

export type CanvasMode = 'edit' | 'show'
/** 模板编辑还是实例视图（两边的缺省模式不同）。 */
export type ShowView = 'template' | 'run'

/** 常用组合；对不上任何一个时是「自定义」。 */
export const SHOW_PRESETS = ['flow', 'out', 'board', 'all'] as const
export type ShowPreset = (typeof SHOW_PRESETS)[number]

export const PRESET_TYPES: Record<ShowPreset, readonly ShowType[]> = {
  flow: [],
  out: ['resource', 'board'],
  board: ['board'],
  all: SHOW_TYPES,
}

const DEFAULT_PICK: ShowPick = { types: PRESET_TYPES.all, desc: false, split: true }
const DEFAULT_MODE: Record<ShowView, CanvasMode> = { template: 'edit', run: 'show' }

/** 这组类型对得上哪个常用组合；对不上是 `null`（「自定义」）。 */
export function presetOf(types: readonly ShowType[]): ShowPreset | null {
  const set = new Set(types)
  return (
    SHOW_PRESETS.find((preset) => {
      const want = PRESET_TYPES[preset]
      return want.length === set.size && want.every((type) => set.has(type))
    }) ?? null
  )
}

interface Entry {
  template?: CanvasMode
  run?: CanvasMode
  types?: ShowType[]
  desc?: boolean
  split?: boolean
}

type Store = Record<string, Entry>

let cache: Store | null = null
const listeners = new Set<() => void>()

const isMode = (value: unknown): value is CanvasMode => value === 'edit' || value === 'show'

function readEntry(raw: unknown): Entry | null {
  if (typeof raw !== 'object' || raw === null) return null
  const value = raw as Record<string, unknown>
  const entry: Entry = {}
  if (isMode(value.template)) entry.template = value.template
  if (isMode(value.run)) entry.run = value.run
  const types = value.types
  if (Array.isArray(types)) entry.types = SHOW_TYPES.filter((type) => types.includes(type))
  if (typeof value.desc === 'boolean') entry.desc = value.desc
  if (typeof value.split === 'boolean') entry.split = value.split
  return entry
}

function readStore(): Store {
  try {
    const raw = window.localStorage.getItem(KEY)
    if (raw === null) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {}
    const store: Store = {}
    for (const [name, value] of Object.entries(parsed)) {
      const entry = readEntry(value)
      if (entry !== null) store[name] = entry
    }
    return store
  } catch {
    return {}
  }
}

function getStore(): Store {
  cache ??= readStore()
  return cache
}

function update(name: string, change: (entry: Entry) => Entry): void {
  const store = getStore()
  const next = change(store[name] ?? {})
  cache = { ...store, [name]: next }
  try {
    window.localStorage.setItem(KEY, JSON.stringify(cache))
  } catch {
    // 存不下（隐私模式、配额满）：这次照样换，下次打开回到缺省。
  }
  for (const listener of [...listeners]) listener()
}

/** 这个工作流在这种视图里现在是什么模式。 */
export function readMode(name: string | null, view: ShowView): CanvasMode {
  if (name === null) return DEFAULT_MODE[view]
  return getStore()[name]?.[view] ?? DEFAULT_MODE[view]
}

export function writeMode(name: string, view: ShowView, mode: CanvasMode): void {
  if (readMode(name, view) === mode) return
  update(name, (entry) => ({ ...entry, [view]: mode }))
}

/** 这个工作流在展示模式里显示什么。 */
export function readPick(name: string | null): ShowPick {
  const entry = name === null ? undefined : getStore()[name]
  return {
    types: entry?.types ?? DEFAULT_PICK.types,
    desc: entry?.desc ?? DEFAULT_PICK.desc,
    split: entry?.split ?? DEFAULT_PICK.split,
  }
}

export function writePick(name: string, pick: ShowPick): void {
  update(name, (entry) => ({
    ...entry,
    types: [...pick.types],
    desc: pick.desc,
    split: pick.split,
  }))
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent): void => {
    if (event.key !== KEY && event.key !== null) return
    cache = readStore()
    listener()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

/** 测试用：丢掉缓存，下次从存储重新读。 */
export function resetShowPrefsCache(): void {
  cache = null
}

export interface ShowPrefs {
  mode: CanvasMode
  setMode(mode: CanvasMode): void
  pick: ShowPick
  setPick(pick: ShowPick): void
}

/** 某个工作流在某种视图里的模式与显示选择；工作流还没定（`null`）时用缺省、改了不记。 */
export function useShowPrefs(name: string | null, view: ShowView): ShowPrefs {
  const store = useSyncExternalStore(subscribe, getStore, () => ({}) as Store)
  const entry = name === null ? undefined : store[name]
  const mode = entry?.[view] ?? DEFAULT_MODE[view]
  const types = entry?.types ?? DEFAULT_PICK.types
  const desc = entry?.desc ?? DEFAULT_PICK.desc
  const split = entry?.split ?? DEFAULT_PICK.split
  const setMode = useCallback(
    (next: CanvasMode): void => {
      if (name !== null) writeMode(name, view, next)
    },
    [name, view],
  )
  const setPick = useCallback(
    (next: ShowPick): void => {
      if (name !== null) writePick(name, next)
    },
    [name],
  )
  return { mode, setMode, pick: pickOf(types, desc, split), setPick }
}

/** 同一份类型、说明、拆不拆开给出同一个对象（布局按它缓存）。 */
const pickMemo = new WeakMap<readonly ShowType[], Map<string, ShowPick>>()
function pickOf(types: readonly ShowType[], desc: boolean, split: boolean): ShowPick {
  let byFlags = pickMemo.get(types)
  if (byFlags === undefined) {
    byFlags = new Map()
    pickMemo.set(types, byFlags)
  }
  const key = `${desc}|${split}`
  let pick = byFlags.get(key)
  if (pick === undefined) {
    pick = { types, desc, split }
    byFlags.set(key, pick)
  }
  return pick
}
