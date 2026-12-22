/**
 * dsh-workflow-lite — 自己做的来源里填一条工作流：模态框里的名称、版本、地址、说明、标签。
 *
 * 「添加」/「完成」时才一次交出去，交出去的总是填好的；没存成就留着接着改。填到一半点遮罩不关，Esc 和「取消」照常。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/discover/maker/EntryDialog
 */

import { useEffect, useId, useRef, useState } from 'react'
import type { T } from '../../../../i18n.ts'
import {
  blankEntry,
  type DraftEntry,
  isEntryUrl,
  missingFields,
  sameDraft,
  tidyEntry,
} from '../../../../model/sourceDraft.ts'
import { cx } from '../../../kit/cx.ts'
import { HelpList, HelpTip } from '../../../kit/HelpTip.tsx'
import { Icon } from '../../../kit/Icon.tsx'
import { Modal } from '../../../kit/Modal.tsx'
import { Stepper } from '../../../kit/NumberStep.tsx'
import overlay from '../../../kit/overlay.module.css'
import { TextArea } from '../../../kit/TextArea.tsx'
import ui from '../../../kit/ui.module.css'
import form from '../../form.module.css'
import type { TagColors } from '../../workflows/TagMark.tsx'
import type { TagChoice } from '../../workflows/TagPicker.tsx'
import { TagRow } from '../../workflows/Tags.tsx'
import css from './entryDialog.module.css'

/** 版本号填得到的最大值。 */
const MAX_VERSION = 9999

/** 地址能填的几种样子：网址，或相对清单的文件路径。 */
const ADDRESS_EXAMPLES = [
  'mk.urlExample.release',
  'mk.urlExample.raw',
  'mk.urlExample.file',
  'mk.urlExample.path',
] as const

/** 名称后面的「?」：浮层里先是这一项的名字，再是说明。 */
function FieldHelp(props: {
  title: string
  testId: string
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <HelpTip label={props.title} testId={props.testId}>
      <p className={ui.hintTitle}>{props.title}</p>
      {props.children}
    </HelpTip>
  )
}

