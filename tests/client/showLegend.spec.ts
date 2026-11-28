import { describe, expect, it } from 'vitest'
import { showLegendKeys } from '../../src/client/model/showLegend.ts'

type Lines = Parameters<typeof showLegendKeys>[0]['lines']
const line = (over: Record<string, unknown>) =>
  ({
    when: 'always',
    condition: undefined,
    label: undefined,
    back: false,
    orderOnly: false,
    note: undefined,
    ...over,
  }) as unknown as Lines[number]

describe('展示画布的图例只写这张图上有的', () => {
  it('没有线：什么都不写', () => {
    expect(showLegendKeys({ lines: [], links: [] })).toEqual([])
  })

  it('无条件的线、三种条件、只管先后、交接气泡、悬停虚线各按有没有写，顺序固定', () => {
    const keys = showLegendKeys({
      lines: [
        line({}),
        line({ when: 'fail', condition: 'fail' }),
        line({ when: 'pass', condition: 'pass', note: '带上审查意见' }),
        line({ when: 'custom', condition: '覆盖率够了' }),
        line({ orderOnly: true }),
      ],
      links: [
        { access: 'update' },
        { access: 'read' },
        { access: 'board' },
      ] as unknown as Parameters<typeof showLegendKeys>[0]['links'],
    })
    expect(keys).toEqual([
      'tint',
      'passFace',
      'failFace',
      'customFace',
      'order',
      'bubble',
      'read',
      'update',
    ])
  })

  it('只有条件线时不写无条件的那一种', () => {
    expect(
      showLegendKeys({ lines: [line({ when: 'pass', condition: 'pass' })], links: [] }),
    ).toEqual(['passFace'])
  })
})
