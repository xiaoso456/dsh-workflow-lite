/**
 * dsh-workflow-lite — 导出页上会话设置的算账：每处设了哪几项、各步骤的执行设置怎么勾、交给宿主的那一份。
 * 纯函数，不碰 RPC。
 *
 * 工作流设置、各步骤、各触发卡片各自勾选；步骤只有模型和预设（没有运行权限）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/packChoices
 */

import type { PackExportRequest } from '../../shared/pack.ts'
import {
  type ChoiceKeep,
  type ChoiceSpot,
  DEFAULT_CHOICE_KEEP,
} from '../../shared/sessionChoice.ts'
import type { SessionChoice } from '../../shared/types.ts'

/** 每处会话设置的三组选项（呈现顺序）。 */
export const CHOICE_PARTS: readonly (keyof ChoiceKeep)[] = ['model', 'preset', 'permission']

/** 一组选项在各版本里设了什么，只留这一项的值。 */
export function choicePlaces(
  spots: readonly ChoiceSpot[],
  part: keyof ChoiceKeep,
): { spot: ChoiceSpot; choice: SessionChoice }[] {
  return spots
    .filter((spot) => spot.choice[part] !== undefined)
    .map((spot) => ({ spot, choice: { [part]: spot.choice[part] } }))
}

/** 这几处一共设了哪几组（按呈现顺序）。 */
export function choiceParts(spots: readonly ChoiceSpot[]): (keyof ChoiceKeep)[] {
  return CHOICE_PARTS.filter((part) => spots.some(({ choice }) => choice[part] !== undefined))
}

/** 工作流自己的设置（不是步骤的、也不是触发卡片的）。 */
export function workflowSpots(spots: readonly ChoiceSpot[]): ChoiceSpot[] {
  return spots.filter((spot) => spot.node === undefined && spot.step === undefined)
}

/** 导出清单里的一个步骤：设了执行者的那几步，同一步在几个版本里的设置合成一项。 */
export interface PackStep {
  step: string
  /** 步骤的名字（取最新那版的）；没起名是 `undefined`。 */
  label: string | undefined
  /** 这一步在各版本里的设置（版本从旧到新）。 */
  spots: ChoiceSpot[]
  /** 出现在哪几版（只选了一个版本时是空的）。 */
  versions: number[]
}

/** 各步骤的执行设置，按图里第一次出现的顺序。 */
export function packSteps(spots: readonly ChoiceSpot[]): PackStep[] {
  const steps = new Map<string, PackStep>()
  for (const spot of spots) {
    if (spot.step === undefined) continue
    let entry = steps.get(spot.step)
    if (entry === undefined) {
      entry = { step: spot.step, label: undefined, spots: [], versions: [] }
      steps.set(spot.step, entry)
    }
    entry.spots.push(spot)
    if (spot.label !== undefined) entry.label = spot.label
    if (spot.version !== undefined) entry.versions.push(spot.version)
  }
  return [...steps.values()]
}

/** 各步骤带哪几项（步骤 id → 勾选）；没有的按缺省：模型、预设都不带，导入的人用工作流设置。 */
export type StepPick = ReadonlyMap<string, ChoiceKeep>

/** 这一步的勾选。 */
export function stepKeep(pick: StepPick, step: string): ChoiceKeep {
  return pick.get(step) ?? DEFAULT_CHOICE_KEEP
}

/** 这一步带上了几项（只数它设了的那几组）。 */
export function stepAttached(pick: StepPick, step: PackStep): number {
  const keep = stepKeep(pick, step.step)
  return choiceParts(step.spots).filter((part) => keep[part]).length
}

/** 整步勾上或去掉：它设了的那几组一起换。 */
export function toggleStep(pick: StepPick, step: PackStep, on: boolean): StepPick {
  const keep = { ...stepKeep(pick, step.step) }
  for (const part of choiceParts(step.spots)) keep[part] = on
  return new Map(pick).set(step.step, keep)
}

/** 交给宿主的那一份：每个列出来的步骤都写明带哪几项。 */
export function stepRequest(
  steps: readonly PackStep[],
  pick: StepPick,
): Pick<PackExportRequest, 'stepChoices'> {
  return { stepChoices: steps.map(({ step }) => ({ step, choice: stepKeep(pick, step) })) }
}
