import { describe, expect, it } from 'vitest'
import { patchWorkflowOnDisk } from '../../src/client/app/diskPatch.ts'
import type { WorkflowLiteRpc } from '../../src/client/rpc.ts'
import type { ValidationProblem, WorkflowDocument } from '../../src/shared/types.ts'

const doc = { nodes: [], edges: [] } as unknown as WorkflowDocument

function fakeRpc(problems: ValidationProblem[]) {
  const saved: unknown[] = []
  const rpc = {
    call: async (endpoint: string, args: unknown) => {
      if (endpoint === 'graph/load') return { document: doc, hash: 'h1', problems }
      if (endpoint === 'graph/save') {
        saved.push(args)
        return {}
      }
      throw new Error(`unexpected ${endpoint}`)
    },
  } as unknown as WorkflowLiteRpc
  return { rpc, saved }
}

const problem = (level: ValidationProblem['level'], message: string) =>
  ({ level, code: 'x', message }) as unknown as ValidationProblem

describe('patchWorkflowOnDisk', () => {
  it('仅有警告/提示/编译问题时带 baseHash 保存，补丁返回 null 时跳过保存', async () => {
    const warnRpc = fakeRpc([
      problem('warning', '记忆没连'),
      problem('hint', '孤立节点'),
      problem('compile', '提示词是空的'),
    ])
    const changed = { ...doc, nodes: [] }
    expect(await patchWorkflowOnDisk(warnRpc.rpc, 'w', () => changed)).toBeNull()
    expect(warnRpc.saved).toEqual([{ name: 'w', document: changed, baseHash: 'h1' }])

    const noopRpc = fakeRpc([])
    expect(await patchWorkflowOnDisk(noopRpc.rpc, 'w', () => null)).toBeNull()
    expect(noopRpc.saved).toEqual([])
  })

  it('存在阻断保存的 save 级问题时不写盘并返回错误信息', async () => {
    const { rpc, saved } = fakeRpc([
      problem('warning', '记忆没连'),
      problem('save', '文件格式不对'),
    ])
    expect(await patchWorkflowOnDisk(rpc, 'w', () => doc)).toBe('文件格式不对')
    expect(saved).toEqual([])
  })
})
