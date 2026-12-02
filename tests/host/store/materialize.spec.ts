import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { materialize } from '../../../src/host/store/materialize.ts'
import { dispatchRoot, pathKind, payloadDir, payloadFile } from '../../../src/host/store/paths.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-materialize-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const listDir = async (dir: string): Promise<string[]> => (await readdir(dir)).sort()

describe('materialize', () => {
  it('逐字节写盘、无 .tmp- 残留，同 planId 幂等覆盖清空旧文件并支持空集/目录隔离', async () => {
    expect(await pathKind(dispatchRoot(root))).toBe('missing')

    const windowsPrompt = '第一行\r\n第二行（没有尾换行）'
    await materialize(
      payloadDir(root, 'graph', 'plan0001'),
      new Map([
        ['scan', windowsPrompt],
        ['fix', 'line1\n'],
      ]),
    )
    expect(
      (await readFile(payloadFile(root, 'graph', 'plan0001', 'scan'))).equals(
        Buffer.from(windowsPrompt, 'utf8'),
      ),
    ).toBe(true)

    await materialize(payloadDir(root, 'graph', 'plan0001'), new Map([['scan', 'v2']]))
    expect(await listDir(payloadDir(root, 'graph', 'plan0001'))).toEqual(['scan.md'])

    await materialize(payloadDir(root, 'graph', 'plan0002'), new Map())
    expect(await listDir(payloadDir(root, 'graph', 'plan0002'))).toEqual([])
    expect(await listDir(dispatchRoot(root))).toEqual(['graph'])
  })

  it('非法路径/不可写报错，且 .dispatch 与工作流扫描隔离', async () => {
    const blocker = join(root, 'blocker')
    await writeFile(blocker, 'x')
    await expect(
      materialize(payloadDir(join(blocker, 'sub'), 'graph', 'plan0001'), new Map([['a', 'A']])),
    ).rejects.toThrow()
    await expect(
      materialize(payloadDir(root, 'graph', 'plan0001'), new Map([['../escape', 'A']])),
    ).rejects.toThrow()

    await mkdir(join(root, 'workflows'), { recursive: true })
    await writeFile(join(root, 'workflows', 'graph.json'), '{"nodes":[],"edges":[]}\n')
    await materialize(payloadDir(root, 'graph', 'plan0001'), new Map([['a', 'A']]))
    expect(await readdir(join(root, 'workflows'))).toEqual(['graph.json'])
  })
})
