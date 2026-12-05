/**
 * 展示卡、看板这一项现在有什么：有没有内容（草图还是内容）、能不能「打开」。编辑画布和展示画布按同一套算。
 */
import { describe, expect, it } from 'vitest'
import type { DisplayEnv } from '../../src/client/ui/display/displayEnv.ts'
import { displayContent } from '../../src/client/ui/display/displayEnv.ts'
import type { ResourceItem } from '../../src/shared/types.ts'

const FILE: ResourceItem = { kind: 'file', value: 'out/{instance}/report.md' }
const TEXT: ResourceItem = { kind: 'text', value: '说明' }
const open = (): void => {}
const rpc = {} as never
const t = ((key: string) => key) as never

const stat = (versions: number) => ({
  exists: versions > 0,
  size: 1,
  mtime: 1,
  versions,
  revision: 1,
})

/** 模板视图：`latest` 里有没有这一项的「上次执行」。 */
function template(withLatest: boolean): DisplayEnv {
  return {
    t,
    run: null,
    latest: {
      rpc,
      outputs: withLatest ? { 'res#0': { instance: 'i1', item: 0, size: 1, mtime: 1 } } : {},
      openRun: () => {},
    },
    open,
  }
}

/** 实例视图：这一项存下了几版。 */
function instance(versions: number | null): DisplayEnv {
  return {
    t,
    run: { rpc, instance: 'i1', stats: versions === null ? {} : { 'res#0': stat(versions) } },
    open,
  }
}

describe('displayContent', () => {
  it('模板里还没执行过：草图，不能打开', () => {
    expect(displayContent(template(false), 'res', 0, FILE, null)).toEqual({
      filled: false,
      canOpen: false,
    })
  })

  it('模板里有上次执行：展示内容，但路径带实例占位，打不开', () => {
    const got = displayContent(template(true), 'res', 0, FILE, null)
    expect(got.filled).toBe(true)
    expect(got.canOpen).toBe(false)
  })

  it('实例里文件还没生成：草图，不能打开', () => {
    expect(displayContent(instance(null), 'res', 0, FILE, false).filled).toBe(false)
    expect(displayContent(instance(null), 'res', 0, FILE, false).canOpen).toBe(false)
  })

  it('实例里现行文件在，或者删了但留着往轮的版本：有内容、能打开', () => {
    for (const [made, versions] of [
      [true, null],
      [false, 2],
    ] as const) {
      const got = displayContent(instance(versions), 'res', 0, FILE, made)
      expect(got).toEqual({ filled: true, canOpen: true })
    }
  })

  it('自定义文字总有内容、能打开；环境不给打开就不能', () => {
    expect(displayContent(template(false), 'res', 0, TEXT, null)).toMatchObject({
      filled: true,
      canOpen: true,
    })
    const { open: _, ...noOpen } = template(false)
    expect(displayContent(noOpen, 'res', 0, TEXT, null).canOpen).toBe(false)
  })
})
