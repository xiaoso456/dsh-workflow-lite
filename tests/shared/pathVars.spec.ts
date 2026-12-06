/**
 * 路径变量（`src/shared/pathVars.ts`）与产出根目录（`src/shared/outputPaths.ts`）：
 * `{workflow}`、`{instance}`、`{skill}`、`{workspace}` 的认、拼、换，旧写法 `{assets}` 的兼容。
 */

import { describe, expect, it } from 'vitest'
import { MAX_ROOT_CODEPOINTS } from '../../src/shared/limits.ts'
import { readDocument } from '../../src/shared/model.ts'
import {
  bindRoot,
  checkOutputRoot,
  isAbsoluteRoot,
  normalizeRoot,
  resolveItemPath,
  resolveOutputPath,
} from '../../src/shared/outputPaths.ts'
import {
  bindInstance,
  bindWorkflowPath,
  bindWorkspacePath,
  bindWorkspaceVar,
  hasInstanceVar,
  hasWorkspaceVar,
  isSkillPath,
  isWorkflowPath,
  isWorkspacePath,
  skillPath,
  upgradeWorkflowPath,
  workflowPath,
  workflowRelative,
} from '../../src/shared/pathVars.ts'
import { bindDirs } from '../../src/shared/resources.ts'
import { RESOURCE_TYPE, type WorkflowDocument } from '../../src/shared/types.ts'

describe('{workflow}：认路径、拼路径', () => {
  it('认得变量本身与下属路径，workflowRelative 与 workflowPath 互逆', () => {
    expect(isWorkflowPath('{workflow}')).toBe(true)
    expect(isWorkflowPath(' {workflow}/a.md ')).toBe(true)
    expect(isWorkflowPath('{workflow}\\a.md')).toBe(true)
    expect(isWorkflowPath('{workflow}x/a.md')).toBe(false)
    expect(isWorkflowPath('docs/{workflow}/a.md')).toBe(false)

    expect(workflowRelative('{workflow}/./a//b.md')).toBe('a/b.md')
    expect(workflowRelative('{workflow}\\a\\b.md')).toBe('a/b.md')
    expect(workflowRelative('{workflow}')).toBe('')
    expect(workflowPath('a//b.md')).toBe('{workflow}/a/b.md')
    expect(workflowPath('/a.md')).toBe('{workflow}/a.md')
    expect(workflowPath('')).toBe('{workflow}')
    expect(workflowPath(workflowRelative('{workflow}/x/y'))).toBe('{workflow}/x/y')
  })

  it('不拼产出根目录，bindWorkflowPath 替换变量并保持普通路径不动', () => {
    expect(resolveOutputPath('out', '{workflow}/./a//b.md')).toBe('{workflow}/a/b.md')
    expect(resolveItemPath('out', '{workflow}', true)).toBe('{workflow}')
    expect(bindWorkflowPath('{workflow}/a/b.md', 'C:\\data\\assets\\w')).toBe(
      'C:/data/assets/w/a/b.md',
    )
    expect(bindWorkflowPath('{workflow}', '/data/assets/w/')).toBe('/data/assets/w/')
    expect(bindWorkflowPath('{workflow}/a.md', '{skill}/assets')).toBe('{skill}/assets/a.md')
    expect(bindWorkflowPath('docs/a.md', '/x')).toBe('docs/a.md')
  })
})

