/**
 * dsh-workflow-lite — 导入预览里「导入成」那几行和「包里的版本」怎么画：按选的方式（另存 / 并入）和选法
 * （只要最新 / 全部）算出导入后那张工作流的版本——已有哪几版、新加哪几版、哪几版和已有的一样跳过、
 * 导入后的内容落在哪一点上，和一句概况。纯函数，不碰 RPC。
 *
 * 并入时怎么落照主机预览里的试排（`preview.merge`）；并入前当场存的那一版（`saved`）接在已有的后面。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/importPlan
 */

import {
  type PackImportPreview,
  type PackVersionMeta,
  type PackVersionPick,
  pickVersions,
} from '../../shared/pack.ts'
import type { LocaleKey, T } from '../i18n.ts'

/** 小时间线上的一点：版本号和说明（悬停看）。 */
export interface TrackVersion {
  n: number
  note: string
}

/** 一张工作流导入后的版本：已有的（灰）在前，新加的（蓝）在后；`content` 是导入后的内容那一点。 */
export interface ImportTrack {
  old: TrackVersion[]
  added: TrackVersion[]
  /** 哪一侧的第几个（从 0 数）；`null` = 这张不动（另存时原来那张）。 */
  content: { side: 'old' | 'added'; index: number } | null
}

export interface ImportPlanView {
  /** 这种选法导入包里的哪几版（包里的编号，旧的在前）。 */
  picked: number[]
  /** 并入时和已有内容一样、跳过的（包里的编号）。 */
  duplicates: number[]
  /** 没选上、不导入的版本数。 */
  left: number
  /** 导入后那张：另存是新的那张，并入是同名那张。 */
  track: ImportTrack
  /** 另存且重名时，原来那张（不动）。 */
  kept: ImportTrack | null
  /** 真正写下的版本数（并入时不算跳过的）。 */
  writes: number
  /** 导入后的内容：包里的哪一版；`same` = 并入时和本机已有的一版一样（不新加）。 */
  content: { n: number; note: string; same: boolean }
}

export interface ImportPlanChoice {
  mode: 'new' | 'merge'
  versions: PackVersionPick
}

const meta = (version: PackVersionMeta): TrackVersion => ({ n: version.n, note: version.note })

/** 导入后的版本怎么摆。`saved` 是并入前当场存的那一版（没存是 `null`）。 */
export function importPlan(
  preview: PackImportPreview,
  choice: ImportPlanChoice,
  saved: TrackVersion | null,
): ImportPlanView {
  const picked = pickVersions(preview.versions, preview.current, choice.versions)
  const left = preview.versions.length - picked.length
  const currentMeta = preview.versions.find((version) => version.n === preview.current)
  const existing = [...(preview.merge?.existing ?? []), ...(saved === null ? [] : [saved])]
  const contentNote = currentMeta?.note ?? ''

  if (choice.mode === 'new') {
    const added = picked.map(meta)
    return {
      picked: picked.map((version) => version.n),
      duplicates: [],
      left,
      track: {
        old: [],
        added,
        content: { side: 'added', index: added.findIndex((v) => v.n === preview.current) },
      },
      kept: preview.exists ? { old: existing, added: [], content: null } : null,
      writes: added.length,
      content: { n: preview.current, note: contentNote, same: false },
    }
  }

  const plan = preview.merge?.plans[choice.versions]
  const duplicates = plan?.duplicates ?? []
  const added = picked.filter((version) => !duplicates.includes(version.n)).map(meta)
  const same = duplicates.includes(preview.current)
  const landedOn = plan?.placed.find((place) => place.from === preview.current)?.to
  const content: ImportTrack['content'] = same
    ? { side: 'old', index: existing.findIndex((version) => version.n === landedOn) }
    : { side: 'added', index: added.findIndex((version) => version.n === preview.current) }
  return {
    picked: picked.map((version) => version.n),
    duplicates,
    left,
    track: { old: existing, added, content: content.index < 0 ? null : content },
    kept: null,
    writes: added.length,
    content: { n: preview.current, note: contentNote, same },
  }
}

