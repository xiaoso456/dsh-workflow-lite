/**
 * 派生图的用户设置：写 → 读回、坏文件回 undefined、`.`（工作区根目录）存得下、文件名安全。
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  derivedSettingsPath,
  derivedSettingsSlug,
  readDerivedSettings,
  saveDerivedSettings,
} from '../../../src/host/store/derivedSettings.ts'
import { WORKSPACE_ROOT } from '../../../src/shared/outputPaths.ts'

let dataDir: string

beforeEach(async () => {
  dataDir = await mkdtemp(join(tmpdir(), 'wl-derived-settings-'))
})

afterEach(async () => {
  await rm(dataDir, { recursive: true, force: true })
})

describe('derivedSettings：写 → 读回', () => {
  it('没有文件 = 没配（undefined），写了之后所有用户改得动的键都回来', async () => {
    expect(await readDerivedSettings(dataDir, '演示任务')).toBeUndefined()

    await saveDerivedSettings(dataDir, '演示任务', {
      outputRoot: 'out/review',
      mode: 'subagent',
      reuse: 'fresh',
      setGoal: false,
      runState: true,
    })

    expect(await readDerivedSettings(dataDir, '演示任务')).toEqual({
      outputRoot: 'out/review',
      mode: 'subagent',
      reuse: 'fresh',
      setGoal: false,
      runState: true,
    })
    // 存在 `derived-settings/<图名>.json`，不是 `workflows/`（派生图仍不落盘）。
    expect(relative(dataDir, derivedSettingsPath(dataDir, '演示任务'))).toBe(
      join('derived-settings', '演示任务.json'),
    )
  })

  it('全默认值写一份 `{}`，读回仍是 undefined', async () => {
    await saveDerivedSettings(dataDir, '演示任务', undefined)
    expect(await readDerivedSettings(dataDir, '演示任务')).toBeUndefined()
    expect(JSON.parse(await readFile(derivedSettingsPath(dataDir, '演示任务'), 'utf8'))).toEqual({})
  })
})

describe('derivedSettings：`.`（工作区根目录）存得下', () => {
  it('写 `.` 读回还是 `.`——和「没配」（undefined）区分开', async () => {
    await saveDerivedSettings(dataDir, '演示任务', { outputRoot: WORKSPACE_ROOT })

    expect((await readDerivedSettings(dataDir, '演示任务'))?.outputRoot).toBe(WORKSPACE_ROOT)
    // 文件里是原样的 `.`，不是被规范化掉的「没配」。
    expect(await readFile(derivedSettingsPath(dataDir, '演示任务'), 'utf8')).toContain(
      '"outputRoot": "."',
    )
  })

  it('空串（清空输入框 = 没配）不写这个键', async () => {
    await saveDerivedSettings(dataDir, '演示任务', { outputRoot: '', runState: true })
    expect(await readDerivedSettings(dataDir, '演示任务')).toEqual({ runState: true })
  })
})

describe('derivedSettings：坏文件 / 坏形状', () => {
  const seed = async (text: string): Promise<void> => {
    const file = derivedSettingsPath(dataDir, '演示任务')
    await mkdir(dirname(file), { recursive: true })
    await writeFile(file, text)
  }

  it('坏 JSON 回 undefined（不抛）', async () => {
    await seed('{ 不是 JSON')
    expect(await readDerivedSettings(dataDir, '演示任务')).toBeUndefined()
  })

  it('形状不对（数组 / 顶层不是对象）回 undefined', async () => {
    await seed('[1, 2, 3]')
    expect(await readDerivedSettings(dataDir, '演示任务')).toBeUndefined()
    await seed('"文字"')
    expect(await readDerivedSettings(dataDir, '演示任务')).toBeUndefined()
  })
})

describe('derivedSettings：文件名安全', () => {
  it('图名里的 `/`、`:` 等换成 `-`：设置文件不会写到别的目录', () => {
    expect(derivedSettingsSlug('任务/一')).toBe('任务-一')
    expect(derivedSettingsSlug('a:b')).toBe('a-b')
    expect(derivedSettingsSlug('..')).toBe('graph')
    expect(derivedSettingsSlug('')).toBe('graph')
    const path = derivedSettingsPath(dataDir, '任务/一')
    expect(relative(dataDir, path)).toBe(join('derived-settings', '任务-一.json'))
  })

  it('同一张图（含 `/` 的图名）写进去、按原名读得回来', async () => {
    await saveDerivedSettings(dataDir, '任务/一', { runState: true })
    expect(await readDerivedSettings(dataDir, '任务/一')).toEqual({ runState: true })
  })
})