export function EntryDialog(props: {
  t: T
  /** `null` = 新加一条。 */
  initial: DraftEntry | null
  /** 本机用过的标签，挑着用。 */
  catalog: readonly TagChoice[]
  colors: TagColors
  /** 存下；没存成（原因已经提示过）是 `false`。 */
  onSave(entry: DraftEntry): Promise<boolean>
  onClose(): void
}): React.JSX.Element {
  const { t, initial } = props
  const id = useId()
  const [start] = useState(() => initial ?? blankEntry())
  const [entry, setEntry] = useState(start)
  const edit = (change: Partial<DraftEntry>): void => setEntry((now) => ({ ...now, ...change }))
  const nameRef = useRef<HTMLInputElement>(null)
  const urlRef = useRef<HTMLInputElement>(null)
  // 新加的从名称填起；已有的多半是来改地址的（从本机选的只填了文件名）。
  useEffect(() => {
    const target = initial === null ? nameRef.current : urlRef.current
    target?.focus()
    target?.setSelectionRange(target.value.length, target.value.length)
  }, [])

  const badUrl = entry.url.trim() !== '' && !isEntryUrl(entry.url)
  const valid = missingFields(entry).length === 0
  const title = t(initial === null ? 'mk.addEntry' : 'mk.editEntry')
  const [saving, setSaving] = useState(false)
  const submit = async (): Promise<void> => {
    if (!valid || saving) return
    setSaving(true)
    if (await props.onSave(tidyEntry(entry))) props.onClose()
    else setSaving(false)
  }
  return (
    <Modal
      label={title}
      testId="wl-mk-dialog"
      onDismiss={() => {
        if (sameDraft(entry, start)) props.onClose()
      }}
    >
      <form
        className={overlay.sheetForm}
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
        onKeyDown={(event) => {
          if (event.key === 'Escape') {
            event.stopPropagation()
            props.onClose()
            return
          }
          if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
            event.preventDefault()
            void submit()
          }
        }}
      >
        <header className={overlay.sheetHead}>
          <span className={overlay.sheetIcon}>
            <Icon name="hub" size={16} />
          </span>
          <div className={overlay.sheetTitles}>
            <p className={overlay.sheetTitle}>{title}</p>
            <p className={overlay.sheetSub}>{t('mk.entrySub')}</p>
          </div>
          <button
            type="button"
            className={cx(ui.btn, ui.icon, ui.small)}
            aria-label={t('common.close')}
            onClick={props.onClose}
          >
            <Icon name="x" size={15} />
          </button>
        </header>
        <div className={cx(overlay.sheetBody, css.body)}>
          <div className={css.pair}>
            <div className={form.field}>
              <span className={css.labelRow}>
                <label className={form.label} htmlFor={`${id}-name`}>
                  {t('mk.field.name')}
                </label>
              </span>
              <input
                ref={nameRef}
                id={`${id}-name`}
                className={ui.input}
                value={entry.name}
                maxLength={200}
                placeholder={t('mk.entryName')}
                spellCheck={false}
                autoComplete="off"
                data-testid="wl-mk-entry-name"
                onChange={(event) => edit({ name: event.currentTarget.value })}
              />
            </div>
            <div className={form.field}>
              <span className={css.labelRow}>
                <span className={form.label}>{t('mk.field.version')}</span>
                <FieldHelp title={t('mk.field.version')} testId="wl-mk-version-help">
                  <HelpList t={t} keys={['mk.versionTip', 'mk.versionTipUpdate']} />
                </FieldHelp>
              </span>
              <Stepper
                label={t('mk.field.version')}
                value={entry.version}
                min={1}
                max={MAX_VERSION}
                digits={4}
                testId="wl-mk-entry-version"
                lessLabel={t('common.decrease')}
                moreLabel={t('common.increase')}
                onChange={(version) => edit({ version })}
              />
            </div>
          </div>
          <div className={form.field}>
            {/* 不对的地方写在名称这一行的右边：出现、消失都不推动下面的几项。 */}
            <span className={css.labelRow}>
              <label className={form.label} htmlFor={`${id}-url`}>
                {t('mk.field.url')}
              </label>
              <FieldHelp title={t('mk.field.url')} testId="wl-mk-url-help">
                <HelpList t={t} keys={['mk.urlTip', 'mk.urlTipRepo', 'mk.urlTipFile']} />
                <p className={cx(ui.hintExample, css.examples)}>
                  <span>{t('mk.example')}</span>
                  {ADDRESS_EXAMPLES.map((key) => (
                    <code key={key}>{t(key)}</code>
                  ))}
                </p>
              </FieldHelp>
              {badUrl && (
                <span className={cx(form.fieldWarn, css.problem)} data-testid="wl-mk-entry-problem">
                  {t('mk.urlBad')}
                </span>
              )}
            </span>
            <input
              ref={urlRef}
              id={`${id}-url`}
              className={cx(ui.input, ui.mono)}
              value={entry.url}
              placeholder={t('mk.entryUrl')}
              spellCheck={false}
              autoComplete="off"
              aria-invalid={badUrl}
              data-testid="wl-mk-entry-url"
              onChange={(event) => edit({ url: event.currentTarget.value })}
            />
          </div>
          <div className={form.field}>
            <label className={form.label} htmlFor={`${id}-desc`}>
              {t('mk.field.description')} <span className={css.optional}>{t('mk.optional')}</span>
            </label>
            <TextArea
              id={`${id}-desc`}
              className={cx(ui.textarea, form.fieldArea)}
              value={entry.description}
              rows={2}
              maxLength={2000}
              placeholder={t('mk.entryDesc')}
              data-testid="wl-mk-entry-desc"
              onChange={(event) => edit({ description: event.currentTarget.value })}
            />
          </div>
          <div className={form.field}>
            <span className={form.label}>
              {t('mk.field.tags')} <span className={css.optional}>{t('mk.optional')}</span>
            </span>
            {/* 单独一行：标签排按同一行里剩下的宽决定放几个。 */}
            <div className={css.tagLine}>
              <TagRow
                t={t}
                name={entry.id}
                label={entry.name}
                tags={entry.tags}
                catalog={props.catalog}
                colors={props.colors}
                onChange={(tags) => edit({ tags })}
              />
            </div>
          </div>
        </div>
        <footer className={overlay.sheetFoot}>
          <span className={ui.grow} />
          <button
            type="button"
            className={cx(ui.btn, ui.small)}
            data-testid="wl-mk-dialog-cancel"
            onClick={props.onClose}
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            className={cx(ui.btn, ui.small, ui.primary)}
            disabled={!valid || saving}
            data-testid="wl-mk-dialog-done"
          >
            <Icon name="check" size={14} />
            {t(initial === null ? 'res.addDone' : 'out.done')}
          </button>
        </footer>
      </form>
    </Modal>
  )
}
