/** 教用工具的几份 skill：正文加载时现拼，按需加载开着才带那句说明。 */
import { expect, it } from 'vitest'
import { AUTHORING_GUIDE } from '../../src/host/authoringSkill.ts'
import { type Guide, registerGuides } from '../../src/host/guides.ts'
import { RUN_STATE_GUIDE } from '../../src/host/runs/skill.ts'
import { triggerGuide } from '../../src/host/triggerSkill.ts'

interface Provider {
  list: () => Promise<{ name: string }[]>
  get: (candidate: { name: string }) => Promise<{ content: string } | undefined>
}

it('开关一拨，下一次加载的正文就跟着变；标题还在第一行', async () => {
  let provider: Provider | undefined
  const ctx = {
    skills: {
      registerProvider: (create: () => Provider) => {
        provider = create()
        return () => {}
      },
    },
  }
  const guides = [AUTHORING_GUIDE, RUN_STATE_GUIDE, triggerGuide() as Guide]
  let note: string | undefined
  registerGuides(ctx as never, guides, () => note)
  const listed = (await provider?.list()) ?? []
  expect(listed.map((one) => one.name)).toEqual([
    'workflow-authoring',
    'workflow-run-state',
    'workflow-trigger',
  ])
  const contents = () =>
    Promise.all(listed.map(async (one) => (await provider?.get(one))?.content ?? ''))
  expect(await contents()).toEqual(guides.map((guide) => guide.content))

  note = '工具下一步才有。'
  for (const [index, content] of (await contents()).entries()) {
    const [title, , second] = content.split('\n')
    expect(title).toMatch(/^# /)
    expect(second).toBe(note)
    expect(content.replace(`\n${note}\n`, '')).toBe(guides[index]?.content)
  }
  expect(await provider?.get({ name: 'pdf' })).toBeUndefined()
})
