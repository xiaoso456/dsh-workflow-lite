/**
 * skill `workflow-trigger` 随包发布的目录、注册与脚本语法守卫。
 */

import { execFileSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import {
  registerTriggerSkill,
  TRIGGER_SKILL,
  TRIGGER_SKILL_PATH,
  triggerSkillDir,
} from '../../src/host/triggerSkill.ts'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))
const DIR = join(ROOT, TRIGGER_SKILL_PATH)

function files(dir = DIR): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory()
      ? files(join(dir, entry.name))
      : entry.name.endsWith('.md')
        ? [relative(DIR, join(dir, entry.name)).replaceAll('\\', '/')]
        : [],
  )
}

const read = (rel: string): string => readFileSync(join(DIR, rel), 'utf8')
const main = read('SKILL.md')

describe('skill workflow-trigger', () => {
  it('注册取随包 SKILL.md 并配置 resourceBase 与 package.json files 打包规则', () => {
    expect(triggerSkillDir()).toBe(DIR)
    let registered: Record<string, unknown> | undefined
    const ctx = {
      skills: {
        register: (skill: Record<string, unknown>) => {
          registered = skill
          return () => {}
        },
      },
    }
    expect(typeof registerTriggerSkill(ctx as never)).toBe('function')
    expect(registered).toMatchObject({
      name: TRIGGER_SKILL,
      content: main,
      resourceBase: { kind: 'directory', path: DIR },
    })

    const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
      files: string[]
    }
    expect(manifest.files).toContain(`${TRIGGER_SKILL_PATH.replaceAll('\\', '/')}/**/*.md`)
    expect(manifest.files).toContain(`${TRIGGER_SKILL_PATH.replaceAll('\\', '/')}/kit/*.mjs`)
  })

  it('SKILL.md 与参考文件引用的相对 .md 文件全部存在且相互可达', () => {
    const present = new Set(files())
    const named = new Set(
      [...main.matchAll(/`((?:examples\/)?[\w-]+\.md)`/gu)].map((match) => match[1] as string),
    )
    for (const file of named) expect(present.has(file), file).toBe(true)
    for (const file of present) {
      if (file !== 'SKILL.md') expect(named.has(file), file).toBe(true)
      for (const match of read(file).matchAll(/`((?:\.\.\/|examples\/)?[\w-]+\.md)`/gu)) {
        expect(present.has(match[1] as string), `${file} -> ${match[1]}`).toBe(true)
      }
    }
  })

  it('kit/watch.mjs 通过语法检查并导出所有文档示例导入的函数', () => {
    execFileSync(process.execPath, ['--check', join(DIR, 'kit', 'watch.mjs')], { stdio: 'pipe' })
    const kit = read('kit/watch.mjs')
    let imports = 0
    for (const file of files()) {
      for (const match of read(file).matchAll(/import \{([^}]+)\} from '\.\.\/watch\.mjs'/gu)) {
        for (const name of (match[1] as string)
          .split(',')
          .map((item) => item.trim())
          .filter((name) => /^[A-Za-z_$][\w$]*$/u.test(name))) {
          imports += 1
          expect(kit, `${file} imports ${name}`).toMatch(
            new RegExp(`export (async )?(function|const) ${name}\\b`, 'u'),
          )
        }
      }
    }
    expect(imports).toBeGreaterThan(10)
  })

  it('文档内示例 JS 代码块均通过 node --check', () => {
    const scratch = mkdtempSync(join(tmpdir(), 'wl-trigger-skill-'))
    try {
      let count = 0
      for (const file of files()) {
        for (const match of read(file).matchAll(/```js\n([\s\S]*?)```/gu)) {
          const path = join(scratch, `${String(count++)}.mjs`)
          writeFileSync(path, match[1] as string)
          execFileSync(process.execPath, ['--check', path], { stdio: 'pipe' })
        }
      }
      expect(count).toBeGreaterThan(5)
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  })
})
