import { readdirSync, readFileSync } from 'node:fs'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  getDisplayLook,
  readDisplayLook,
  resetDisplayLookCache,
  setDisplayLook,
} from '../../src/client/app/displayLook.ts'
import {
  getThemeChoice,
  readThemeChoice,
  resetThemeCache,
  setThemeChoice,
} from '../../src/client/app/theme.ts'
import {
  DARK_THEME_IDS,
  LIGHT_THEME_IDS,
  THEMES,
  type ThemeId,
  type ThemeTokens,
  themeLook,
  themeStyle,
} from '../../src/client/model/themes.ts'

const channels = (hex: string): number[] =>
  [1, 3, 5].map((i) => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
const linear = (c: number): number => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)

function luminance(hex: string): number {
  const [r, g, b] = channels(hex).map(linear) as [number, number, number]
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** OKLab 色差（×100）。 */
function deltaE(a: string, b: string): number {
  const lab = (hex: string): number[] => {
    const [r, g, bl] = channels(hex).map(linear) as [number, number, number]
    const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * bl)
    const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * bl)
    const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * bl)
    return [
      0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
      1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
      0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
    ]
  }
  const [x, y] = [lab(a), lab(b)] as [number[], number[]]
  return Math.hypot(...x.map((v, i) => v - (y[i] as number))) * 100
}

const LINES = ['always', 'pass', 'fail', 'custom', 'produce', 'update', 'read'] as const
const ICONS = [
  'cBlue',
  'cGreen',
  'cAmber',
  'cCoral',
  'cTeal',
  'cPink',
  'cOlive',
  'cViolet',
  'cSlate',
] as const
const ALL: readonly ThemeId[] = [...LIGHT_THEME_IDS, ...DARK_THEME_IDS]

describe('配色主题：每套都看得清', () => {
  it.each(ALL)('%s：文字、强调色、语义色、线色、步骤色在面板上过 4.5:1', (id) => {
    const p = THEMES[id]
    const onPanel: (keyof ThemeTokens)[] = [
      'text',
      'text2',
      'text3',
      'accentText',
      'danger',
      'warn',
      'ok',
      'ask',
      ...LINES,
      ...ICONS,
    ]
    for (const key of onPanel) {
      expect(contrast(p[key] as string, p.panel), `${key} 在面板上`).toBeGreaterThanOrEqual(4.5)
    }
    expect(contrast(p.text3, p.fill), '第三级文字在输入框底上').toBeGreaterThanOrEqual(4.5)
    expect(contrast(p.accentOn, p.accent), '主按钮上的字').toBeGreaterThanOrEqual(4.5)
    expect(contrast(p.file, p.fileSurface), '资源卡上的字').toBeGreaterThanOrEqual(4.5)
    expect(contrast(p.text3, p.canvas), '关着的开关在画布上').toBeGreaterThanOrEqual(3)
    expect(contrast(p.text3, p.fillStrong), '关着的旋钮在轨道上').toBeGreaterThanOrEqual(3)
    for (const key of LINES) {
      expect(contrast(p[key], p.canvas), `${key} 线在画布上`).toBeGreaterThanOrEqual(3)
    }
  })

  it.each(ALL)('%s：七种线两两分得开（OKLab ΔE ≥ 8）', (id) => {
    const p = THEMES[id]
    for (let i = 0; i < LINES.length; i += 1) {
      for (let j = i + 1; j < LINES.length; j += 1) {
        const [a, b] = [LINES[i], LINES[j]] as [(typeof LINES)[number], (typeof LINES)[number]]
        expect(deltaE(p[a], p[b]), `${a} ↔ ${b}`).toBeGreaterThanOrEqual(8)
      }
    }
  })

  it('亮色档面亮、暗色档面暗，CSS 变量齐全且透明度带百分号', () => {
    for (const id of LIGHT_THEME_IDS) expect(luminance(THEMES[id].panel)).toBeGreaterThan(0.7)
    for (const id of DARK_THEME_IDS) expect(luminance(THEMES[id].panel)).toBeLessThan(0.1)

    const ui = new URL('../../src/client/ui/', import.meta.url)
    const canvasFiles = readdirSync(new URL('canvas/', ui), { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.module.css'))
      .map((file) => `canvas/${file.replaceAll('\\', '/')}`)
    const shellFiles = ['shell', 'chrome'].flatMap((dir) =>
      readdirSync(new URL(`${dir}/`, ui), { encoding: 'utf8' })
        .filter((file) => file.endsWith('.module.css'))
        .map((file) => `${dir}/${file}`),
    )
    const css = [...shellFiles, ...canvasFiles]
      .map((file) => readFileSync(new URL(file, ui), 'utf8'))
      .join('\n')
    const used = new Set([...css.matchAll(/var\((--wl-[ld]-[a-z0-9-]+)\)/gu)].map((m) => m[1]))
    const style = themeStyle('white', 'slate')
    expect(used.size).toBeGreaterThan(40)
    for (const name of used) expect(style[name as string], name).toBeDefined()
    expect(String(style['--wl-d-line-strong-alpha'])).toMatch(/%$/)
  })
})

describe('主题与看板外观持久化', () => {
  let store: Map<string, string>
  beforeEach(() => {
    store = new Map()
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
        removeItem: (key: string) => void store.delete(key),
      },
    })
    resetThemeCache()
    resetDisplayLookCache()
  })
  afterEach(() => vi.unstubAllGlobals())

  it('主题选择读写、局部更新、坏值/废值回退与瑞士形开关', () => {
    expect(readThemeChoice()).toEqual({ light: 'white', dark: 'slate' })
    setThemeChoice({ dark: 'umber' })
    expect(getThemeChoice()).toEqual({ light: 'white', dark: 'umber' })
    resetThemeCache()
    expect(readThemeChoice()).toEqual({ light: 'white', dark: 'umber' })
    setThemeChoice({ dark: 'slate' })
    expect(store.size).toBe(0)

    store.set('workflow-lite.theme', JSON.stringify({ light: 'paper', dark: 'neon' }))
    expect(readThemeChoice()).toEqual({ light: 'white', dark: 'slate' })
    store.set('workflow-lite.theme', 'not json')
    expect(readThemeChoice()).toEqual({ light: 'white', dark: 'slate' })

    expect(themeLook('light', 'swiss')).toBe('swiss')
    expect(themeLook('dark', 'swiss')).toBeUndefined()
    expect(themeLook('light', 'white')).toBeUndefined()
  })

  it('看板外观读写与默认值清理', () => {
    expect(readDisplayLook()).toBe('clear')
    store.set('workflow-lite.displayLook', 'neon')
    expect(readDisplayLook()).toBe('clear')
    setDisplayLook('card')
    resetDisplayLookCache()
    expect(getDisplayLook()).toBe('card')
    setDisplayLook('clear')
    expect(store.size).toBe(0)
  })
})
