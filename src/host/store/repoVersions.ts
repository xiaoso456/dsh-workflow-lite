/**
 * dsh-workflow-lite — 仓储的版本部分：列 / 存 / 读 / 切换 / 改说明 / 删除版本，以及导入工作流包里的版本。
 *
 * 版本文件的形状在 `versions.ts`；这里管流程：写类动作全程在锁内，
 * 切换版本前会把还没存成版本的现在内容自动存一份，导入时先查完再写。
 * @module @xiaoso/dsh-workflow-lite/host/store/repoVersions
 */

import { randomUUID } from 'node:crypto'
import { CONTROL_CHARS, MAX_VERSION_NOTE_CODEPOINTS, MAX_VERSIONS } from '../../shared/limits.ts'
import { readDocument, withoutWorkflowId, writeDocument } from '../../shared/model.ts'
import { switchedOnCount, withSwitchesOff } from '../../shared/trigger.ts'
import type {
  VersionEntry,
  VersionSwitches,
  VersionTimeline,
  WorkflowDocument,
} from '../../shared/types.ts'
import { versionChanges } from '../../shared/versionChanges.ts'
import {
  ensureDir,
  hashOf,
  readFileText,
  removeTree,
  unlinkFile,
  writeFileAtomic,
} from './atomic.ts'
import { pathKind, versionFile, versionsDir, workflowFile, workflowOccupant } from './paths.ts'
import type { RepoCore } from './repoCore.ts'
import {
  describeProblems,
  fail,
  hasLevel,
  mapWriteFailure,
  type Outcome,
  ok,
} from './repoResult.ts'
import { type ImportVersion, planVersions, type VersionPlan } from './versionPlan.ts'
import {
  contentKey,
  parseVersion,
  readVersions,
  type StoredVersion,
  versionText,
} from './versions.ts'
import { workflowIdFromText } from './workflowIndex.ts'

export interface ImportRequest {
  mode: 'new' | 'merge'
  name: string
  /** 按编号从小到大。 */
  versions: ImportVersion[]
  /** 导入后工作流的内容；`null` = 留着现在的内容（只并入版本，`merge` 才行）。 */
  current: WorkflowDocument | null
  /** 检查都过了、写版本与工作流之前做的事；拿到的是归一后的图名。 */
  prepare?: (name: string) => Promise<Outcome<void>>
}

export interface ImportResult {
  name: string
  /** 写下的版本号，和 `request.versions` 一一对应（重复的那几个不在里面）。 */
  versions: number[]
  /** 和已有版本内容一样、没再存的（包里的编号）。 */
  duplicates: number[]
  /** 包里每个版本落到了本机哪一版（重复的落到内容一样的那一版）。 */
  placed: { from: number; to: number }[]
}

/** 版本的线形状：`current` = 和磁盘上现在的内容一样（`key` 是现在那份的内容键）。 */
function versionEntry(version: StoredVersion, key: string | null): VersionEntry {
  const switchedOn = version.document === null ? 0 : switchedOnCount(version.document)
  return {
    n: version.n,
    createdAt: version.createdAt,
    note: version.note,
    ...(version.autoBefore === undefined ? {} : { autoBefore: version.autoBefore }),
    ...(version.upstream === undefined ? {} : { upstream: version.upstream }),
    nodeCount: version.document?.nodes.length ?? 0,
    ...(switchedOn === 0 ? {} : { switchedOn }),
    current: sameContent(version, key),
    ...(version.document === null ? { invalid: true as const } : {}),
  }
}

function sameContent(version: StoredVersion, key: string | null): boolean {
  return key !== null && version.document !== null && contentKey(version.document) === key
}

/** 版本说明：去掉首尾空白，换行压成空格；只防病态输入。 */
function checkVersionNote(note: string): Outcome<string> {
  const text = note.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  if ([...text].length > MAX_VERSION_NOTE_CODEPOINTS) {
    return fail('invalid_args', `版本说明太长了（最多 ${MAX_VERSION_NOTE_CODEPOINTS} 字）`)
  }
  if (CONTROL_CHARS.test(text)) return fail('invalid_args', '版本说明里有控制字符')
  return ok(text)
}

/** 版本部分用到的核心能力。 */
type VersionsCore = Pick<
  RepoCore,
  'dataDir' | 'withLock' | 'ensureLayout' | 'resolveName' | 'validate' | 'rememberBaseline'
