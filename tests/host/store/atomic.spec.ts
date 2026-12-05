import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import {
  hashOf,
  readFileText,
  removeTree,
  unlinkFile,
  writeFileAtomic,
} from '../../../src/host/store/atomic.ts'

let root = ''

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'wf-atomic-'))
})

afterEach(async () => {
  await rm(root, { recursive: true, force: true })
})

const tempLeftovers = async (dir: string): Promise<string[]> =>
  (await readdir(dir)).filter((name) => name.startsWith('.tmp-'))

describe('atomic 文件助手', () => {
  it('writeFileAtomic 按 UTF-8 原样落盘/覆盖且无 .tmp- 残留；失败抛错并清理临时文件', async () => {
    const target = join(root, 'a.txt')
    const content = '第一行\r\n第二行'
    await writeFileAtomic(target, content)
    expect((await readFile(target)).equals(Buffer.from(content, 'utf8'))).toBe(true)

    await writeFileAtomic(target, 'new')
    expect(await readFile(target, 'utf8')).toBe('new')

    await expect(writeFileAtomic(join(root, 'missing', 'x'), 'x')).rejects.toThrow()
    const dirTarget = join(root, 'a-dir')
    await mkdir(dirTarget)
    await expect(writeFileAtomic(dirTarget, 'x')).rejects.toThrow()
    expect(await tempLeftovers(root)).toEqual([])
  })

  it('readFileText / hashOf / 幂等 unlinkFile 与 removeTree', async () => {
    expect(await readFileText(join(root, 'nope.json'))).toBeNull()
    const dir = join(root, 'sub')
    await mkdir(dir)
    expect(await readFileText(dir)).toBeNull()

    const target = join(dir, 'a.txt')
    await writeFile(target, 'x\r\ny')
    expect(await readFileText(target)).toBe('x\r\ny')

    const h = await hashOf('{"nodes":[]}\n')
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(h).not.toBe(await hashOf('{"nodes":[]}'))

    await unlinkFile(target)
    await unlinkFile(target)
    await removeTree(dir)
    await removeTree(dir)
  })
})