describe('{workflow} 的旧写法 {assets}', () => {
  it('识别、替换、upgradeWorkflowPath，以及读图只升级文件与文件夹项', () => {
    expect(isWorkflowPath('{assets}/a.md')).toBe(true)
    expect(isWorkflowPath('{assets}x/a.md')).toBe(false)
    expect(workflowRelative('{assets}/a.md')).toBe('a.md')
    expect(resolveOutputPath('out', '{assets}/./a.md')).toBe('{workflow}/a.md')
    expect(bindWorkflowPath('{assets}/a.md', '/data/assets/w')).toBe('/data/assets/w/a.md')

    expect(upgradeWorkflowPath(' {assets}\\a.md')).toBe('{workflow}\\a.md')
    expect(upgradeWorkflowPath('{assets}')).toBe('{workflow}')
    expect(upgradeWorkflowPath('{workflow}/a.md')).toBe('{workflow}/a.md')
    expect(upgradeWorkflowPath('docs/{assets}/a.md')).toBe('docs/{assets}/a.md')

    const text = JSON.stringify({
      nodes: [
        {
          id: 'r',
          type: RESOURCE_TYPE,
          position: { x: 0, y: 0 },
          data: {
            items: [
              { kind: 'file', value: '{assets}/memory/m.md' },
              { kind: 'folder', value: '{assets}/memory/m' },
              { kind: 'text', value: '{assets}/a.md' },
            ],
          },
        },
      ],
      edges: [],
    })
    expect(readDocument(text).document?.nodes[0]?.data).toMatchObject({
      items: [
        { kind: 'file', value: '{workflow}/memory/m.md' },
        { kind: 'folder', value: '{workflow}/memory/m' },
        { kind: 'text', value: '{assets}/a.md' },
      ],
    })
  })
})

describe('bindDirs：整张图', () => {
  it('只换文件与文件夹里的变量、不改原对象，无变量时返回同一引用', () => {
    const document: WorkflowDocument = {
      nodes: [
        {
          id: 'r',
          type: RESOURCE_TYPE,
          position: { x: 0, y: 0 },
          data: {
            items: [
              { kind: 'file', value: '{workflow}/a.md' },
              { kind: 'text', value: '{workflow}/a.md' },
              { kind: 'folder', value: '{memory}/notes' },
            ],
          },
        },
      ],
      edges: [],
      viewport: { x: 0, y: 0, zoom: 1 },
    }
    const bound = bindDirs(document, { workflow: '/data/assets/w', memory: '/data/memories' })
    expect(bound.nodes[0]?.data).toMatchObject({
      items: [
        { kind: 'file', value: '/data/assets/w/a.md' },
        { kind: 'text', value: '{workflow}/a.md' },
        { kind: 'folder', value: '/data/memories/notes' },
      ],
    })
    expect(bindDirs(document, { memory: '/m' }).nodes[0]?.data).toMatchObject({
      items: [
        { kind: 'file', value: '{workflow}/a.md' },
        { kind: 'text', value: '{workflow}/a.md' },
        { kind: 'folder', value: '/m/notes' },
      ],
    })
    expect(JSON.stringify(document)).toContain('{workflow}/a.md')
    const plain = { ...document, nodes: [] }
    expect(bindDirs(plain, { workflow: '/x', memory: '/y' })).toBe(plain)
  })
})

describe('{instance} / {skill} / {workspace}', () => {
  it('{instance} 与 bindRoot', () => {
    expect(hasInstanceVar('.workflow-lite/runs/{instance}/out')).toBe(true)
    expect(hasInstanceVar('out')).toBe(false)
    expect(bindInstance('{instance}/a/{instance}.md', 'r1')).toBe('r1/a/r1.md')
    expect(bindInstance('out', 'r1')).toBe('out')
    expect(bindRoot('.workflow-lite/runs/{instance}/out/', 'r1')).toBe('.workflow-lite/runs/r1/out')
    expect(bindRoot('{instance}', '')).toBe('.')
  })

  it('{skill} 与 {workspace}', () => {
    expect(isSkillPath('{skill}/steps/a.md')).toBe(true)
    expect(isSkillPath('{skill}')).toBe(true)
    expect(isSkillPath('{skills}/a.md')).toBe(false)
    expect(skillPath('steps/a.md')).toBe('{skill}/steps/a.md')
    expect(skillPath('')).toBe('{skill}')
    expect(resolveOutputPath('out', '{skill}/assets//a.md')).toBe('{skill}/assets/a.md')

    expect(hasWorkspaceVar('git -C "{workspace}" log')).toBe(true)
    expect(bindWorkspaceVar('git -C "{workspace}" log {workspace}/a', 'D:\\repo')).toBe(
      'git -C "D:/repo" log D:/repo/a',
    )
    expect(isWorkspacePath('{workspace}/logs')).toBe(true)
    expect(isWorkspacePath('x/{workspace}')).toBe(false)
    expect(bindWorkspacePath('{workspace}//logs', 'D:\\repo')).toBe('D:/repo/logs')
    expect(bindWorkspacePath('{workspace}', 'D:\\repo')).toBe('D:/repo')
    expect(bindWorkspacePath('D:/other', 'D:\\repo')).toBe('D:/other')
  })
})