/** 一段小时间线里的一项：一个点（`index` 是它在这一段里的位置），或中间折起来的几个（从第 `from` 个起）。 */
export type TrackItem<V> = { item: V; index: number } | { gap: number; from: number }

/**
 * 点多了折起来：不超过 `max` 个全画；多了留开头 `head` 个、结尾 `tail` 个，中间折成一项（记着折了几个）。
 * `keep` 是非露不可的那一点（导入后的内容）：它要是落在折起来的那段里，就让出结尾的一个位置给它，
 * 它两边各自折起来。
 */
export function foldTrack<V>(
  items: readonly V[],
  max: number,
  head: number,
  tail: number,
  keep = -1,
): TrackItem<V>[] {
  const all = items.map((item, index) => ({ item, index }))
  if (items.length <= max) return all
  const folded = (index: number, end: number): boolean =>
    index >= head && index < items.length - end
  const end = keep >= 0 && folded(keep, tail) ? tail - 1 : tail
  const out: TrackItem<V>[] = []
  let gap = 0
  for (const entry of all) {
    if (folded(entry.index, end) && entry.index !== keep) {
      gap += 1
      continue
    }
    if (gap > 0) out.push({ gap, from: entry.index - gap })
    gap = 0
    out.push(entry)
  }
  if (gap > 0) out.push({ gap, from: items.length - gap })
  return out
}

/** 包里的当前版本是不是最新的那版（不是时「只要最新」得叫「只要当前」）。 */
export function currentIsNewest(preview: PackImportPreview): boolean {
  return preview.current === Math.max(...preview.versions.map((version) => version.n))
}

/** 「包里的版本」列表的一行。 */
export interface VersionRow extends PackVersionMeta {
  current: boolean
  /** 并入时和已有的一样、跳过。 */
  skipped: boolean
  /** 这会儿列出来（选上了、没折起来）。 */
  shown: boolean
}

/** 版本多于这么多就折起来。 */
const ROWS_MAX = 5
/** 折起来时露出最近几版。 */
const ROWS_SHOWN = 4

/**
 * 「包里的版本」列表：包里每一版都在（新的在上），`shown` 说这会儿列不列——换选法时没列的那几行收起来、
 * 列出来的展开，不是一下子没了。只要最新时只列当前那一版；全部导入且多于 5 版时（没展开）只列最近 4 版，
 * 其余折成一行：折了几版、其中几版跳过。
 */
export function versionRows(
  preview: PackImportPreview,
  plan: ImportPlanView,
  expanded: boolean,
): { rows: VersionRow[]; rest: { count: number; skipped: number } | null } {
  const picked = [...preview.versions]
    .filter((version) => plan.picked.includes(version.n))
    .reverse()
  const fold = !expanded && picked.length > ROWS_MAX
  const listed = new Set((fold ? picked.slice(0, ROWS_SHOWN) : picked).map((version) => version.n))
  const rows = [...preview.versions].reverse().map((version) => ({
    ...version,
    current: version.n === preview.current,
    skipped: plan.duplicates.includes(version.n),
    shown: listed.has(version.n),
  }))
  if (!fold) return { rows, rest: null }
  const rest = picked.slice(ROWS_SHOWN)
  return {
    rows,
    rest: {
      count: rest.length,
      skipped: rest.filter((version) => plan.duplicates.includes(version.n)).length,
    },
  }
}

/** 并入时那一句：新加几版、跳过几版、几版不导入；内容换成哪一版。 */
export function mergeSentence(t: T, plan: ImportPlanView): string {
  const parts = [
    plan.writes > 0
      ? t('pack.plan.add').replace('{n}', String(plan.writes))
      : t('pack.plan.addNone'),
  ]
  if (plan.duplicates.length > 0) {
    parts.push(t('pack.plan.dup').replace('{n}', String(plan.duplicates.length)))
  }
  if (plan.left > 0) parts.push(t('pack.plan.left').replace('{n}', String(plan.left)))
  const note = plan.content.note === '' ? `v${plan.content.n}` : plan.content.note
  const key: LocaleKey = plan.content.same ? 'pack.plan.contentSame' : 'pack.plan.content'
  return `${parts.join(t('pack.plan.and'))}${t('pack.plan.then')}${t(key).replace('{note}', note)}`
}
