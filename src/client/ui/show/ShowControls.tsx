/**
 * dsh-workflow-lite — 顶栏上左边药丸后面的一颗（{@link ModePill}）：「编辑 / 展示」切换，展示模式里跟着「显示」弹层
 * （{@link ShowPicker}，展示哪些类型、步骤说明）。模板与实例的顶栏共用。
 *
 * 「显示」按钮上写现在对得上的常用组合，对不上写「自定义」。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/ShowControls
 */

import { Fragment, useState } from 'react'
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
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import { Popover } from '../kit/Popover.tsx'
import ui from '../kit/ui.module.css'
import { useGlide } from '../motion/exits.tsx'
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
  resource: { name: 'show.type.resource', icon: 'file', tint: 'var(--wl-file)' },
  board: { name: 'show.type.board', icon: 'eye', tint: 'var(--wl-accent)' },
  input: { name: 'show.type.input', icon: 'ask', tint: 'var(--wl-io-ask)' },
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
 * 左边药丸后面单独一颗：「编辑」「展示」两个按钮（选中的点亮底色，不另套底槽），展示模式里后面跟着「显示」。
 * 「显示」一直挂着：编辑模式里挪出排版、原处淡出，切到展示时回到排版里淡入，药丸的底面同时横向展开（useGlide）。
 */
export function ModePill(props: ShowControlsProps & { t: T }): React.JSX.Element {
  const { t } = props
  const glide = useGlide(0)
  const showing = props.mode === 'show'
  return (
    <div
      ref={glide}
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
            className={cx(ui.btn, ui.fillOn, css.mode)}
            aria-pressed={on}
            data-on={on}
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
      <span
        className={css.pickSeat}
        data-on={showing}
        aria-hidden={!showing}
        {...(showing ? {} : { inert: '' })}
      >
        <span className={ui.divider} />
        <ShowPicker t={t} pick={props.pick} onPick={props.onPick} active={showing} />
      </span>
    </div>
  )
}

/** 「显示」按钮与弹层：常用组合、按类型开关、步骤说明。 */
export function ShowPicker(props: {
  t: T
  pick: ShowPick
  onPick(pick: ShowPick): void
  /** 不在展示模式（按钮藏着）时弹层不开。 */
  active: boolean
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
      align="end"
      label={t('show.pick.title')}
      className={css.pop}
      trigger={
        <button
          type="button"
          className={cx(ui.btn, css.pickButton)}
          aria-expanded={open}
          data-testid="wl-show-pick"
          onClick={() => setOpen(!open)}
        >
          <Icon name="sliders" size={14} />
          <SwapText text={label} />
          <Icon name="chevronDown" size={13} />
        </button>
      }
    >
      <p className={css.head}>{t('show.pick.common')}</p>
      <div className={css.presets}>
        {SHOW_PRESETS.map((item) => (
          <button
            key={item}
            type="button"
            className={css.preset}
            aria-pressed={preset === item}
            data-testid={`wl-show-preset-${item}`}
            onClick={() => props.onPick({ ...pick, types: PRESET_TYPES[item] })}
          >
            <span className={css.presetName}>{t(PRESET_TEXT[item].name)}</span>
            <span className={css.presetSub}>{t(PRESET_TEXT[item].sub)}</span>
          </button>
        ))}
      </div>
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
          {/* 资源开着时才有：一个资源里有好几项时拆不拆开。 */}
          {type === 'resource' && pick.types.includes('resource') && (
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
