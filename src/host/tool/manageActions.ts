/**
 * dsh-workflow-lite — `version` 与 `tag`：管工作流存下的版本、工作流中心里的标签，和画布、工作流中心做的是同一件事
 * （同一套仓储方法，规矩也一样：存版本只存磁盘上的样子、和已有版本一样的不存；切换前自动存一份）。
 * @module @xiaoso/dsh-workflow-lite/host/tool/manageActions
 */

import { isStepColor } from '../../shared/appearance.ts'
import { sameTag, tagColorOf } from '../../shared/tags.ts'
import type { VersionEntry } from '../../shared/types.ts'
import { fail, type Outcome, ok } from '../store/repoResult.ts'
import type { Repository } from '../store/repository.ts'
import { stamp } from './stamp.ts'

export const VERSION_OPS = ['list', 'save', 'restore', 'note'] as const
export const TAG_OPS = ['list', 'set', 'rename', 'color', 'delete'] as const

/** 一个版本给模型看的样子。 */
function versionOf(entry: VersionEntry): Record<string, unknown> {
  return {
    version: entry.n,
    at: stamp(entry.createdAt),
    note: entry.note,
    nodes: entry.nodeCount,
    ...(entry.autoBefore === undefined ? {} : { autoBefore: entry.autoBefore }),
    ...(entry.switchedOn === undefined ? {} : { triggersOn: entry.switchedOn }),
    ...(entry.current ? { current: true } : {}),
    ...(entry.invalid === true ? { invalid: true } : {}),
  }
}

export interface VersionRequest {
  op: string | undefined
  version?: number
  note?: string
  /** restore：触发卡片的开关 `keep` 恢复成那一版的（缺省）/ `off` 全部关掉。 */
  triggers?: string
}

function versionNumber(value: number | undefined): number | null {
  return value !== undefined && Number.isInteger(value) && value > 0 ? value : null
}

export async function versionAction(
  repository: Repository,
  workflow: string,
  request: VersionRequest,
): Promise<Outcome<Record<string, unknown>>> {
  switch (request.op ?? 'list') {
    case 'list': {
      const listed = await repository.listVersions(workflow)
      if (!listed.ok) return listed
      const versions = listed.result.map(versionOf)
      return ok({
        workflow,
        versions,
        // 现在的内容没存成版本：导出前、切换前要知道。
        ...(listed.result.some((entry) => entry.current) ? {} : { unsaved: true }),
      })
    }
    case 'save': {
      const saved = await repository.saveVersion(workflow, request.note ?? '')
      return saved.ok ? ok({ workflow, saved: versionOf(saved.result) }) : saved
    }
    case 'restore': {
      const n = versionNumber(request.version)
      if (n === null) return fail('invalid_args', 'restore 要给 version（版本号）')
      const switches = request.triggers ?? 'keep'
      if (switches !== 'keep' && switches !== 'off') {
        return fail('invalid_args', 'triggers 要是 keep / off')
      }
      const restored = await repository.restoreVersion(workflow, n, switches)
      if (!restored.ok) return restored
      return ok({
        workflow,
        restored: n,
        // 切换前现在的内容还没存成版本时自动存的那一份。
        ...(restored.result.saved === null ? {} : { saved: versionOf(restored.result.saved) }),
      })
    }
    case 'note': {
      const n = versionNumber(request.version)
      if (n === null) return fail('invalid_args', 'note 要给 version（版本号）')
      if (request.note === undefined) return fail('invalid_args', 'note 要给 note（空串 = 清除）')
      const noted = await repository.noteVersion(workflow, n, request.note)
      return noted.ok ? ok({ workflow, version: versionOf(noted.result) }) : noted
    }
    default:
      return fail('invalid_args', `version 的 op 要是 ${VERSION_OPS.join(' / ')} 之一`)
  }
}

export interface TagRequest {
  op: string | undefined
  workflow?: string
  tags?: string[]
  tag?: string
  to?: string
  color?: string
}

/** 所有标签：颜色、打在哪些工作流上（按名字排）。 */
async function tagList(repository: Repository): Promise<Record<string, unknown>> {
  const { workflows } = await repository.list()
  const users = new Map<string, { tag: string; workflows: string[] }>()
  for (const entry of workflows) {
    for (const tag of entry.tags ?? []) {
      const known = [...users.values()].find((item) => sameTag(item.tag, tag))
      if (known === undefined) users.set(tag, { tag, workflows: [entry.name] })
      else known.workflows.push(entry.name)
    }
  }
  const colors = await repository.tagColors()
  const tags = [...users.values()]
    .sort((a, b) => a.tag.localeCompare(b.tag))
    .map((item) => ({ ...item, color: tagColorOf(colors, item.tag) }))
  return { tags }
}

export async function tagAction(
  repository: Repository,
  request: TagRequest,
): Promise<Outcome<Record<string, unknown>>> {
  const needTag = (): string | null =>
    request.tag === undefined || request.tag.trim() === '' ? null : request.tag
  switch (request.op ?? 'list') {
    case 'list':
      return ok(await tagList(repository))
    case 'set': {
      if (request.workflow === undefined || request.workflow === '') {
        return fail('invalid_args', 'set 要给 workflow')
      }
      if (request.tags === undefined) return fail('invalid_args', 'set 要给 tags（[] = 去掉全部）')
      const set = await repository.setTags(request.workflow, request.tags)
      return set.ok ? ok({ workflow: request.workflow, tags: set.result }) : set
    }
    case 'rename': {
      const tag = needTag()
      if (tag === null || request.to === undefined || request.to.trim() === '') {
        return fail('invalid_args', 'rename 要给 tag 和 to')
      }
      const renamed = await repository.renameTag(tag, request.to)
      return renamed.ok ? ok(renamed.result) : renamed
    }
    case 'color': {
      const tag = needTag()
      if (tag === null) return fail('invalid_args', 'color 要给 tag')
      const color = request.color ?? ''
      if (color !== '' && !isStepColor(color)) {
        return fail('invalid_args', `tag_color 不认识：${color}`)
      }
      const painted = await repository.setTagColor(tag, color === '' ? null : color)
      return painted.ok ? ok({ tag, color: color === '' ? 'auto' : color }) : painted
    }
    case 'delete': {
      const tag = needTag()
      if (tag === null) return fail('invalid_args', 'delete 要给 tag')
      const removed = await repository.deleteTag(tag)
      return removed.ok ? ok({ tag, ...removed.result }) : removed
    }
    default:
      return fail('invalid_args', `tag 的 op 要是 ${TAG_OPS.join(' / ')} 之一`)
  }
}
