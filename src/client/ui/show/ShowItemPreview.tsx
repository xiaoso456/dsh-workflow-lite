/**
 * dsh-workflow-lite — 展示模式的内容预览（第二层）：在短卡里指着一项，卡片底部展开它的内容。
 *
 * 内容就是画布展示卡的展示区（Markdown、文本 / 代码、表格、文件夹、图片、网页），按这一项的种类取默认样式；
 * 实例里读实例的，模板里读「上次执行」的（没开展示的项现问一次）。Skill 排版它的 SKILL.md。
 * 标题行右边的小眼睛打开完整的查看框（和展示卡双击、右栏的小眼睛一样）。
 * 读得慢时盖一层加载中（「上次执行」还没问完、展示区里还有没读到的占位、Skill 还没读到），读到了淡出露出内容。
 * 这层一直挂着、只改透明度。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowItemPreview
 */

import { useContext, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { ResourceNode } from '../../../shared/types.ts'
import type { HostSkillResponse } from '../../../shared/wire/host.ts'
import type { HostAccess } from '../../app/host.ts'
import { readCache } from '../../app/readCache.ts'
import type { T } from '../../i18n.ts'
import { displayKindOf, displayOf } from '../../model/display.ts'
import { errorMessage } from '../../rpc.ts'
import { DisplayContext } from '../display/displayEnv.ts'
import { DisplayBody } from '../display/ResourceDisplay.tsx'
import { DisplayLoading } from '../display/views/DisplayLoading.tsx'
import { DisplayState } from '../display/views/DisplayState.tsx'
import tints from '../faces/kindTint.module.css'
import { Markdown } from '../files/Markdown.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { itemName, KIND_ICON, KIND_LABEL } from '../kit/resourceUi.ts'
import ui from '../kit/ui.module.css'
import css from './showCard.module.css'

/** 这一项有没有内容预览（网址没有：点了直接在浏览器开）。 */
export function hasPreview(node: ResourceNode, item: number): boolean {
  const entry = node.data.items[item]
  return entry !== undefined && (entry.kind === 'skill' || displayKindOf(entry) !== null)
}

export function ShowItemPreview(props: {
  t: T
  node: ResourceNode
  item: number
  host: HostAccess | undefined
  /** 内容区的宽、高（跟着卡片宽；高按卡片底下还剩多少）。 */
  width: number
  height: number
  /** 带不带标题行（名字 + 小眼睛）；卡片只讲这一项时卡片标题就是它，不再重复。 */
  titled: boolean
  onOpen(): void
}): React.JSX.Element | null {
  const { t, node, item, width, height } = props
  const env = useContext(DisplayContext)
  const entry = node.data.items[item]
  const want = env?.run === null ? env.latest?.want : env?.run.want
  useEffect(() => want?.(node.id, item), [want, node.id, item])
  const display = useMemo(
    () =>
      displayOf({
        items: node.data.items,
        // 文件夹列文件时缺省带修改时间（预览里看的就是「最近写了什么」）；卡片自己设过的照它。
        view: {
          ...node.data.view,
          gallery: { time: true, ...node.data.view?.gallery },
          item,
          width,
          height,
        },
      }),
    [node.data.items, node.data.view, item, width, height],
  )
  const content = useRef<HTMLDivElement>(null)
  const busy = useBusy(content)
  if (entry === undefined) return null
  const name = itemName(entry) || t(KIND_LABEL[entry.kind])
  // 模板里的文件、文件夹：「上次执行」还没问完，先不摆展示区（免得先闪一下「执行后显示」）。
  const asking =
    env?.run === null &&
    (entry.kind === 'file' || entry.kind === 'folder') &&
    env.latest?.answered?.(node.id, item) === false
  let body: React.ReactNode = null
  if (asking) body = null
  else if (entry.kind === 'skill') {
    body = <SkillBody t={t} host={props.host} name={entry.value.trim()} />
  } else if (display !== null && display.item === item) {
    body = <DisplayBody node={node.id} item={entry} display={display} interactive writing={false} />
  }
  return (
    <div className={css.preview} data-testid="wl-show-preview">
      {props.titled && (
        <div className={css.previewHead}>
          <span className={cx(css.kind, tints.tint)} data-kind={entry.kind}>
            <Icon name={KIND_ICON[entry.kind]} size={13} />
          </span>
          <span className={css.previewTitle}>{name}</span>
          <OpenButton t={t} onOpen={props.onOpen} />
        </div>
      )}
      <div className={css.previewBody} style={{ height }}>
        <div ref={content} className={css.previewContent}>
          {body}
        </div>
        <div
          className={css.previewVeil}
          data-on={asking || busy}
          aria-hidden="true"
          data-testid="wl-show-preview-loading"
        >
          <DisplayLoading kind={display?.kind ?? 'markdown'} />
        </div>
      </div>
    </div>
  )
}

/** 小眼睛：在查看框里打开这一项（预览标题行里，或卡片只讲这一项时在卡片标题行里）。 */
export function OpenButton(props: { t: T; onOpen(): void }): React.JSX.Element {
  return (
    <button
      type="button"
      className={cx(ui.btn, ui.icon, ui.small)}
      aria-label={props.t('run.viewAll')}
      data-wl-tip={props.t('run.viewAll')}
      data-testid="wl-show-preview-open"
      onClick={props.onOpen}
    >
      <Icon name="eye" size={15} />
    </button>
  )
}

/** `ref` 里面还有没有读到的占位（`aria-busy`）：读法各异（文件、文件夹、表格、Skill），只认这一个记号。 */
function useBusy(ref: React.RefObject<HTMLElement | null>): boolean {
  const [busy, setBusy] = useState(false)
  useLayoutEffect(() => {
    const root = ref.current
    if (root === null) return
    const check = (): void => setBusy(root.querySelector('[aria-busy="true"]') !== null)
    check()
    const watch = new MutationObserver(check)
    watch.observe(root, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['aria-busy'],
    })
    return () => watch.disconnect()
  }, [ref])
  return busy
}

/** 读过的 SKILL.md：指回看过的直接出来，不再盖一层加载中（照样后台再读一遍，改过就换上）。 */
const SKILLS = readCache<HostSkillResponse>({ entries: 24 })

/** Skill：排版它的 SKILL.md（读不到写原因）。 */
function SkillBody(props: { t: T; host: HostAccess | undefined; name: string }): React.JSX.Element {
  const { t, host, name } = props
  const [skill, setSkill] = useState<HostSkillResponse | null>(() => SKILLS.get(name, 0) ?? null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    if (host === undefined) return
    let alive = true
    setSkill(SKILLS.get(name, 0) ?? null)
    setError(null)
    host.skill(name).then(
      (next) => {
        SKILLS.put(name, 0, next)
        if (alive) setSkill(next)
      },
      (reason: unknown) => {
        if (alive) setError(errorMessage(reason))
      },
    )
    return () => {
      alive = false
    }
  }, [host, name])
  if (error !== null) return <DisplayState icon="alert" title={error} />
  if (skill === null) return <div className={css.previewLoading} aria-busy="true" />
  return <Markdown t={t} text={skill.content} className={css.previewDoc} />
}
