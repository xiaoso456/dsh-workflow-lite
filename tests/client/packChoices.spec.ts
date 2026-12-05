import { describe, expect, it } from 'vitest'
import {
  choiceParts,
  packSteps,
  stepAttached,
  stepRequest,
  toggleStep,
  workflowSpots,
} from '../../src/client/model/packChoices.ts'
import { type ChoiceSpot, DEFAULT_CHOICE_KEEP } from '../../src/shared/sessionChoice.ts'

const MODEL = { provider: 'deepseek', model: 'deepseek-v4' }

/** 两个版本：工作流设置、两步的执行设置、一张触发卡片。 */
const SPOTS: ChoiceSpot[] = [
  { version: 1, choice: { preset: 'ptc', permission: 'read-only' } },
  { version: 1, step: 'search', label: '检索', choice: { model: MODEL, preset: 'reviewer' } },
  { version: 1, step: 'write', choice: { preset: 'writer' } },
  { version: 1, node: 'tick', label: '定时', choice: { model: MODEL } },
  { version: 2, step: 'search', label: '检索文献', choice: { model: MODEL } },
]

describe('导出：各处的会话设置分开', () => {
  it('工作流设置只留工作流自己的', () => {
    expect(workflowSpots(SPOTS)).toEqual([SPOTS[0]])
  })

  it('步骤按 id 合并各版本，名字取最新一版，记下出现在哪几版', () => {
    const steps = packSteps(SPOTS)
    expect(steps.map(({ step, label, versions }) => ({ step, label, versions }))).toEqual([
      { step: 'search', label: '检索文献', versions: [1, 2] },
      { step: 'write', label: undefined, versions: [1] },
    ])
    expect(choiceParts(steps[0]?.spots ?? [])).toEqual(['model', 'preset'])
  })

  it('整步勾上只换它设了的几组；缺省都不带，请求里每一步都写明', () => {
    const [search, write] = packSteps(SPOTS)
    if (search === undefined || write === undefined) throw new Error('少了步骤')
    const empty = new Map()
    expect(stepAttached(empty, search)).toBe(0)
    expect(stepRequest([search, write], empty)).toEqual({
      stepChoices: [
        { step: 'search', choice: DEFAULT_CHOICE_KEEP },
        { step: 'write', choice: DEFAULT_CHOICE_KEEP },
      ],
    })

    const on = toggleStep(empty, write, true)
    expect(on.get('write')).toEqual({ ...DEFAULT_CHOICE_KEEP, preset: true })
    expect(stepAttached(on, write)).toBe(1)
    expect(stepAttached(toggleStep(on, write, false), write)).toBe(0)
    expect(stepAttached(toggleStep(empty, search, true), search)).toBe(2)
  })
})
