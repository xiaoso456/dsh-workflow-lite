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
  it('连点预览 A → B → C 时立刻跟手，期间列表重排、画后重测与旧 pick 都不会把底块拉回旧行', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    h.flushMeasure()
    expect(h.live).toBe(true)
    expect(h.paints.at(-1)?.top).toBe(0)

    // 快速连续按下 B → C：每一下立刻写入目标位置。
    h.controller.preview(b, 'switcher')
    expect(h.paints.at(-1)?.top).toBe(31)
    h.controller.preview(c, 'switcher')
    expect(h.paints.at(-1)?.top).toBe(62)

    // 预览 C 期间，假设旧的 A→B 选态到达、或者 ResizeObserver 触发重测：绝不能把底块拉回 A 或 B。
    const paintsBefore = h.paints.length
    h.setSelected(b)
    h.controller.syncPick('switcher')
    h.controller.syncLayout({ layout: 'a,b,c', resized: 1, carry: 'switcher', hasPick: true })
    h.flushMeasure()
    expect(h.paints.length).toBe(paintsBefore)
    expect(h.paints.at(-1)?.top).toBe(62)

    // 最终真选中追上 C：无缝交接，位置不变，不重复写入 DOM（零打断 CSS transition）。
    h.setSelected(c)
    h.controller.syncPick('switcher')
    expect(h.paints.length).toBe(paintsBefore)
  })

  it('画后重测在预览发生后才执行时，认此刻的预览行，不沿用排期时闭包里的旧行', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    // 还没跑画后重测，用户就已经点了 C。
    h.controller.preview(c, 'switcher')
    expect(h.paints.at(-1)?.top).toBe(62)

    // 这时画后重测回来：应保持在 C，绝不弹回 A。
    h.flushMeasure()
    expect(h.paints.at(-1)?.top).toBe(62)
  })

  it('常驻浮层隐藏（display: none）期间更新列表或选中，不会用 0×0 污染缓存与 carry', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    h.flushMeasure()
    expect(h.paints.at(-1)).toMatchObject({ top: 0, width: 300, height: 30, hidden: false })

    // 浮层收起（hidden → display: none），期间列表和选中都在后台变了。
    h.setVisible(false)
    h.setSelected(b)
    h.controller.syncLayout({ layout: 'a,b,c,d', resized: 0, carry: 'switcher', hasPick: true })
    h.controller.syncPick('switcher')
    h.flushMeasure()

    // 绝没有把 0×0 写进 DOM 或 carryStore。
    expect(h.paints.at(-1)?.width).toBe(300)
    expect(h.carryStore.get('switcher')?.width).toBe(300)

    // 浮层再次打开，ResizeObserver 递增 resized：提交期沿用 carry 不逼重排，画后重测滑到 B 的真实几何。
    const callsBeforeReopen = h.placeCalls
    h.setVisible(true)
    h.controller.syncLayout({ layout: 'a,b,c,d', resized: 1, carry: 'switcher', hasPick: true })
    expect(h.placeCalls).toBe(callsBeforeReopen)
    expect(h.paints.at(-1)?.width).toBe(300)
    h.flushMeasure()
    expect(h.paints.at(-1)).toMatchObject({ top: 31, width: 300, height: 30, hidden: false })
    expect(h.carryStore.get('switcher')).toMatchObject({
      top: 31,
      width: 300,
      height: 30,
      hidden: false,
    })
  })

  it('从隐藏态（此前无选中行）点选或切到可见行时，能立刻取消隐藏并显示', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], null)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: undefined, hasPick: true })
    h.flushMeasure()
    expect(h.paints.at(-1)).toBeNull()

    h.setSelected(b)
    h.controller.syncPick(undefined)
    expect(h.paints.at(-1)).toMatchObject({ top: 31, width: 300, height: 30, hidden: false })

    // 选中行被筛掉后隐藏，再预览另一行时立刻现身。
    h.setSelected(null)
    h.controller.syncPick(undefined)
    expect(h.paints.at(-1)?.hidden).toBe(true)

    h.controller.preview(c, undefined)
    expect(h.paints.at(-1)).toMatchObject({ top: 62, width: 300, height: 30, hidden: false })
  })

  it('spots 尚未建好时换 pick 不会静默丢弃，且 settle 能把失败的预览摆回真选中', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: undefined, hasPick: true })
    // 故意先不跑 flushMeasure（spots 仍为 null），直接换选中到 B。
    h.setSelected(b)
    h.controller.syncPick(undefined)
    expect(h.paints.at(-1)?.top).toBe(31)

    // 预览 C 后调用 settle：因真选中仍是 B，底块摆回 B。
    h.controller.preview(c, undefined)
    expect(h.paints.at(-1)?.top).toBe(62)
    h.controller.settle(undefined)
    expect(h.paints.at(-1)?.top).toBe(31)
  })

  it('已缓存 spots 时普通换选与预览不再触发额外 placeOf 读取', () => {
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

  it('StrictMode 双重挂载时首轮 dispose 取消 rAF 后，第二轮同步仍会补排 setLive', () => {
    const [a, b, c] = makeRows()
    const h = createHarness([a, b, c], a)

    // 首轮挂载：尚未 flushFrame（this.live 仍为 false）即卸载。
    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    expect(h.live).toBe(false)
    h.controller.dispose()

    // StrictMode 二次挂载：相同布局同步后，刷新帧回调应正常激活 data-live。
    h.controller.syncLayout({ layout: 'a,b,c', resized: 0, carry: 'switcher', hasPick: true })
    h.flushFrame()
    expect(h.live).toBe(true)
  })
})
