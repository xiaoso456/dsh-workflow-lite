/**
 * dsh-workflow-lite — 收东西的入口：「发现」页「添加」那一栏（`DiscoverAdd.tsx`）里的长条、标题、能读的东西和读的步骤。
 *
 * - {@link ImportEntry}：一个带边框的长条，左边的图标、输入框后面的小字跟着认出的类型变（工作流包、源清单、仓库），
 *   竖线隔开，右边「选择文件」（`files` 时才有）和主按钮；回车或点主按钮开始。
 *   框里空着时粘进链接（`files` 时还有文件）直接读；选了文件时框里换成文件名和大小，点 × 清掉；
 * - {@link EntryHead}：这一栏的标题，和工作流中心别的右栏标题同一套（左边一块带颜色的图标，右边可放「返回」）；
 * - {@link ReadableKinds}：还没读东西时下面一个虚线框，一句说明加四张能读的东西的小卡片（两列）：
 *   本机文件、下载链接、源清单、仓库；
 * - {@link ReadSteps}：读的过程按步骤列出来。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/ImportEntry
 */

import { useRef } from 'react'
import { PACK_SUFFIX } from '../../../../shared/pack.ts'
import type { LinkKind } from '../../../../shared/remoteLink.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { formatBytes } from '../../../model/fileKind.ts'
import { type Incoming, incomingFrom, linkHint } from '../../../model/incoming.ts'
import { cx } from '../../kit/cx.ts'
import { Icon, type IconName } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import hub from '../hub.module.css'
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
  /** 各处 `data-testid` 的前缀。 */
  testId: string
  onText(text: string): void
  /** 读输入框里的链接。 */
  onRead(): void
  /** 选了 / 粘进来一个文件，或粘进来一个链接：直接读。 */
  onIncoming(incoming: Incoming): void
  onClear(): void
  /** 给了的话，读着的时候主按钮换成「取消」，点了停下这次读取。 */
  onCancel?(): void
}): React.JSX.Element {
  const { t, testId } = props
  const fileRef = useRef<HTMLInputElement>(null)
  const hint = linkHint(props.text)
  const kind: LinkKind = hint === null || hint === 'invalid' ? 'link' : hint
  return (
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
              className={cx(ui.btn, ui.icon, ui.small, ui.inRow, css.clear)}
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
      <span className={ui.divider} />
      {props.files && (
        <button
          type="button"
          className={cx(ui.btn, ui.small)}
          disabled={props.busy}
          data-testid="wl-pack-pick"
          onClick={() => fileRef.current?.click()}
        >
          <Icon name="folderOpen" size={14} />
          {t('imp.pick')}
        </button>
      )}
      {props.busy && props.onCancel !== undefined ? (
        <button
          type="button"
          className={cx(ui.btn, ui.small, css.go)}
          data-testid={`${testId}-cancel`}
          onClick={props.onCancel}
        >
          {t('common.cancel')}
        </button>
      ) : (
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.primary, css.go)}
          disabled={props.busy || props.file !== null || hint === null || hint === 'invalid'}
          data-testid={`${testId}-read`}
          onClick={props.onRead}
        >
          {props.action}
        </button>
      )}
      {props.files && (
        <input
          ref={fileRef}
          type="file"
          accept={`${PACK_SUFFIX},.zip,application/zip,.json,application/json`}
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
    <header className={hub.wfHead}>
      <span className={cx(ui.kind, hub.wfMark)} data-color={props.color}>
        <Icon name={props.icon} size={17} />
      </span>
      <div className={hub.wfHeadText}>
        <p className={hub.wfTitle}>{props.title}</p>
        <p className={cx(hub.wfSub, css.headSub)}>{props.sub}</p>
      </div>
      {props.children}
    </header>
  )
}

/** 能读的东西，一种一张卡：本机文件、下载链接（都是工作流包）、源清单、仓库。 */
const KIND_CARDS: readonly {
  key: string
  icon: IconName
  color: string
  title: LocaleKey
  desc: LocaleKey
}[] = [
  { key: 'file', icon: 'folderOpen', color: 'blue', title: 'imp.fileTitle', desc: 'imp.fileDesc' },
  { key: 'link', icon: 'link', color: 'green', title: 'imp.linkTitle', desc: 'imp.linkDesc' },
  { key: 'index', icon: 'library', color: 'teal', title: 'imp.kind.index', desc: 'imp.indexDesc' },
  { key: 'repo', icon: 'branch', color: 'amber', title: 'imp.repoTitle', desc: 'imp.repoDesc' },
]

/** 还没读东西时：虚线框里一句说明，下面几张能读的东西的小卡片；拖着东西经过时框亮起来。 */
export function ReadableKinds(props: {
  t: T
  title: string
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
        {KIND_CARDS.map((card) => (
          <div key={card.key} className={css.kindCard}>
            <span className={cx(ui.kind, css.kindIcon)} data-color={card.color}>
              <Icon name={card.icon} size={14} />
            </span>
            <span className={css.kindText}>
              <span className={css.kindName}>{t(card.title)}</span>
              <span className={css.kindDesc}>{t(card.desc)}</span>
            </span>
          </div>
        ))}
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
  /** 跟在这一步后面的东西（经镜像的签）。 */
  after?: React.ReactNode
}

export function ReadSteps(props: { steps: readonly ReadStep[] }): React.JSX.Element {
  return (
    <ol className={css.steps} data-testid="wl-imp-steps">
      {props.steps.map((step) => (
        <li key={step.key} className={css.step} data-done={step.done}>
          <span className={css.stepMark}>
            {step.done ? <Icon name="check" size={12} /> : <span className={hub.spinner} />}
          </span>
          <span className={css.stepLabel}>{step.label}</span>
          {step.detail !== undefined && <span className={css.stepDetail}>{step.detail}</span>}
          {step.after}
        </li>
      ))}
    </ol>
  )
}
