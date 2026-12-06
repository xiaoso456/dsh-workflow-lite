/**
 * dsh-workflow-lite — 步骤库（左侧浮动面板）。
 *
 * 两种手势，各管一件事：
 * - **拖**：拖到画布上哪里，步骤就落在哪里。往图里加东西只有这一条路（和右侧面板里那个
 *   明确写着「添加到画布」的按钮）——单击加节点落点不明确，容易误加。
 * - **点**：在右侧面板里看它。内置步骤只读；我的步骤可以改、可以删。
 *
 * 「基础」「常用步骤」「SpecRune 步骤」「我的步骤」四节都能收起，收起状态记在本机；标题右边的数字是这一节里有几项，收起后也看得出。
 * 「基础」里的「记忆」拖出去后再选已有的 / 新建。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/editor/Library
 */

import { Fragment, useState } from 'react'
import { appearanceOf, presetAppearance } from '../../../shared/appearance.ts'
import type { TemplateEntry } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import {
  DND_MIME,
  encodeStepSource,
  type LibraryFocus,
  librarySections,
  type StepSource,
} from '../../model/library.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { StepMark } from '../kit/StepMark.tsx'
import { useScrollFade } from '../kit/scrollFade.ts'
import ui from '../kit/ui.module.css'
import { Presence } from '../motion/exits.tsx'
import { FadeMark, FadeText } from '../motion/marks.tsx'
import css from './library.module.css'

type Section = 'basic' | 'builtin' | 'specrune' | 'custom'

const SECTIONS: readonly Section[] = ['basic', 'builtin', 'specrune', 'custom']

const SECTIONS_KEY = 'workflow-lite.library.collapsed'

function readCollapsed(): Section[] {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SECTIONS_KEY) ?? '[]')
    return Array.isArray(parsed)
      ? parsed.filter((value): value is Section => SECTIONS.includes(value as Section))
      : []
  } catch {
    // 读不懂或读不了：全展开。折叠状态是便利不是事实，不该为它让整栏打不开。
    return []
  }
}

function writeCollapsed(collapsed: readonly Section[]): void {
  try {
    window.localStorage.setItem(SECTIONS_KEY, JSON.stringify(collapsed))
  } catch {
    // 偏好持久化是尽力而为。
  }
}

