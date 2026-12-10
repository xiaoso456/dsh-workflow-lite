/**
 * dsh-workflow-lite — 「下载镜像」设置在下拉里是哪一项，选了之后草稿里写什么。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/mirror
 */

import { MIRROR_PRESETS } from '../../shared/remoteLink.ts'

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