describe('产出根目录（outputPaths）', () => {
  it('normalizeRoot：空白/. 转 undefined，折叠斜杠与 ..，保留驱动器/UNC/根', () => {
    for (const root of [undefined, '', '   ', '.', './']) {
      expect(normalizeRoot(root)).toBeUndefined()
    }
    expect(normalizeRoot('out//sub/./')).toBe('out/sub')
    expect(normalizeRoot('docs\\out\\\\')).toBe('docs/out')
    expect(normalizeRoot('a/b/../c')).toBe('a/c')
    expect(normalizeRoot('../shared/out/')).toBe('../shared/out')
    expect(normalizeRoot('d:\\work\\out\\')).toBe('D:/work/out')
    expect(normalizeRoot('\\\\srv\\share\\out')).toBe('//srv/share/out')
    expect(normalizeRoot('/')).toBe('/')
    expect(normalizeRoot('C:/')).toBe('C:/')
    expect(normalizeRoot('/var/tmp/')).toBe('/var/tmp')
  })

  it('normalizeRoot：写盘时保留 `.`（keepWorkspaceRoot，与「没配」区分）', () => {
    // 明确要工作区根目录（`.`）与没配（空串）是两件事：写路径要存得下前者。
    expect(normalizeRoot('.', true)).toBe('.')
    expect(normalizeRoot('./', true)).toBe('.')
    expect(normalizeRoot('  .  ', true)).toBe('.')
    for (const root of [undefined, '', '   ']) {
      expect(normalizeRoot(root, true)).toBeUndefined()
    }
    // 写路径的其他写法与不传参数时一致。
    expect(normalizeRoot('out//sub/./', true)).toBe('out/sub')
    expect(normalizeRoot('a/b/../c', true)).toBe('a/c')
  })

  it('resolveOutputPath / resolveItemPath / isAbsoluteRoot', () => {
    expect(resolveOutputPath(undefined, './docs/plan.md')).toBe('docs/plan.md')
    expect(resolveOutputPath('', 'docs\\plan.md')).toBe('docs/plan.md')
    for (const root of ['out', 'out/', './out/', 'out\\', 'out//']) {
      expect(resolveOutputPath(root, 'plan.md'), root).toBe('out/plan.md')
      expect(resolveOutputPath(root, './plan.md'), root).toBe('out/plan.md')
    }
    expect(resolveOutputPath('D:\\work\\out', 'a/b.md')).toBe('D:/work/out/a/b.md')
    expect(resolveOutputPath('/srv/out/', 'plan.md')).toBe('/srv/out/plan.md')
    expect(resolveOutputPath('C:/', 'plan.md')).toBe('C:/plan.md')

    expect(resolveItemPath('out', 'D:\\data\\a.md', true)).toBe('D:/data/a.md')
    expect(resolveItemPath('out', '/etc/x', true)).toBe('/etc/x')
    expect(resolveItemPath('out', 'a.md', true)).toBe('out/a.md')
    expect(resolveItemPath('out', 'src/', false)).toBe('src/')

    expect(isAbsoluteRoot('/x')).toBe(true)
    expect(isAbsoluteRoot('D:/x')).toBe(true)
    expect(isAbsoluteRoot('//srv/share')).toBe(true)
    expect(isAbsoluteRoot('out')).toBe(false)
    expect(isAbsoluteRoot('../out')).toBe(false)
  })

  it('checkOutputRoot：允许合法路径与空串，拦截控制字符、~ 与超长', () => {
    for (const ok of ['', 'out', '../out', 'D:/x', '\\\\srv\\share', '/tmp/x']) {
      expect(checkOutputRoot(ok), ok).toBeNull()
    }
    expect(checkOutputRoot('a\nb')).not.toBeNull()
    expect(checkOutputRoot('~/out')).not.toBeNull()
    expect(checkOutputRoot('a'.repeat(MAX_ROOT_CODEPOINTS + 1))).not.toBeNull()
  })
})