>

export class VersionStore {
  private readonly core: VersionsCore

  constructor(core: VersionsCore) {
    this.core = core
  }

  async listVersions(workflow: string): Promise<Outcome<VersionEntry[]>> {
    const current = await this.currentContent(workflow)
    if (!current.ok) return current
    const { name, key } = current.result
    const versions = await readVersions(this.core.dataDir, name)
    return ok(versions.map((version) => versionEntry(version, key)))
  }

  async versionTimeline(workflow: string): Promise<Outcome<VersionTimeline>> {
    const current = await this.currentContent(workflow)
    if (!current.ok) return current
    const { name, key, document } = current.result
    const stored = await readVersions(this.core.dataDir, name)
    // 从最早的往后走，每一版和它前面最近一份读得出来的比。
    let previous: WorkflowDocument | null = null
    const versions: VersionEntry[] = []
    for (const version of [...stored].reverse()) {
      const changes =
        previous === null || version.document === null
          ? null
          : versionChanges(previous, version.document)
      versions.push({ ...versionEntry(version, key), ...(changes === null ? {} : { changes }) })
      previous = version.document ?? previous
    }
    versions.reverse()
    const unsaved =
      document === null || previous === null || versions.some((entry) => entry.current)
        ? null
        : versionChanges(previous, document)
    return ok({ versions, ...(unsaved === null ? {} : { unsaved }) })
  }

  async saveVersion(workflow: string, note: string): Promise<Outcome<VersionEntry>> {
    return this.core.withLock(async () => {
      const checked = checkVersionNote(note)
      if (!checked.ok) return checked
      const current = await this.currentContent(workflow)
      if (!current.ok) return current
      const { name, key, document } = current.result
      if (document === null || key === null) {
        return fail('blocked', `图 ${name} 有保存级问题，不能存成版本`, { workflow: name })
      }
      const versions = await readVersions(this.core.dataDir, name)
      const same = versions.find((version) => sameContent(version, key))
      if (same !== undefined) {
        return fail('invalid_args', `现在的内容和 v${same.n} 一样，不用再存`, {
          workflow: name,
          same: same.n,
        })
      }
      return this.writeVersion(name, versions, { note: checked.result, document, key })
    })
  }

  async readVersion(
    workflow: string,
    n: number,
  ): Promise<Outcome<{ entry: VersionEntry; document: WorkflowDocument }>> {
    const current = await this.currentContent(workflow)
    if (!current.ok) return current
    const { name, key } = current.result
    const version = await this.findVersion(name, n)
    if (!version.ok) return version
    const document = version.result.document
    if (document === null) {
      return fail('blocked', `版本 v${n} 的文件坏了，读不出来`, { workflow: name, n })
    }
    return ok({ entry: versionEntry(version.result, key), document })
  }

  async restoreVersion(
    workflow: string,
    n: number,
    switches: VersionSwitches = 'keep',
  ): Promise<Outcome<{ hash: string; saved: VersionEntry | null }>> {
    return this.core.withLock(async () => {
      const current = await this.currentContent(workflow)
      if (!current.ok) return current
      const { name, key, document, workflowId } = current.result
      const target = await this.findVersion(name, n)
      if (!target.ok) return target
      const stored = target.result.document
      if (stored === null) {
        return fail('blocked', `版本 v${n} 的文件坏了，不能切换`, { workflow: name, n })
      }
      const content = switches === 'off' ? withSwitchesOff(stored) : stored
      const restored =
        workflowId === undefined ? withoutWorkflowId(content) : { ...content, workflowId }
      const problems = this.core
        .validate(restored, name)
        .filter((problem) => problem.level === 'save')
      if (problems.length > 0) {
        return fail('blocked', `版本 v${n} 有保存级问题，不能切换：${describeProblems(problems)}`, {
          workflow: name,
          n,
          problems,
        })
      }

      // 现在的内容哪个版本都不是：先存一份，切回来不丢。磁盘上的那份坏了就不存（存了也切不回去）。
      let saved: VersionEntry | null = null
      const versions = await readVersions(this.core.dataDir, name)
      if (
        document !== null &&
        key !== null &&
        !versions.some((version) => sameContent(version, key))
      ) {
        const written = await this.writeVersion(name, versions, {
          note: '',
          document,
          key,
          autoBefore: n,
        })
        if (!written.ok) return written
        // 写回之后现在的内容就是 v<n> 了，自动存的这份不再是「当前」。
        saved = { ...written.result, current: false }
      }

      const file = workflowFile(this.core.dataDir, name)
      const text = writeDocument(restored)
      try {
        await writeFileAtomic(file, text)
      } catch (error) {
        return mapWriteFailure(error, file)
      }
      const hash = await hashOf(text)
      this.core.rememberBaseline(name, hash, restored)
      return ok({ hash, saved })
    })
  }

