import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { boardTheme } from '../../src/client/model/boardTheme.ts'
import {
  BOARD_CARD_FONT,
  BOARD_FALLBACK,
  BOARD_SCRIPT,
  BOARD_SKILL_CONTENT,
  BOARD_TEMPLATE,
} from '../../src/host/boardSkill.ts'
import { BOARD_TOKENS, boardVar } from '../../src/shared/board.ts'

describe('skill workflow-board', () => {
  it('后备主题色值、字号与卡片 CSS 一致，模板脚本语法合法且不含硬编码颜色', () => {
    const prefixed = (values: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(values).map(([token, value]) => [`--board-${token}`, value]),
      )
    expect(prefixed(BOARD_FALLBACK.light)).toEqual(boardTheme('light', 'white').vars)
    expect(prefixed(BOARD_FALLBACK.dark)).toEqual(boardTheme('dark', 'slate').vars)

    for (const [token] of BOARD_TOKENS) {
      expect(BOARD_SKILL_CONTENT).toContain(`\`${boardVar(token)}\``)
    }
    expect(BOARD_SKILL_CONTENT).toContain(BOARD_TEMPLATE)

    const rest = BOARD_TEMPLATE.replace(/:root \{[^}]*\}/gu, '')
    expect(rest).not.toMatch(/#[0-9a-f]{3,8}\b|rgba?\(/iu)

    const code = BOARD_SCRIPT.replace(/^<script>/u, '').replace(/<\/script>$/u, '')
    expect(() => new Function(code)).not.toThrow()

    const shell = readFileSync(
      new URL('../../src/client/ui/shell/shell.module.css', import.meta.url),
      'utf8',
    )
    const card = readFileSync(
      new URL('../../src/client/ui/faces/card.module.css', import.meta.url),
      'utf8',
    )
    const px = (name: string) =>
      Number(new RegExp(String.raw`--wl-fs-${name}: (\d+)px`, 'u').exec(shell)?.[1])
    const rule = (name: string) =>
      new RegExp(String.raw`\.${name} \{[^}]*font-size: var\(--wl-fs-(\w+)\)`, 'u').exec(card)?.[1]
    expect(BOARD_CARD_FONT.title).toBe(px(rule('title') ?? ''))
    expect(BOARD_CARD_FONT.body).toBe(px(rule('body') ?? ''))
  })
})