function Item(props: {
  source: StepSource
  /** 左边的图标块。 */
  mark: React.ReactNode
  title: string
  desc: string
  active: boolean
  /** 坏了的模板拖不进图，但还能点开来看、来改。 */
  draggable?: boolean
  testId: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={cx(css.item, ui.fillOn)}
      draggable={props.draggable !== false}
      data-broken={props.draggable === false}
      data-testid={props.testId}
      data-on={props.active}
      aria-pressed={props.active}
      onDragStart={(event) => {
        event.dataTransfer.setData(DND_MIME, encodeStepSource(props.source))
        event.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={props.onClick}
    >
      {props.mark}
      <span className={css.itemText}>
        <FadeText className={css.itemTitle} text={props.title} on={props.active} />
        <span className={css.itemDesc}>{props.desc}</span>
      </span>
      <span className={css.grip} aria-hidden="true">
        ⋮⋮
      </span>
    </button>
  )
}

/** 只能拖、点了只提示「拖过去」的条目（资源、用户输入）。 */
function DragOnly(props: {
  source: StepSource
  mark: React.ReactNode
  title: string
  desc: string
  testId: string
  onClick: () => void
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={css.item}
      draggable
      data-testid={props.testId}
      onDragStart={(event) => {
        event.dataTransfer.setData(DND_MIME, encodeStepSource(props.source))
        event.dataTransfer.effectAllowed = 'copy'
      }}
      onClick={props.onClick}
    >
      {props.mark}
      <span className={css.itemText}>
        <span className={css.itemTitle}>{props.title}</span>
        <span className={css.itemDesc}>{props.desc}</span>
      </span>
      <span className={css.grip} aria-hidden="true">
        ⋮⋮
      </span>
    </button>
  )
}

function SectionHead(props: {
  label: string
  /** 这一节里有几项。 */
  count: number
  open: boolean
  onToggle: () => void
  testId: string
  action?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={css.sectionHead}>
      <button
        type="button"
        className={css.sectionToggle}
        aria-expanded={props.open}
        data-testid={props.testId}
        onClick={props.onToggle}
      >
        <Icon name="chevronDown" size={13} />
        <span>{props.label}</span>
        <span className={css.sectionCount} data-testid={`${props.testId}-count`}>
          {props.count}
        </span>
      </button>
      {props.action}
    </div>
  )
}

export function Library(props: {
  t: T
  templates: readonly TemplateEntry[]
  focus: LibraryFocus | null
  onFocus: (focus: LibraryFocus) => void
  onNewStep: () => void
  onClose: () => void
}): React.JSX.Element {
  const { t, focus } = props
  const scrollFade = useScrollFade()
  const [hinting, setHinting] = useState(0)
  const [nudge, setNudge] = useState(0)
  const [collapsed, setCollapsed] = useState<Section[]>(readCollapsed)

  const toggle = (section: Section): void => {
    setCollapsed((current) => {
      const next = current.includes(section)
        ? current.filter((value) => value !== section)
        : [...current, section]
      writeCollapsed(next)
      return next
    })
  }
  const open = (section: Section): boolean => !collapsed.includes(section)
  const sections = librarySections()
  // 分组收起 / 展开的动效在 `Presence` 里（高度连续地变，下面的分组跟着走）；这里不再叠 `useResizeFlip`——
  // 它按「各项上一次的位置」补位移，和每一帧都在变的布局叠在一起，分组标题会被甩到别的分组上面。

  return (
    <section className={cx(ui.panel, css.library)} aria-label={t('lib.title')}>
      <header className={css.head}>
        <span className={css.title}>{t('lib.title')}</span>
        {/* 换 key 重新挂载 = 重播一次高亮。 */}
        <span className={css.hint} data-flash={hinting > 0} key={hinting}>
          {t('lib.hint')}
        </span>
        <button
          type="button"
          className={cx(ui.btn, ui.icon, ui.small)}
          data-wl-tip={t('lib.collapse')}
          aria-label={t('lib.collapse')}
          onClick={props.onClose}
        >
          <Icon name="chevronLeft" size={15} />
        </button>
      </header>

      <div ref={scrollFade} className={cx(css.scroll, ui.scrollFade)}>
        <SectionHead
          label={t('lib.basic')}
          count={5}
          open={open('basic')}
          testId="wl-lib-section-basic"
          onToggle={() => toggle('basic')}
        />
        <Presence show={open('basic')}>
          <div className={css.group}>
            {/* 空白步骤没有什么可看的：点它只提示"拖过去"。 */}
            <button
              type="button"
              className={css.item}
              draggable
              data-testid="wl-lib-blank"
              data-nudge={nudge === 0 ? undefined : nudge % 2}
              onDragStart={(event) => {
                event.dataTransfer.setData(DND_MIME, encodeStepSource({ kind: 'blank' }))
                event.dataTransfer.effectAllowed = 'copy'
              }}
              onClick={() => {
                setNudge((value) => value + 1)
                setHinting((value) => value + 1)
              }}
            >
              <StepMark look={presetAppearance('blank')} />
              <span className={css.itemText}>
                <span className={css.itemTitle}>{t('lib.blank')}</span>
                <span className={css.itemDesc}>{t('lib.blankDesc')}</span>
              </span>
              <span className={css.grip} aria-hidden="true">
                ⋮⋮
              </span>
            </button>

            {/* 资源卡：和空白步骤一样只能拖。拖到画布上是一张空的资源卡，在右侧添加文件、文件夹、网址、
                Skill 或自定义，再连到步骤上（一条线都不连 = 交给整个工作流）。 */}
            <DragOnly
              source={{ kind: 'resource' }}
              mark={
                <span className={cx(ui.kind, css.fileKind)}>
                  <Icon name="layers" size={15} />
                </span>
              }
              title={t('lib.resource')}
              desc={t('lib.resourceDesc')}
              testId="wl-lib-resource"
              onClick={() => setHinting((value) => value + 1)}
            />

            {/* 用户输入：执行前问用户的一个问题。和文件卡一样只能拖；交互方式（一句话、多行、单选、多选）在属性面板里切换。 */}
            <DragOnly
              source={{ kind: 'input' }}
              mark={
                <span className={cx(ui.kind, css.inputKind)}>
                  <Icon name="ask" size={15} />
                </span>
              }
              title={t('lib.input')}
              desc={t('lib.inputDesc')}
              testId="wl-lib-input"
              onClick={() => setHinting((value) => value + 1)}
            />

            {/* 记忆：拖到画布上空白处是一张工作流记忆卡，松手后弹「选已有的 / 新建」。 */}
            <DragOnly
              source={{ kind: 'memory' }}
              mark={
                <span className={ui.kind} data-color="teal">
                  <Icon name="memory" size={15} />
                </span>
              }
              title={t('lib.memory')}
              desc={t('lib.memoryDesc')}
              testId="wl-lib-memory"
              onClick={() => setHinting((value) => value + 1)}
            />

            {/* 触发：到点自动执行这个工作流。拖到画布上是一张不连线的触发卡片，规则和开关在右侧设置。 */}
            <DragOnly
              source={{ kind: 'trigger' }}
              mark={
                <span className={ui.kind} data-color="amber">
                  <Icon name="bolt" size={15} />
                </span>
              }
              title={t('lib.trigger')}
              desc={t('lib.triggerDesc')}
              testId="wl-lib-trigger"
              onClick={() => setHinting((value) => value + 1)}
            />
          </div>
        </Presence>

        {sections.map((section) => {
          const id: Section = section.id === 'common' ? 'builtin' : 'specrune'
          return (
            <Fragment key={section.id}>
              <SectionHead
                label={t(section.titleKey)}
                count={section.count}
                open={open(id)}
                testId={`wl-lib-section-${id}`}
                onToggle={() => toggle(id)}
              />
              <Presence show={open(id)}>
                <div className={css.group}>
                  {section.items.map((preset) => (
                    <Item
                      key={preset.id}
                      source={{ kind: 'preset', id: preset.id }}
                      mark={<StepMark look={presetAppearance(preset.id)} />}
                      title={t(preset.labelKey)}
                      desc={t(preset.descKey)}
                      active={focus?.kind === 'preset' && focus.id === preset.id}
                      testId={
                        section.id === 'common'
                          ? `wl-lib-preset-${preset.id}`
                          : `wl-lib-preset-specrune-${preset.id}`
                      }
                      onClick={() => props.onFocus({ kind: 'preset', id: preset.id })}
                    />
                  ))}
                </div>
              </Presence>
            </Fragment>
          )
        })}

        <SectionHead
          label={t('lib.custom')}
          count={props.templates.length}
          open={open('custom')}
          testId="wl-lib-section-custom"
          onToggle={() => toggle('custom')}
          action={
            <button
              type="button"
              className={cx(ui.btn, ui.icon, ui.small, ui.fillOn)}
              data-wl-tip={t('lib.newCustom')}
              aria-label={t('lib.newCustom')}
              data-testid="wl-lib-new"
              data-on={focus?.kind === 'new'}
              onClick={props.onNewStep}
            >
              <FadeMark on={focus?.kind === 'new'}>
                <Icon name="plus" size={15} />
              </FadeMark>
            </button>
          }
        />
        <Presence show={open('custom')}>
          <div className={css.group}>
            {props.templates.length === 0 ? (
              <p className={css.emptyNote}>{t('lib.customEmpty')}</p>
            ) : (
              props.templates.map((entry) => (
                <Item
                  key={entry.name}
                  source={{ kind: 'template', name: entry.name }}
                  mark={
                    entry.icon === undefined && entry.color === undefined ? (
                      <span className={ui.kind}>
                        <Icon name="bookmark" size={15} />
                      </span>
                    ) : (
                      <StepMark look={appearanceOf(entry.name, entry)} />
                    )
                  }
                  title={entry.name}
                  desc={
                    entry.invalid === true
                      ? (entry.reason ?? t('lib.broken'))
                      : (entry.description ?? t('lib.noDescription'))
                  }
                  active={focus?.kind === 'template' && focus.name === entry.name}
                  draggable={entry.invalid !== true}
                  testId={`wl-lib-template-${entry.name}`}
                  onClick={() => props.onFocus({ kind: 'template', name: entry.name })}
                />
              ))
            )}
          </div>
        </Presence>
      </div>
    </section>
  )
}
