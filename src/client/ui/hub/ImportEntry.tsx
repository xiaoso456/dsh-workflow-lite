/**
 * dsh-workflow-lite — 收东西的入口：「工作流」页的导入和「发现」页的添加来源共用这一套。
 *
 * - {@link ImportEntry}：一个带边框的长条，左边的图标、输入框后面的小字跟着认出的类型变（工作流包、源清单、仓库），
 *   竖线隔开，右边「选择文件」（`files` 时才有）和主按钮；回车或点主按钮开始。
 *   框里空着时 Ctrl+V 粘进链接（`files` 时还有文件）直接读；选了文件时框里换成文件名和大小，点 × 清掉。
 *   长条下面一行快捷键提示；
 * - {@link EntryHead}：这一栏的标题（左边一块带颜色的图标，右边可放「返回」）；
 * - {@link ReadableKinds}：还没读东西时下面一个虚线框，一句说明加几张能读的东西的小卡片（两列）；
 *   还不支持的一种（介绍页面）先占着位置，标「以后支持」；
 * - {@link ReadSteps}：读的过程按步骤列出来。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/ImportEntry
 */

import { useRef } from 'react'
import { PACK_SUFFIX } from '../../../shared/pack.ts'
import type { LinkKind } from '../../../shared/remoteLink.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import { type Incoming, incomingFrom, linkHint } from '../../model/incoming.ts'
import { cx } from '../kit/cx.ts'
import { Icon, type IconName } from '../kit/Icon.tsx'
import ui from '../kit/ui.module.css'
import hub from './hub.module.css'
import css from './importEntry.module.css'

const KIND_ICON: Record<LinkKind, IconName> = {
  package: 'package',
  index: 'library',
  repo: 'branch',
  link: 'link',
}

const KIND_LABEL: Record<LinkKind, LocaleKey> = {
  package: 'imp.kind.package',
  index: 'imp.kind.index',
  repo: 'imp.kind.repo',
  link: 'imp.kind.link',
}

/** 粘贴的快捷键：苹果系统是 ⌘，别的是 Ctrl。 */
const PASTE_MOD = /Mac|iPhone|iPad/u.test(globalThis.navigator?.platform ?? '') ? '⌘' : 'Ctrl'

export function ImportEntry(props: {
  t: T
  text: string
  file: File | null
  busy: boolean
  /** 收不收本机文件：「选择文件」、粘贴文件。 */
  files: boolean
  placeholder: string
  /** 主按钮上的字（读取、添加）。 */
  action: string
  /** 长条下面快捷键后面那句。 */
  hint: string
  /** 各处 `data-testid` 的前缀。 */
  testId: string
  onText(text: string): void
  /** 读输入框里的链接。 */
  onRead(): void
  /** 选了 / 粘进来一个文件，或粘进来一个链接：直接读。 */
  onIncoming(incoming: Incoming): void
  onClear(): void
}): React.JSX.Element {
  const { t, testId } = props
  const fileRef = useRef<HTMLInputElement>(null)
  const hint = linkHint(props.text)
  const kind: LinkKind = hint === null || hint === 'invalid' ? 'link' : hint
  return (
    <div className={css.entry}>
      <div
        className={css.bar}
        data-busy={props.busy}
        data-invalid={hint === 'invalid'}
        data-testid={`${testId}-bar`}
      >
        {props.file !== null ? (
          <span className={css.chip} data-testid={`${testId}-file`}>
            <span className={css.icon} data-kind="package">
              <Icon name="package" size={15} />
            </span>
            <span className={css.fileTag}>
              <span className={css.chipName} data-wl-tip={props.file.name} data-wl-tip-overflow>
                {props.file.name}
              </span>
              <span className={css.chipSize}>{formatBytes(props.file.size)}</span>
              <button
                type="button"
                className={css.clear}
                aria-label={t('imp.clear')}
                data-wl-tip={t('imp.clear')}
                disabled={props.busy}
                data-testid={`${testId}-clear`}
                onClick={props.onClear}
              >
                <Icon name="x" size={12} />
              </button>
            </span>
          </span>
        ) : (
          <>
            <span className={css.icon} data-kind={hint ?? 'empty'}>
              <Icon
                key={hint === 'invalid' ? 'alert' : kind}
                name={hint === 'invalid' ? 'alert' : KIND_ICON[kind]}
                size={15}
              />
            </span>
            <input
              className={css.input}
              value={props.text}
              placeholder={props.placeholder}
              spellCheck={false}
              autoComplete="off"
              disabled={props.busy}
              aria-label={props.placeholder}
              aria-invalid={hint === 'invalid'}
              data-testid={`${testId}-input`}
              onChange={(event) => props.onText(event.currentTarget.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && hint !== null && hint !== 'invalid') {
                  event.preventDefault()
                  props.onRead()
                }
              }}
              onPaste={(event) => {
                // 框里空着时粘进来的链接（和文件）直接读；框里已经有字时照常粘贴（在改地址）。
                if (props.text.trim() !== '') return
                const incoming = incomingFrom(event.clipboardData)
                if (incoming === null || ('file' in incoming && !props.files)) return
                event.preventDefault()
                if ('link' in incoming) props.onText(incoming.link)
                props.onIncoming(incoming)
              }}
            />
            {hint !== null && (
              <span
                className={css.kind}
                data-invalid={hint === 'invalid'}
                data-testid={`${testId}-kind`}
              >
                {hint === 'invalid' ? t('imp.notLink') : t(KIND_LABEL[hint])}
              </span>
            )}
          </>
        )}
        <span className={css.divider} />
        {props.files && (
          <button
            type="button"
            className={css.ghost}
            disabled={props.busy}
            data-testid="wl-pack-pick"
            onClick={() => fileRef.current?.click()}
          >
            <Icon name="folderOpen" size={14} />
            {t('imp.pick')}
          </button>
        )}
        <button
          type="button"
          className={cx(ui.btn, ui.primary, css.go)}
          disabled={props.busy || props.file !== null || hint === null || hint === 'invalid'}
          data-testid={`${testId}-read`}
          onClick={props.onRead}
        >
          {props.action}
        </button>
        {props.files && (
          <input
            ref={fileRef}
            type="file"
            accept={`${PACK_SUFFIX},.zip,application/zip`}
            className={css.hidden}
            data-testid="wl-pack-file"
            onChange={(event) => {
              const file = event.currentTarget.files?.[0]
              event.currentTarget.value = ''
              if (file !== undefined) props.onIncoming({ file })
            }}
          />
        )}
      </div>
      <p className={css.hintLine}>
        <kbd className={css.key}>{PASTE_MOD}</kbd>
        <span>+</span>
        <kbd className={css.key}>V</kbd>
        <span>{props.hint}</span>
      </p>
    </div>
  )
}

