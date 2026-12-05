/**
 * `src/client/ui/motion/thumb.tsx`：`ListThumbController` 在连点预览、常驻隐藏、画后重测与交接时的状态不变式。
 */
import { describe, expect, it } from 'vitest'
import {
  ListThumbController,
  type Place,
  type ThumbHost,
} from '../../src/client/ui/motion/thumb.tsx'

interface FakeRow {
  id: string
  top: number
  width: number
  height: number
  connected: boolean
}

function createHarness(rows: FakeRow[], initialSelected: FakeRow | null) {
  let listVisible = true
  let selected: FakeRow | null = initialSelected
  const paints: (Place | null)[] = []
  let live = false
  let frameCb: (() => void) | null = null
  let measureCb: (() => void) | null = null
  let placeCalls = 0
  const carryStore = new Map<string, Place>()

  const boxOf = (row: FakeRow): Place => ({
    top: listVisible ? row.top : 0,
    left: 0,
    width: listVisible ? row.width : 0,
    height: listVisible ? row.height : 0,
    hidden: false,
  })

  const host: ThumbHost<FakeRow> = {
    isConnected: (node) => node.connected,
    contains: (node) => rows.includes(node),
    isLaidOut: (node) => listVisible && (node.width > 0 || node.height > 0),
    isListLaidOut: () => listVisible,
    selected: () => selected,
    closestRow: (item) => (rows.includes(item as FakeRow) ? (item as FakeRow) : null),
    placeOf: (node) => {
      placeCalls += 1
      return boxOf(node)
    },
    spots: () => {
      const map = new WeakMap<object, Place>()
      for (const row of rows) map.set(row, boxOf(row))
      return map
    },
    paint: (box) => {
      paints.push(box === null ? null : { ...box })
    },
    setLive: () => {
      live = true
    },
    scheduleFrame: (run) => {
      frameCb = run
      return () => {
        if (frameCb === run) frameCb = null
      }
    },
    afterPaint: (run) => {
      measureCb = run
      return () => {
        if (measureCb === run) measureCb = null
      }
    },
    reducedMotion: () => false,
  }

  const controller = new ListThumbController(host, carryStore)
  return {
    controller,
    paints,
    carryStore,
    get live() {
      return live
    },
    get placeCalls() {
      return placeCalls
    },
    setVisible(v: boolean) {
      listVisible = v
    },
    setSelected(row: FakeRow | null) {
      selected = row
    },
    flushFrame() {
      const fn = frameCb
      frameCb = null
      fn?.()
    },
    flushMeasure() {
      const fn = measureCb
      measureCb = null
      fn?.()
    },
  }
}

function makeRows(): [FakeRow, FakeRow, FakeRow] {
  return [
    { id: 'a', top: 0, width: 300, height: 30, connected: true },
    { id: 'b', top: 31, width: 300, height: 30, connected: true },
    { id: 'c', top: 62, width: 300, height: 30, connected: true },
  ]
}

describe('ListThumbController', () => {
  it('连点预览时立刻跟手，异步重测与旧选中不拉回，真选中追上零重绘', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    h.controller.preview(b, 'switcher')
    expect(h.paints.at(-1)?.top).toBe(31)
    h.controller.preview(c, 'switcher')
    expect(h.paints.at(-1)?.top).toBe(62)

    const paintsBefore = h.paints.length
    h.setSelected(b)
    h.controller.syncPick('switcher')
    h.controller.syncLayout({ layout: 'a,b,c', resized: 1, carry: 'switcher', hasPick: true })
    h.flushMeasure()
    expect(h.paints.length).toBe(paintsBefore)
    expect(h.paints.at(-1)?.top).toBe(62)

    h.setSelected(c)
    h.controller.syncPick('switcher')
    expect(h.paints.length).toBe(paintsBefore)
  })

  it('常驻浮层隐藏期间不写入 0×0 污染缓存，重开提交期沿用 carry 不逼重排', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    h.flushMeasure()

    h.setVisible(false)
    h.setSelected(b)
    h.controller.syncLayout({ layout: 'a,b,c,d', resized: 0, carry: 'switcher', hasPick: true })
    h.controller.syncPick('switcher')
    h.flushMeasure()
    expect(h.paints.at(-1)?.width).toBe(300)
    expect(h.carryStore.get('switcher')?.width).toBe(300)

    const callsBeforeReopen = h.placeCalls
    h.setVisible(true)
    h.controller.syncLayout({ layout: 'a,b,c,d', resized: 1, carry: 'switcher', hasPick: true })
    expect(h.placeCalls).toBe(callsBeforeReopen)
    h.flushMeasure()
    expect(h.paints.at(-1)).toMatchObject({ top: 31, width: 300, height: 30, hidden: false })
  })

  it('隐藏态切到可见行时立即现身，spots 未就绪换选与 settle 均正常对齐', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], null)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: undefined, hasPick: true })
    h.setSelected(b)
    h.controller.syncPick(undefined)
    expect(h.paints.at(-1)).toMatchObject({ top: 31, hidden: false })

    h.setSelected(null)
    h.controller.syncPick(undefined)
    expect(h.paints.at(-1)?.hidden).toBe(true)

    h.controller.preview(c, undefined)
    expect(h.paints.at(-1)).toMatchObject({ top: 62, hidden: false })
    h.setSelected(a)
    h.controller.settle(undefined)
    expect(h.paints.at(-1)?.top).toBe(0)
  })

  it('已缓存 spots 时换选与预览不触发额外 placeOf 读取', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: undefined, hasPick: true })
    h.flushFrame()
    h.flushMeasure()
    const afterInit = h.placeCalls

    h.controller.preview(b, undefined)
    h.setSelected(b)
    h.controller.syncPick(undefined)
    h.controller.preview(c, undefined)
    h.setSelected(c)
    h.controller.syncPick(undefined)
    expect(h.placeCalls).toBe(afterInit)
  })

  it('StrictMode 双重挂载时首轮 dispose 后第二轮仍激活 data-live', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    expect(h.live).toBe(false)
    h.controller.dispose()

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    expect(h.live).toBe(true)
  })
})
