/**
 * dsh-workflow-lite — 顶栏上左边药丸后面的一颗（{@link ModePill}）：「编辑 / 展示」切换，展示模式里跟着「显示」弹层
 * （{@link ShowPicker}，展示哪些类型、步骤说明）。模板与实例的顶栏共用。
 *
 * 「显示」按钮上写现在对得上的常用组合，对不上写「自定义」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowControls
 */

import { Fragment, useCallback, useState } from 'react'
import {
  type CanvasMode,
  PRESET_TYPES,
  presetOf,
  SHOW_PRESETS,
  type ShowPreset,
} from '../../app/showPrefs.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { SHOW_TYPES, type ShowPick, type ShowType } from '../../model/showLayout.ts'
import top from '../chrome/topbar.module.css'
import { ChoiceCards } from '../kit/ChoiceCards.tsx'
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { Presence, useGlide } from '../motion/exits.tsx'
import { FadeMark } from '../motion/marks.tsx'
import { SwapText } from '../motion/swapText.tsx'
import css from './showControls.module.css'

const PRESET_TEXT: Record<ShowPreset, { name: LocaleKey; sub: LocaleKey }> = {
  flow: { name: 'show.preset.flow', sub: 'show.preset.flowSub' },
  out: { name: 'show.preset.out', sub: 'show.preset.outSub' },
  board: { name: 'show.preset.board', sub: 'show.preset.boardSub' },
  all: { name: 'show.preset.all', sub: 'show.preset.allSub' },
}

/** 每种类型的名字、图标与颜色（和编辑画布上的卡片同色）。 */
export const TYPE_LOOK: Record<ShowType, { name: LocaleKey; icon: IconName; tint: string }> = {
  resource: { name: 'show.type.resource', icon: 'file', tint: 'var(--wl-kind-file)' },
  board: { name: 'show.type.board', icon: 'eye', tint: 'var(--wl-accent)' },
  input: { name: 'show.type.input', icon: 'ask', tint: 'var(--wl-kind-ask)' },
  memory: { name: 'show.type.memory', icon: 'memory', tint: 'var(--wl-memory)' },
  trigger: { name: 'show.type.trigger', icon: 'bolt', tint: 'var(--wl-trigger)' },
}

/** 画布模式与展示选择（模板、实例各自从 `useShowPrefs` 拿）。 */
export interface ShowControlsProps {
  mode: CanvasMode
  onMode(mode: CanvasMode): void
  pick: ShowPick
  onPick(pick: ShowPick): void
}

const MODES: readonly {
  mode: CanvasMode
  icon: IconName
  label: LocaleKey
  tip: LocaleKey
}[] = [
  { mode: 'edit', icon: 'pencil', label: 'show.mode.edit', tip: 'show.mode.editTip' },
  { mode: 'show', icon: 'eye', label: 'show.mode.show', tip: 'show.mode.showTip' },
]

/**
 * 左边药丸后面单独一颗：「编辑」「展示」两个按钮，展示模式里后面跟着「显示」。
 * 不铺底色：选中的那个带字、字和图标是强调色，另一个只留一个暗色图标（分量轻，和右边那排图标按钮相当）。
 * 切换时宽度一变，药丸底面横向展开收缩、按钮滑到新位置（useGlide，两个按钮都是 `data-glide`）；
 * 新选中的字淡入，旧的字挪出排版、原处淡出。
 * 「显示」一直挂着：编辑模式里挪出排版、原处淡出，切到展示时回到排版里淡入。
 */
export function ModePill(props: ShowControlsProps & { t: T }): React.JSX.Element {
  const { t } = props
  const glide = useGlide(0)
  const [pill, setPill] = useState<HTMLDivElement | null>(null)
  const pillRef = useCallback(
    (element: HTMLDivElement | null) => {
      glide(element)
      setPill(element)
    },
    [glide],
  )
  const showing = props.mode === 'show'
  return (
    <div
      ref={pillRef}
      className={cx(top.pill, top.glide)}
      role="group"
      aria-label={t('show.mode.label')}
      data-testid="wl-canvas-mode"
    >
      <span className={top.surface} data-glide-surface="" aria-hidden="true" />
      {MODES.map((item) => {
        const on = props.mode === item.mode
        return (
          <button
            key={item.mode}
            type="button"
            className={cx(ui.btn, css.mode)}
            aria-pressed={on}
            aria-label={t(item.label)}
            data-on={on}
            data-glide=""
            data-wl-tip={`${t(item.tip)}  E`}
            data-testid={`wl-canvas-mode-${item.mode}`}
            onClick={() => {
              if (!on) props.onMode(item.mode)
            }}
          >
            <FadeMark on={on}>
              <Icon name={item.icon} size={14} />
            </FadeMark>
            <span className={css.modeText}>{t(item.label)}</span>
          </button>
        )
      })}
      <span className={css.pickSeat} data-on={showing} aria-hidden={!showing} inert={!showing}>
        <span className={ui.divider} />
        <ShowPicker t={t} pick={props.pick} onPick={props.onPick} active={showing} layer={pill} />
      </span>
    </div>
  )
}

