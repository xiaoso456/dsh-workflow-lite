/**
 * dsh-workflow-lite — 展示区读内容的环境：从哪读（实例或「上次执行」）、卡片上留给状态与时间线的位置。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/display/displayEnv
 */

import { createContext } from 'react'
import type { ResourceItem } from '../../../shared/types.ts'
import type { RunLatestOutput } from '../../../shared/wire/run.ts'
import { type DisplayStat, displayKey } from '../../app/useDisplayStats.ts'
import type { T } from '../../i18n.ts'
import type { WorkflowLiteRpc } from '../../rpc.ts'

/** 展示区从哪读：实例视图给出实例与每项的样子；模板里是 `null`（文件还没生成）。 */
export interface DisplayEnv {
  t: T
  run: {
    rpc: WorkflowLiteRpc
    instance: string
    stats: Readonly<Record<string, DisplayStat>>
    /** 步骤 id → 名字（各轮的点上写「改稿 · 第 2 轮」）。 */
    names?: Readonly<Record<string, string>>
    /** 没开展示的一项也要看（展示模式的内容预览）：把它加进 `stats` 一起问。 */
    want?(node: string, item: number): void
  } | null
  /** 模板视图的「上次执行」（按模板里的 `displayKey`）；实例视图不给。 */
  latest?:
    | {
        rpc: WorkflowLiteRpc
        outputs: Readonly<Record<string, RunLatestOutput>>
        /** 点「上次执行」：打开那个实例。 */
        openRun(instance: string): void
        /**
         * 没开展示的一项也要看（展示模式的内容预览）：问一次它的「上次执行」，问到了就进 `outputs`。
         * 问过的不再问。
         */
        want?(node: string, item: number): void
        /** 这一项的「上次执行」问完了没有（问到没有也算）：没问完时内容预览显示加载中。 */
        answered?(node: string, item: number): boolean
      }
    | undefined
  /** 双击展示区、点「打开」：在查看框里看这一项（文件夹可以带 `sub`：直接看里面的那一份）。不给就不能打开。 */
  open?: ((node: string, item: number, sub?: string) => void) | undefined
}

export const DisplayContext = createContext<DisplayEnv | null>(null)

/**
 * 一张展示卡（看板）的这一项现在有什么：编辑画布的展示卡、展示画布的看板按同一套算。
 * `made` 是实例里现行文件在不在（模板、不是文件时为 `null`）。
 */
export interface DisplayContent {
  /** 展示区有东西可看：自定义文字总有；模板看「上次执行」，实例看这次的产物。没有时展示区是草图或说明。 */
  filled: boolean
  /** 能「打开」到查看框：自定义文字总能；文件、文件夹要实例里有产物（模板里的路径带实例占位，打不开）。 */
  canOpen: boolean
}

export function displayContent(
  env: DisplayEnv | null,
  node: string,
  index: number,
  item: ResourceItem,
  made: boolean | null,
): DisplayContent {
  const key = displayKey(node, index)
  const stat = env?.run?.stats[key]
  // 这次执行有产物：现行文件在，或者删了但留着往轮的版本（实例视图才有）。
  const runOutput = made === true || (stat !== undefined && stat.versions > 0)
  const text = item.kind === 'text'
  const fromLatest =
    (item.kind === 'file' || item.kind === 'folder') && env?.latest?.outputs[key] !== undefined
  return {
    filled: text || (env?.run === null ? fromLatest : runOutput),
    canOpen: env?.open !== undefined && (text || (env.run === null ? made === true : runOutput)),
  }
}

/**
 * 展示卡上留给展示区之外的几块位置：标题行里紧跟标题的状态（生成中、刚更新、筛出几行），标题行里写「看的是哪一版」，
 * 卡片底边外挂时间线（卡片不裁，挂在这里才露得出来）。状态不压在展示区上，免得挡住内容。
 */
export const HistorySlotContext = createContext<{
  status: HTMLElement | null
  slot: HTMLElement | null
  rail: HTMLElement | null
} | null>(null)
