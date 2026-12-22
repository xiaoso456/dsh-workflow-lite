import { describe, expect, it } from 'vitest'
import {
  applyRequest,
  categoryItems,
  categoryOf,
  defaultImportChoice,
  defaultPacked,
  defaultVersions,
  exportGroups,
  fromBase64,
  importSummary,
  leftAbsolute,
  memoryActionOf,
  packedBytes,
  skillAction,
  skillChoices,
  skillDestination,
  splitCategories,
  toBase64,
} from '../../src/client/model/pack.ts'
import { choicePlaces } from '../../src/client/model/packChoices.ts'
import {
  defaultTriggerPick,
  packsAnySecrets,
  toggleTrigger,
  triggerBytes,
  triggerRequest,
} from '../../src/client/model/packTriggers.ts'
import type {
  PackImportPreview,
  PackScanItem,
  PackScanResponse,
  PackSkillPreview,
  PackTrigger,
} from '../../src/shared/pack.ts'
import type { VersionEntry } from '../../src/shared/types.ts'

function version(n: number, extra: Partial<VersionEntry> = {}): VersionEntry {
  return { n, createdAt: n, note: '', nodeCount: 1, current: false, ...extra }
}

function item(key: string, state: PackScanItem['state'], extra: Partial<PackScanItem> = {}) {
  return { key, kind: 'file' as const, value: key, state, versions: [1], ...extra }
}

const scan: PackScanResponse = {
  name: 'w',
  choices: [],
  triggers: [],
  triggerScripts: null,
  items: [
    item('a', 'pack', { bytes: 100 }),
    item('b', 'pack', { bytes: 50 }),
    item('s', 'pack', { kind: 'skill', bytes: 7 }),
    item('m', 'missing'),
    item('r', 'relative'),
    item('x', 'assets'),
    item('o', 'output'),
  ],
  assets: { location: '/d/assets/w', files: 2, bytes: 1000 },
  roots: [],
  limit: 10_000,
}

function skill(state: PackSkillPreview['state'], overwritable = true): PackSkillPreview {
  return {
    name: `k-${state}`,
    source: 'user',
    files: [{ path: 'SKILL.md', bytes: 3 }],
    bytes: 3,
    state,
    target: `/h/.agents/skills/k-${state}`,
    overwritable,
    rename: `k-${state}-2`,
  }
}

const preview: PackImportPreview = {
  token: 't',
  format: 1,
  plugin: '1.0.0',
  exportedAt: '',
  name: 'w',
  current: 2,
  versions: [
    { n: 1, createdAt: 0, note: '', nodeCount: 1 },
    { n: 2, createdAt: 0, note: '', nodeCount: 1 },
  ],
  exists: true,
  unsaved: false,
  suggested: 'w-2',
  assetsRoot: '/d/assets',
  assets: [
    { path: 'a.md', bytes: 1 },
    { path: 'b.md', bytes: 1 },
  ],
  clashes: ['a.md'],
  skillsRoot: '/h/.agents/skills',
  skills: [
    skill('new'),
    skill('same'),
    skill('different'),
    { ...skill('different', false), name: 'k-far' },
  ],
  memories: [
    { id: 'w', type: 'workflow', name: '', files: 2, bytes: 9, exists: false, rename: 'w' },
    {
      id: 'w-review',
      type: 'step',
      name: '审查',
      files: 0,
      bytes: 0,
      exists: true,
      existingName: '本机的审查',
      rename: 'w-review-2',
    },
  ],
  external: [],
  triggers: {
    cards: [
      { node: 'tick', label: '', kind: 'schedule', enabled: true, gaps: [] },
      { node: 'hook', label: '收信', kind: 'http', enabled: true, gaps: [{ kind: 'workspace' }] },
      { node: 'later', label: '', kind: 'listen', enabled: false, gaps: [] },
    ],
    secrets: 0,
  },
}