  async noteVersion(workflow: string, n: number, note: string): Promise<Outcome<VersionEntry>> {
    return this.core.withLock(async () => {
      const checked = checkVersionNote(note)
      if (!checked.ok) return checked
      const current = await this.currentContent(workflow)
      if (!current.ok) return current
      const { name, key } = current.result
      const version = await this.findVersion(name, n)
      if (!version.ok) return version
      const document = version.result.document
      if (document === null) {
        return fail('blocked', `版本 v${n} 的文件坏了，改不了说明`, { workflow: name, n })
      }
      const next = { ...version.result, note: checked.result, document }
      const file = versionFile(this.core.dataDir, name, n)
      try {
        await writeFileAtomic(file, versionText(next))
      } catch (error) {
        return mapWriteFailure(error, file)
      }
      return ok(versionEntry(next, key))
    })
  }

  async deleteVersion(workflow: string, n: number): Promise<Outcome<{ removed: true }>> {
    return this.core.withLock(async () => {
      const resolved = this.core.resolveName(workflow)
      if (!resolved.ok) return resolved
      const file = versionFile(this.core.dataDir, resolved.result, n)
      if ((await pathKind(file)) !== 'file') {
        return fail('not_found', `版本 v${n} 不存在`, { workflow: resolved.result, n })
      }
      try {
        await unlinkFile(file)
      } catch (error) {
        return mapWriteFailure(error, file)
      }
      return ok({ removed: true as const })
    })
  }

  /**
   * 试排一次并入：这些版本并进 `workflow` 会落到哪些编号（照 {@link importWorkflow} 的规矩，不写任何东西）。
   */
  async planMerge(
    workflow: string,
    versions: readonly ImportVersion[],
  ): Promise<Outcome<VersionPlan>> {
    const resolved = this.core.resolveName(workflow)
    if (!resolved.ok) return resolved
    const existing = await readVersions(this.core.dataDir, resolved.result)
    return ok(planVersions(existing, versions, 'merge'))
  }

  async importWorkflow(request: ImportRequest): Promise<Outcome<ImportResult>> {
    return this.core.withLock(async () => {
      const resolved = this.core.resolveName(request.name)
      if (!resolved.ok) return resolved
      const name = resolved.result
      const ready = await this.core.ensureLayout()
      if (!ready.ok) return ready

      if (request.current === null && request.mode !== 'merge') {
        return fail('invalid_args', '新建时要给导入后的内容')
      }
      for (const [label, document] of [
        ...request.versions.map((version) => [`v${version.n}`, version.document] as const),
        ...(request.current === null ? [] : [['当前内容', request.current] as const]),
      ]) {
        const problems = [
          ...readDocument(writeDocument(document)).problems,
          ...this.core.validate(document, name),
        ].filter((problem) => problem.level === 'save')
        if (problems.length > 0) {
          return fail('blocked', `包里的 ${label} 有保存级问题：${describeProblems(problems)}`, {
            problems,
          })
        }
      }

      const occupant = await workflowOccupant(this.core.dataDir, name)
      const existing: StoredVersion[] = []
      if (request.mode === 'new') {
        if (occupant !== null) {
          return fail('conflict', `工作流 ${name} 已经在了，换个名字`, {
            workflow: name,
            occupant,
          })
        }
      } else {
        if (occupant !== 'file') return fail('not_found', `图 ${name} 不存在`, { workflow: name })
        existing.push(...(await readVersions(this.core.dataDir, name)))
      }

      const { planned, duplicates, placed, tagged } = planVersions(
        existing,
        request.versions,
        request.mode,
      )
      if (existing.length + planned.length > MAX_VERSIONS) {
        return fail(
          'invalid_args',
          `一个工作流最多存 ${MAX_VERSIONS} 个版本，导入后会有 ${existing.length + planned.length} 个，先删掉一些旧的`,
          { workflow: name },
        )
      }

      if (request.prepare !== undefined) {
        const prepared = await request.prepare(name)
        if (!prepared.ok) return prepared
      }

      const dir = versionsDir(this.core.dataDir, name)
      try {
        // 新建时那个名字下可能留着没人认领的旧版本（工作流早被删了）：清掉，免得混进来。
        if (request.mode === 'new') await removeTree(dir)
        if (planned.length > 0) await ensureDir(dir)
        for (const { n, version } of planned) {
          await writeFileAtomic(
            versionFile(this.core.dataDir, name, n),
            versionText({
              n,
              createdAt: version.createdAt,
              note: version.note,
              ...(version.upstream === undefined ? {} : { upstream: version.upstream }),
              document: version.document,
            }),
          )
        }
        for (const version of tagged) {
          await writeFileAtomic(
            versionFile(this.core.dataDir, name, version.n),
            versionText(version),
          )
        }
      } catch (error) {
        return mapWriteFailure(error, dir)
      }

      const result = { name, versions: planned.map((entry) => entry.n), duplicates, placed }
      if (request.current === null) return ok(result)
      const file = workflowFile(this.core.dataDir, name)
      const existingText = request.mode === 'merge' ? await readFileText(file) : null
      const workflowId = existingText === null ? undefined : workflowIdFromText(existingText)
      const current = { ...request.current, workflowId: workflowId ?? randomUUID() }
      const text = writeDocument(current)
      try {
        await writeFileAtomic(file, text)
      } catch (error) {
        return mapWriteFailure(error, file)
      }
      this.core.rememberBaseline(name, await hashOf(text), current)
      return ok(result)
    })
  }