/** 这一栏的标题：左边一块带颜色的图标，标题、一句说明，右边放按钮（「返回」）。 */
export function EntryHead(props: {
  icon: IconName
  color: string
  title: string
  sub: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className={css.head}>
      <span className={cx(ui.kind, css.headMark)} data-color={props.color}>
        <Icon name={props.icon} size={17} />
      </span>
      <div className={css.headText}>
        <p className={css.headTitle}>{props.title}</p>
        <p className={css.headSub}>{props.sub}</p>
      </div>
      {props.children}
    </div>
  )
}

/** 能读的东西：工作流包、源清单、仓库；介绍页面还不支持，先占位。 */
export type ReadableKind = 'package' | 'index' | 'repo' | 'page'

const KIND_CARD: Record<
  ReadableKind,
  { icon: IconName; color: string; title: LocaleKey; desc: LocaleKey; soon?: true }
> = {
  package: { icon: 'package', color: 'blue', title: 'imp.kind.package', desc: 'imp.packageDesc' },
  index: { icon: 'library', color: 'teal', title: 'imp.kind.index', desc: 'imp.indexDesc' },
  repo: { icon: 'branch', color: 'amber', title: 'imp.repoTitle', desc: 'imp.repoDesc' },
  page: { icon: 'file', color: 'green', title: 'imp.pageTitle', desc: 'imp.pageDesc', soon: true },
}

/** 还没读东西时：虚线框里一句说明，下面几张能读的东西的小卡片；拖着东西经过时框亮起来。 */
export function ReadableKinds(props: {
  t: T
  title: string
  kinds: readonly ReadableKind[]
  over: boolean
  testId: string
}): React.JSX.Element {
  const { t } = props
  return (
    <div className={css.kinds} data-over={props.over} data-testid={props.testId}>
      <p className={css.kindsTitle}>
        <Icon name="download" size={14} />
        {props.title}
      </p>
      <div className={css.kindGrid}>
        {props.kinds.map((kind) => {
          const card = KIND_CARD[kind]
          return (
            <div key={kind} className={css.kindCard} data-soon={card.soon === true}>
              <span className={cx(ui.kind, css.kindIcon)} data-color={card.color}>
                <Icon name={card.icon} size={14} />
              </span>
              <span className={css.kindText}>
                <span className={css.kindName}>
                  {t(card.title)}
                  {card.soon === true && <span className={css.soon}>{t('imp.soon')}</span>}
                </span>
                <span className={css.kindDesc}>{t(card.desc)}</span>
              </span>
            </div>
          )
        })}
      </div>
    </div>
  )
}

/** 读的过程里的一步：在做（转圈）或做完了（勾），可带一句细节。 */
export interface ReadStep {
  key: string
  label: string
  detail?: string
  done: boolean
  /** 镜像没取到这类：标成提醒的颜色。 */
  warn?: boolean
}

export function ReadSteps(props: { steps: readonly ReadStep[] }): React.JSX.Element {
  return (
    <ol className={css.steps} data-testid="wl-imp-steps">
      {props.steps.map((step) => (
        <li
          key={step.key}
          className={css.step}
          data-done={step.done}
          data-warn={step.warn === true}
        >
          <span className={css.stepMark}>
            {step.done ? (
              <Icon name={step.warn === true ? 'alert' : 'check'} size={12} />
            ) : (
              <span className={hub.spinner} />
            )}
          </span>
          <span className={css.stepLabel}>{step.label}</span>
          {step.detail !== undefined && <span className={css.stepDetail}>{step.detail}</span>}
        </li>
      ))}
    </ol>
  )
}
