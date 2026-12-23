/**
 * dsh-workflow-lite — 影子：复制一块界面放退场动画（模态框关掉、整块视图被换掉）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/kit/ghost
 */

/** 模态框关掉时淡出的时长。 */
const MODAL_EXIT_MS = 320
export const REDUCED_MOTION = globalThis.matchMedia?.('(prefers-reduced-motion: reduce)') ?? null

/** 一块界面此刻样子的复制品（纯 DOM，不归 React 管），放退场动画用。 */
export interface Ghost {
  node: HTMLElement
  /** 挂到 `parent` 里，再把复制时记下的滚动位置、输入框里的字抄回去。 */
  place(parent: Node): void
}

/**
 * 复制一块界面当影子：
 *
 * - 影子不接指针、不进无障碍树，也不带 `data-testid` / `role`：后面的界面马上能点，查找也找不到它；
 *   里面自己定义的 `id`（遮罩、渐变、箭头）换个新名字、引用跟着改（{@link renameIds}），不和原来的重名，也不失效；
 * - 影子里的入场动画、过渡都关掉（写在行内），不然复制出来的元素会把入场重放一遍；
 * - 平时看不见的（`data-ghost-skip`：悬停才出来的按钮）不带上，影子轻一点；
 * - 滚动位置、输入框里的字在复制时记下、挂上后照抄，放动画时不跳；
 *   iframe 不复制（挂上就会重新加载页面），换成同样大小的空块。
 */
export interface GhostCloneOptions {
  /**
   * 外部已追踪到的滚动位置（由被动 scroll 监听维护）：给出时不再同步读每个子节点的 `scrollTop` / `scrollLeft`，
   * 避免卸载提交期 DOM 已脏时触发整页强制重排。
   */
  scrolls?: ReadonlyMap<Element, readonly [number, number]>
}

export function ghostClone(node: HTMLElement, options?: GhostCloneOptions): Ghost {
  const clone = node.cloneNode(true) as HTMLElement
  const from = [node, ...node.querySelectorAll<HTMLElement>('*')]
  const to = [clone, ...clone.querySelectorAll<HTMLElement>('*')]
  const tracked = options?.scrolls
  const scrolls =
    tracked !== undefined
      ? from.map((source) => tracked.get(source) ?? ([0, 0] as const))
      : from.map((source) => [source.scrollTop, source.scrollLeft] as const)
  const values = from.map((source) =>
    source instanceof HTMLInputElement || source instanceof HTMLTextAreaElement
      ? source.value
      : null,
  )
  const cloneFrames = clone.querySelectorAll('iframe')
  if (cloneFrames.length > 0) {
    const frames = [...node.querySelectorAll('iframe')]
    cloneFrames.forEach((frame, index) => {
      const blank = document.createElement('div')
      const source = frames[index]
      blank.style.cssText = `width:${source?.offsetWidth ?? 0}px;height:${source?.offsetHeight ?? 0}px`
      frame.replaceWith(blank)
    })
  }
  renameIds(to)
  for (const element of to) {
    for (const name of ['data-testid', 'role', 'aria-modal', 'tabindex']) {
      element.removeAttribute(name)
    }
    // 写在行内：压得过各处带属性选择器的入场 / 退场规则。
    element.style.animation = 'none'
    element.style.transition = 'none'
  }
  for (const unseen of clone.querySelectorAll('[data-ghost-skip]')) unseen.remove()
  clone.style.pointerEvents = 'none'
  clone.setAttribute('aria-hidden', 'true')
  clone.setAttribute('inert', '')
  return {
    node: clone,
    place(parent) {
      parent.appendChild(clone)
      to.forEach((target, index) => {
        const [top, left] = scrolls[index] ?? [0, 0]
        if (top !== 0) target.scrollTop = top
        if (left !== 0) target.scrollLeft = left
        const value = values[index]
        if (
          value != null &&
          (target instanceof HTMLInputElement || target instanceof HTMLTextAreaElement)
        ) {
          target.value = value
        }
      })
    },
  }
}

let ghostSerial = 0

/**
 * 影子里自己定义的 id 换成新名字，影子里按它引用的地方（`url(#…)`、`href="#…"`）跟着换。
 * 直接删掉不行：按 id 引用的遮罩、渐变、箭头就失效了——断开画的线靠遮罩只露两头，遮罩一失效整条线连上。
 * 引用影子外面的 id（页面上共用的定义）不动。
 */
function renameIds(elements: readonly Element[]): void {
  const renamed = new Map<string, string>()
  ghostSerial += 1
  for (const element of elements) {
    const id = element.getAttribute('id')
    if (id === null || id === '') continue
    const next = `${id}-ghost${ghostSerial}`
    renamed.set(id, next)
    element.setAttribute('id', next)
  }
  if (renamed.size === 0) return
  const swap = (value: string): string =>
    value.replace(/url\(\s*(['"]?)#([^'")\s]+)\1\s*\)/gu, (whole, _quote, id: string) => {
      const next = renamed.get(id)
      return next === undefined ? whole : `url(#${next})`
    })
  for (const element of elements) {
    for (const { name, value } of [...element.attributes]) {
      if ((name === 'href' || name === 'xlink:href') && value.startsWith('#')) {
        const next = renamed.get(value.slice(1))
        if (next !== undefined) element.setAttribute(name, `#${next}`)
      } else if (value.includes('url(')) {
        const next = swap(value)
        if (next !== value) element.setAttribute(name, next)
      }
    }
  }
}

/**
 * 模态框关掉后的退场：把它此刻的样子复制一份放回原处，遮罩淡出、卡片缩回触发它的控件（`folded` 是缩进去的变换），放完就删。
 * 起点取关掉那一刻的实际变换和透明度（弹出到一半就关，影子从那半截接着收，不是先跳到满尺寸再缩）。
 * `settled`：入场早放完了，起点就是满尺寸、不透明，不读计算样式（关的那次提交里一读就逼整页样式当场重算）。
 */
export function ghostOut(
  node: HTMLElement,
  parent: Node | null,
  folded: string | null,
  settled = false,
): void {
  if (parent === null || REDUCED_MOTION?.matches === true) return
  const liveCard = node.firstElementChild
  const scrimOpacity = settled ? '1' : getComputedStyle(node).opacity
  const card = settled || liveCard === null ? null : getComputedStyle(liveCard)
  const cardFrom = { transform: card?.transform ?? 'none', opacity: card?.opacity ?? '1' }
  const ghost = ghostClone(node)
  ghost.place(parent)
  const clone = ghost.node
  const timing = {
    duration: MODAL_EXIT_MS,
    easing: 'cubic-bezier(0.32, 0.72, 0, 1)',
    fill: 'forwards',
  } as const
  // 遮罩淡出。
  const fade = clone.animate([{ opacity: scrimOpacity }, { opacity: 0 }], {
    ...timing,
    easing: 'ease-out',
  })
  // 有触发控件：缩回它的位置（先缩，后半段才淡出，看得清往哪儿收）；没有：原地略缩、下沉、淡出。
  clone.firstElementChild?.animate(
    folded === null
      ? [cardFrom, { transform: 'translateY(16px) scale(0.86)', opacity: 0 }]
      : [cardFrom, { opacity: 1, offset: 0.6 }, { transform: folded, opacity: 0 }],
    { ...timing, easing: folded === null ? timing.easing : 'cubic-bezier(0.4, 0, 0.2, 1)' },
  )
  const drop = (): void => clone.remove()
  fade.finished.then(drop, drop)
}