/**
 * 弹层挂在药丸上、和药丸左边对齐；上沿和别的顶栏下拉一样在按钮底边下 8px，就是药丸底边下 3px（药丸内边距 5px）。
 * 药丸左边不随宽度动，按钮上的字变长变短时弹层不跟着漂。
 */
const PICK_PLACE: React.CSSProperties = { top: 'calc(100% + 3px)', left: 0 }

/**
 * 「显示」按钮与弹层：常用组合、按类型开关、步骤说明。
 */
export function ShowPicker(props: {
  t: T
  pick: ShowPick
  onPick(pick: ShowPick): void
  /** 不在展示模式（按钮藏着）时弹层不开。 */
  active: boolean
  /** 弹层挂到这颗药丸上（定位的参照，要 `position: relative`）。 */
  layer: HTMLElement | null
}): React.JSX.Element {
  const { t, pick } = props
  const [open, setOpen] = useState(false)
  const preset = presetOf(pick.types)
  const label = preset === null ? t('show.pick.custom') : t(PRESET_TEXT[preset].name)
  const toggle = (type: ShowType): void => {
    const on = pick.types.includes(type)
    props.onPick({
      ...pick,
      types: SHOW_TYPES.filter((item) => (item === type ? !on : pick.types.includes(item))),
    })
  }
  return (
    <Popover
      open={open && props.active}
      onClose={() => setOpen(false)}
      label={t('show.pick.title')}
      className={css.pop}
      layer={props.layer}
      style={PICK_PLACE}
      trigger={
        <button
          type="button"
          className={cx(ui.btn, css.pickButton)}
          data-wl-tip={`${t('show.pick.title')} · ${label}`}
          aria-label={`${t('show.pick.title')} · ${label}`}
          aria-expanded={open}
          data-testid="wl-show-pick"
          onClick={() => setOpen(!open)}
        >
          <Icon name="sliders" size={14} />
          <span className={css.pickText}>
            <SwapText text={label} />
          </span>
          <Icon name="chevronDown" size={13} />
        </button>
      }
    >
      <p className={css.head}>{t('show.pick.common')}</p>
      <ChoiceCards
        className={css.presets}
        label={t('show.pick.common')}
        value={preset}
        options={SHOW_PRESETS.map((item) => ({
          value: item,
          title: t(PRESET_TEXT[item].name),
          desc: t(PRESET_TEXT[item].sub),
          testId: `wl-show-preset-${item}`,
        }))}
        onChange={(item) => props.onPick({ ...pick, types: PRESET_TYPES[item] })}
      />
      <p className={css.head}>{t('show.pick.byType')}</p>
      <div className={css.row} data-wl-tip={t('show.type.stepLocked')}>
        <span className={css.typeIcon} style={{ color: 'var(--wl-accent)' }}>
          <Icon name="implement" size={14} />
        </span>
        <span className={css.typeName}>{t('show.type.step')}</span>
        <button
          type="button"
          role="switch"
          aria-checked
          aria-label={t('show.type.step')}
          className={ui.switch}
          disabled
        >
          <span className={ui.knob} />
        </button>
      </div>
      {SHOW_TYPES.map((type) => (
        <Fragment key={type}>
          <div className={css.row}>
            <span className={css.typeIcon} style={{ color: TYPE_LOOK[type].tint }}>
              <Icon name={TYPE_LOOK[type].icon} size={14} />
            </span>
            <span className={css.typeName}>{t(TYPE_LOOK[type].name)}</span>
            <button
              type="button"
              role="switch"
              aria-checked={pick.types.includes(type)}
              aria-label={t(TYPE_LOOK[type].name)}
              className={ui.switch}
              data-testid={`wl-show-type-${type}`}
              onClick={() => toggle(type)}
            >
              <span className={ui.knob} />
            </button>
          </div>
          {/* 资源开着时才有：一个资源里有好几项时拆不拆开。跟着资源的开关展开、收起。 */}
          {type === 'resource' && (
            <Presence show={pick.types.includes('resource')}>
              <div className={cx(css.row, css.sub)} data-wl-tip={t('show.splitTip')}>
                <span className={css.typeName}>{t('show.split')}</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={pick.split}
                  aria-label={t('show.split')}
                  className={ui.switch}
                  data-testid="wl-show-split"
                  onClick={() => props.onPick({ ...pick, split: !pick.split })}
                >
                  <span className={ui.knob} />
                </button>
              </div>
            </Presence>
          )}
        </Fragment>
      ))}
      <div className={cx(css.row, css.foot)}>
        <span className={css.typeIcon}>
          <Icon name="note" size={14} />
        </span>
        <span className={css.typeName}>{t('show.desc')}</span>
        <button
          type="button"
          role="switch"
          aria-checked={pick.desc}
          aria-label={t('show.desc')}
          className={ui.switch}
          data-testid="wl-show-desc"
          onClick={() => props.onPick({ ...pick, desc: !pick.desc })}
        >
          <span className={ui.knob} />
        </button>
      </div>
    </Popover>
  )
}