describe('导出', () => {
  it('defaultVersions：优先 current，否则最新有效版，跳过 invalid', () => {
    expect(defaultVersions([version(1), version(2, { current: true }), version(3)])).toEqual([2])
    expect(defaultVersions([version(1), version(4, { invalid: true }), version(3)])).toEqual([3])
    expect(defaultVersions([])).toEqual([])
  })

  it('exportGroups / 记忆分类 / packedBytes / leftAbsolute', () => {
    const groups = exportGroups(scan)
    expect(groups.packable.map((e) => e.key)).toEqual(['a', 'b', 's'])
    expect(groups.blocked.map((e) => e.key)).toEqual(['m'])
    expect(groups.kept.map((e) => e.key)).toEqual(['r'])
    expect(groups.assets.map((e) => e.key)).toEqual(['x'])
    expect(groups.outputs.map((e) => e.key)).toEqual(['o'])
    expect(packedBytes(scan, new Set(['a', 's']))).toBe(1107)
    expect(leftAbsolute(scan, new Set(['a']))).toBe(2)

    const withMemory: PackScanResponse = {
      ...scan,
      items: [
        ...scan.items,
        item('mem', 'memory', {
          kind: 'folder',
          value: '{memory}/w',
          bytes: 20,
          memory: { id: 'w', name: '', type: 'workflow' },
        }),
        item('gone', 'missing', { kind: 'folder', value: '{memory}/gone' }),
      ],
    }
    const memItem = withMemory.items.find((e) => e.key === 'mem') as PackScanItem
    expect(categoryOf(memItem)).toBe('memory')
    expect(categoryItems(withMemory, 'memory')).toMatchObject({
      packable: [{ key: 'mem' }],
      others: [{ key: 'gone' }],
    })
    expect(categoryItems(withMemory, 'folder').packable).toEqual([])
    expect([...defaultPacked(withMemory)]).toEqual(['a', 'b', 's', 'mem'])
    expect(packedBytes(withMemory, new Set(['mem']))).toBe(1020)
    expect(leftAbsolute(withMemory, new Set(['a', 'b']))).toBe(1)
  })
})

describe('splitCategories', () => {
  const kinds = (items: PackScanItem[]) => splitCategories({ ...scan, items })

  it('用到的按固定顺序列出，没用到的只报名字；打不进包但用到了的也算用到', () => {
    expect(
      kinds([item('x', 'missing', { kind: 'folder' }), item('s', 'pack', { kind: 'skill' })]),
    ).toEqual({ used: ['skill', 'folder'], unused: ['file', 'memory'] })
  })

  it('只有资料目录里的文件、产出：不列，也不说没用到', () => {
    expect(kinds([item('x', 'assets'), item('o', 'output', { kind: 'folder' })])).toEqual({
      used: [],
      unused: ['skill', 'memory'],
    })
  })

  it('MCP 用到才列，没用到不报名字', () => {
    expect(kinds([]).unused).toEqual(['skill', 'file', 'folder', 'memory'])
    expect(kinds([item('m', 'host', { kind: 'mcp' })])).toEqual({
      used: ['mcp'],
      unused: ['skill', 'file', 'folder', 'memory'],
    })
  })
})

describe('导入', () => {
  it('skillChoices / skillAction（不可覆盖回落） / skillDestination', () => {
    expect(skillChoices(skill('new'))).toEqual(['install', 'skip'])
    expect(skillChoices(skill('same'))).toEqual(['skip'])
    expect(skillChoices(skill('different'))).toEqual(['skip', 'overwrite', 'rename'])
    expect(skillChoices(skill('different', false))).toEqual(['skip', 'rename'])

    const choice = defaultImportChoice(preview)
    expect(choice).toMatchObject({ mode: 'new', name: 'w-2', assets: 'local', versions: 'latest' })
    expect(preview.skills.map((e) => skillAction(choice.skills, e))).toEqual([
      'install',
      'skip',
      'skip',
      'skip',
    ])
    const odd = { ...choice, skills: { 'k-different': 'overwrite' as const } }
    expect(skillAction(odd.skills, skill('different', false))).toBe('skip')

    expect(skillDestination(preview, skill('new'), 'install')).toBe('/h/.agents/skills/k-new')
    expect(skillDestination(preview, skill('different'), 'rename')).toBe(
      '/h/.agents/skills/k-different-2',
    )
    expect(skillDestination(preview, skill('same'), 'skip')).toBeNull()
  })

  it('触发卡片默认启用（跳过有缺口项）与 HTTP 地址冲突在 new/merge 模式下的区别', () => {
    const choice = defaultImportChoice(preview)
    expect(choice.enable).toEqual(['tick'])
    expect(applyRequest(preview, { ...choice, enable: [] }, {}).enable).toEqual([])
    expect(applyRequest({ ...preview, triggers: null }, choice, {}).enable).toBeUndefined()

    const conflict: PackImportPreview = {
      ...preview,
      triggers: {
        cards: [
          {
            node: 'hook',
            label: '',
            kind: 'http',
            enabled: true,
            gaps: [{ kind: 'hook', hook: 'review', workflow: preview.name }],
          },
        ],
        secrets: 0,
      },
    }
    const cc = defaultImportChoice(conflict)
    expect(applyRequest(conflict, cc, {}).enable).toEqual([])
    expect(applyRequest(conflict, { ...cc, mode: 'merge' }, {}).enable).toEqual(['hook'])
  })

  it('记忆导入策略（create/use/copy）、importSummary 与 applyRequest', () => {
    const choice = defaultImportChoice(preview)
    expect(preview.memories.map((e) => memoryActionOf(choice, e))).toEqual(['create', 'use'])
    expect(memoryActionOf(choice, { ...preview.memories[1], files: 1 })).toBe('copy')
    expect(
      memoryActionOf({ ...choice, memories: { 'w-review': 'copy' } }, preview.memories[1]),
    ).toBe('copy')
    expect(applyRequest(preview, choice, {}).memories).toEqual({ 'w-review': 'use' })

    const custom = {
      mode: 'merge' as const,
      name: 'ignored',
      assets: 'local' as const,
      skills: { 'k-different': 'overwrite' as const },
      memories: { 'w-review': 'copy' as const },
      enable: ['tick'],
      remember: false,
      versions: 'all' as const,
    }
    expect(importSummary(preview, { ...custom, versions: 'latest' }).versions).toBe(1)
    expect(importSummary(preview, custom)).toEqual({
      versions: 2,
      assets: 1,
      skills: 2,
      overwrite: 1,
    })
    expect(applyRequest(preview, custom, { session: 's' })).toEqual({
      token: 't',
      mode: 'merge',
      name: 'w',
      assets: 'local',
      skills: { 'k-new': 'install', 'k-same': 'skip', 'k-different': 'overwrite', 'k-far': 'skip' },
      memories: { 'w-review': 'copy' },
      enable: ['tick'],
      versions: 'all',
      session: 's',
    })
  })
})

