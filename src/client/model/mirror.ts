/**
 * dsh-workflow-lite — 「下载镜像」设置在下拉里是哪一项、选了之后草稿里写什么；没连通时测速结果推荐哪个。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/mirror
 */

import { MIRROR_PRESETS, mirrorChoices } from '../../shared/remoteLink.ts'
import type { MirrorProbe } from '../../shared/wire/remote.ts'

/** 「下载镜像」在下拉里是哪一项：不用、某个预设，或自定义。 */
export type MirrorPick = 'off' | 'custom' | (typeof MIRROR_PRESETS)[number]['value']

export function mirrorPick(value: string): MirrorPick {
  if (value === '') return 'off'
  const preset = MIRROR_PRESETS.find((item) => item.value === value)
  return preset === undefined ? 'custom' : preset.value
}

/** 选了下拉里的一项后草稿里写什么（自定义先留着原来的自定义地址，没有就空着等人填）。 */
export function mirrorValue(pick: MirrorPick, previous: string): string {
  if (pick === 'off') return ''
  if (pick === 'custom') return mirrorPick(previous) === 'custom' ? previous : 'https://'
  return pick
}

/** 测速结果里最快的那个通的镜像（推荐它）；都不通给 `null`。 */
export function fastestMirror(probes: readonly MirrorProbe[]): string | null {
  let best: MirrorProbe | null = null
  for (const probe of probes) {
    if (probe.ms === null) continue
    if (best === null || probe.ms < (best.ms ?? Number.POSITIVE_INFINITY)) best = probe
  }
  return best?.mirror ?? null
}

/** 毫秒换成「1.2」这样的秒数（一位小数，最少 0.1）。 */
export function secondsText(ms: number): string {
  return Math.max(0.1, ms / 1000).toFixed(1)
}

/** 这个地址能不能给镜像建议（GitHub 的地址才有镜像可换）。 */
export function canSuggestMirror(url: string | null | undefined): url is string {
  return url != null && mirrorChoices(url).length > 0
}