  /** 磁盘上现在那份：图名、内容键（比版本用）与文档；坏了的图 `document` / `key` 是 `null`。 */
  private async currentContent(workflow: string): Promise<
    Outcome<{
      name: string
      key: string | null
      document: WorkflowDocument | null
      workflowId: string | undefined
    }>
  > {
    const resolved = this.core.resolveName(workflow)
    if (!resolved.ok) return resolved
    const name = resolved.result
    const text = await readFileText(workflowFile(this.core.dataDir, name))
    if (text === null) return fail('not_found', `图 ${name} 不存在`, { workflow: name })
    const parsed = readDocument(text)
    const workflowId =
      parsed.document === null ? workflowIdFromText(text) : parsed.document.workflowId
    const broken =
      parsed.document === null ||
      hasLevel([...parsed.problems, ...this.core.validate(parsed.document, name)], 'save')
    if (broken || parsed.document === null)
      return ok({ name, key: null, document: null, workflowId })
    return ok({ name, key: contentKey(parsed.document), document: parsed.document, workflowId })
  }

  private async findVersion(name: string, n: number): Promise<Outcome<StoredVersion>> {
    if (!Number.isInteger(n) || n < 1) return fail('invalid_args', `版本号不对：${n}`, { n })
    const text = await readFileText(versionFile(this.core.dataDir, name, n))
    if (text === null) return fail('not_found', `版本 v${n} 不存在`, { workflow: name, n })
    return ok(parseVersion(text, n))
  }

  /** 写一个新版本（序号接着现有最大的往上数）。**必须在 `withLock` 内调用**。 */
  private async writeVersion(
    name: string,
    existing: readonly StoredVersion[],
    content: { note: string; document: WorkflowDocument; key: string; autoBefore?: number },
  ): Promise<Outcome<VersionEntry>> {
    if (existing.length >= MAX_VERSIONS) {
      return fail('invalid_args', `一个工作流最多存 ${MAX_VERSIONS} 个版本，先删掉一些旧的`, {
        workflow: name,
      })
    }
    const n = existing.reduce((max, version) => Math.max(max, version.n), 0) + 1
    const version: StoredVersion & { document: WorkflowDocument } = {
      n,
      createdAt: Date.now(),
      note: content.note,
      ...(content.autoBefore === undefined ? {} : { autoBefore: content.autoBefore }),
      document: content.document,
    }
    const file = versionFile(this.core.dataDir, name, n)
    try {
      await ensureDir(versionsDir(this.core.dataDir, name))
      await writeFileAtomic(file, versionText(version))
    } catch (error) {
      return mapWriteFailure(error, file)
    }
    return ok(versionEntry(version, content.key))
  }
}
