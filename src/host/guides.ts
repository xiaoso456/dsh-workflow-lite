/**
 * dsh-workflow-lite — 教模型用 `workflow_lite` 的几份 skill 怎么交给 DSH。
 *
 * 用 provider 注册，正文在模型加载时现拼：工具按需加载时开头要多一句说明，设置随时会改，
 * 直接 `register` 的话正文在注册那一刻就定死了。
 *
 * @module @xiaoso/dsh-workflow-lite/host/guides
 */

import type { Context } from '@deepseek-ai/cordis'
// 只借类型：`ctx.skills` 的 Context 合并。
import type { SkillCandidate, SkillResourceBase } from '@deepseek-ai/dsh-skill'

/** 一份 skill；`content` 以一级标题开头。 */
export interface Guide {
  name: string
  description: string
  whenToUse: string
  content: string
  /** 正文里提到的参考文件放在哪。 */
  resourceBase?: SkillResourceBase
}

const PROVIDER = 'workflow-lite'

/** 同名时的先后，和 `ctx.skills.register` 注册的一样：让着项目里的，压过用户目录里的（DSH 没导出这个数）。 */
const RANK = 250

/**
 * 注册这几份 skill；`skills` 服务不在时由调用方跳过。
 * @param note - 这时候要加在标题下面的一句话；不用加时回 `undefined`。每次加载都现问。
 * @returns 注销器。
 */
export function registerGuides(
  ctx: Context,
  guides: readonly Guide[],
  note: () => string | undefined,
): () => void {
  return ctx.skills.registerProvider(() => ({
    name: PROVIDER,
    list: async () => guides.map(candidateOf),
    get: async ({ name }) => {
      const guide = guides.find((one) => one.name === name)
      if (guide === undefined) return undefined
      const { rank: _rank, locator: _locator, ...summary } = candidateOf(guide)
      return { ...summary, content: withNote(guide.content, note()) }
    },
  }))
}

function candidateOf({ content: _content, ...summary }: Guide): SkillCandidate {
  return {
    ...summary,
    invocation: { modelInvocable: true, userInvocable: true },
    source: 'runtime',
    provider: PROVIDER,
    rank: RANK,
    locator: summary.name,
  }
}

function withNote(content: string, note: string | undefined): string {
  if (note === undefined) return content
  const end = content.indexOf('\n') + 1
  return `${content.slice(0, end)}\n${note}\n${content.slice(end)}`
}