describe('导出页触发卡片与会话设置（packTriggers）', () => {
  const card = (node: string, extra: Partial<PackTrigger> = {}): PackTrigger => ({
    node,
    label: node,
    source: { kind: 'http' },
    command: false,
    versions: [1],
    ...extra,
  })

  const trgScan: PackScanResponse = {
    name: 'w',
    items: [],
    assets: null,
    roots: [],
    limit: 10_000,
    choices: [
      { choice: { preset: 'ptc', permission: 'read-only' } },
      { node: 'tick', label: '每天', choice: { permission: 'danger-full-access' } },
    ],
    triggers: [
      card('tick', {
        command: true,
        secrets: { names: ['key.txt'], bytes: 10 },
        data: { files: 2, bytes: 20 },
      }),
      card('hook', { secrets: { names: ['h.txt'], bytes: 5 } }),
    ],
    triggerScripts: { files: 3, bytes: 300 },
  }

  it('缺省不带触发器，开启与勾选/取消卡片级联更新字节数、secrets 与请求体', () => {
    const initial = defaultTriggerPick(trgScan)
    expect(initial.enabled).toBe(false)
    expect(triggerBytes(trgScan, initial)).toBe(0)
    expect(triggerRequest(trgScan, initial)).toEqual({
      triggers: [],
      secrets: [],
      triggerData: [],
      triggerChoices: [],
    })

    let pick = { ...initial, enabled: true }
    expect(triggerBytes(trgScan, pick)).toBe(300)
    pick = toggleTrigger(pick, 'secrets', 'tick', true)
    pick = toggleTrigger(pick, 'data', 'tick', true)
    pick = toggleTrigger(pick, 'secrets', 'hook', true)
    pick.choices = new Map([
      ['tick', { model: true, preset: false, permission: false }],
      ['hook', { model: true, preset: false, permission: false }],
    ])
    expect(triggerBytes(trgScan, pick)).toBe(300 + 10 + 20 + 5)
    expect(packsAnySecrets(trgScan, pick)).toBe(true)
    expect(packsAnySecrets(trgScan, { ...pick, enabled: false })).toBe(false)

    pick = toggleTrigger(pick, 'keep', 'tick', false)
    expect(triggerBytes(trgScan, pick)).toBe(5)
    expect(triggerRequest(trgScan, pick)).toEqual({
      triggers: ['hook'],
      secrets: ['hook'],
      triggerData: [],
      triggerChoices: [{ node: 'hook', choice: { model: true, preset: false, permission: false } }],
    })
  })

  it('choicePlaces 按字段投影工作流与触发卡片的会话设置', () => {
    expect(choicePlaces(trgScan.choices, 'model')).toEqual([])
    expect(choicePlaces(trgScan.choices, 'preset').map((p) => p.choice)).toEqual([
      { preset: 'ptc' },
    ])
    expect(choicePlaces(trgScan.choices, 'permission').map((p) => [p.spot.node, p.choice])).toEqual(
      [
        [undefined, { permission: 'read-only' }],
        ['tick', { permission: 'danger-full-access' }],
      ],
    )
  })
})

describe('base64', () => {
  it('大于 64KB 分块编解码来回一致', () => {
    const bytes = new Uint8Array(70_000).map((_, index) => index % 256)
    expect(fromBase64(toBase64(bytes))).toEqual(bytes)
  })
})
