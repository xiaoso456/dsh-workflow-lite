/**
 * dsh-workflow-lite — 导入预览的「导入成」：导入后本机会有哪几张工作流，各自的版本怎么变。
 *
 * 一行一张：图标、名字、一条横向小时间线（已有的灰圈、新加的蓝圈、导入后的内容实心蓝）、数目、状态。
 * 名字没撞就只有「新建」那一行，名字后面一支铅笔，点了在行里改。撞了上面一条分段「另存为新的 / 并入已有的」：
 * 另存是原来那张（不动，淡）加新的那张；并入只有同名那张，下面一句新加几版、跳过几版、内容换成哪一版。
 * 并入**不自动存**本机现在的内容：没存成版本就提醒一句，句末「存为版本」当场存，存下的那版接进时间线。
 * 两种叠在一格里、高度按高的那种占住：来回切时下面的几节不跟着上下跳。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/import/ImportTarget
 */

import { useEffect, useRef, useState } from 'react'
import type { PackImportPreview } from '../../../../shared/pack.ts'
import type { T } from '../../../i18n.ts'
import {
  type ImportTrack,
  importPlan,
  mergeSentence,
  type TrackVersion,
} from '../../../model/importPlan.ts'
import type { ImportChoice } from '../../../model/pack.ts'
import { errorMessage } from '../../../rpc.ts'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import { Segmented } from '../../kit/Segmented.tsx'
import ui from '../../kit/ui.module.css'
import { useLineExit } from '../../motion/exits.tsx'
import { FadeStack } from '../../motion/stage.tsx'
import hub from '../hub.module.css'
import { PackSection } from '../PackRow.tsx'
import pack from '../pack.module.css'
import { TitleText } from '../TitleEdit.tsx'
import css from './importPreview.module.css'
import { TrackCount, VersionTrack } from './VersionTrack.tsx'

/** 并入前「存为版本」走到哪了。 */
type SaveState =
  | { kind: 'idle' }
  | { kind: 'busy' }
  | { kind: 'saved'; n: number }
  | { kind: 'failed'; text: string }

export function ImportTarget(props: {
  t: T
  preview: PackImportPreview
  choice: ImportChoice
  /** 新名字有什么问题（空、重名）；并入时不看。 */
  nameProblem: string | null
  onChoice(choice: ImportChoice): void
  /** 把同名那张现在的内容存成一版，回版本号。 */
  onSaveCurrent(): Promise<number>
}): React.JSX.Element {
  const { t, preview, choice, onChoice } = props
  const [save, setSave] = useState<SaveState>({ kind: 'idle' })
  const saved = save.kind === 'saved' ? { n: save.n, note: t('pack.saveNote') } : null
  const asNew = importPlan(preview, { ...choice, mode: 'new' }, saved)
  const merged = importPlan(preview, { ...choice, mode: 'merge' }, saved)
  /** 新加那一段可能出现的全部版本：换选法时点从这里面展开、收起。 */
  const pool = preview.versions.map((version) => ({ n: version.n, note: version.note }))

  const saveNow = (): void => {
    setSave({ kind: 'busy' })
    props.onSaveCurrent().then(
      (n) => setSave({ kind: 'saved', n }),
      (caught: unknown) => setSave({ kind: 'failed', text: errorMessage(caught) }),
    )
  }

  const newPane = (
    <div className={css.after}>
      {asNew.kept !== null && (
        <TargetRow
          t={t}
          name={preview.name}
          track={asNew.kept}
          pool={pool}
          status={t('pack.row.keep')}
          testId="wl-pack-row-kept"
        />
      )}
      <TargetRow
        t={t}
        hot
        name={
          <NewName
            t={t}
            name={choice.name}
            problem={props.nameProblem}
            onName={(name) => onChoice({ ...choice, name })}
          />
        }
        track={asNew.track}
        pool={pool}
        status={t('pack.row.new')}
        testId="wl-pack-row-new"
      />
      {props.nameProblem !== null && (
        <p className={css.sub}>
          <span className={pack.fieldError}>{props.nameProblem}</span>
        </p>
      )}
    </div>
  )
  if (!preview.exists) {
    return (
      <PackSection flat title={t('pack.sectionName')} testId="wl-pack-target">
        <div className={css.target}>{newPane}</div>
      </PackSection>
    )
  }

  const mergePane = (
    <div className={css.pane}>
      <div className={css.after}>
        <TargetRow
          t={t}
          hot
          name={preview.name}
          track={merged.track}
          pool={pool}
          status={t('pack.row.merge')}
          testId="wl-pack-row-merge"
        />
        <p className={cx(css.sub, css.hint)} data-testid="wl-pack-merge-plan">
          {mergeSentence(t, merged)}
        </p>
      </div>
      {preview.unsaved &&
        (save.kind === 'saved' ? (
          <p className={cx(css.sub, css.saveLine)} data-tone="ok" data-testid="wl-pack-merge-saved">
            <Icon name="check" size={13} />
            <span>{t('pack.savedBefore').replace('{n}', String(save.n))}</span>
          </p>
        ) : (
          <p
            className={cx(css.sub, css.saveLine)}
            data-tone="warn"
            data-testid="wl-pack-merge-unsaved"
          >
            <Icon name="alert" size={13} />
            <span>{t('pack.mergeUnsaved')}</span>
            <button
              type="button"
              className={pack.sectionLink}
              disabled={save.kind === 'busy'}
              data-testid="wl-pack-merge-save"
              onClick={saveNow}
            >
              {t('ver.save')}
            </button>
            {save.kind === 'failed' && <span className={css.saveError}>{save.text}</span>}
          </p>
        ))}
      {preview.clashes.length > 0 && (
        <div className={cx(css.sub, pack.fieldRow)}>
          <span className={hub.wfSub}>
            {t('pack.clashes').replace('{n}', String(preview.clashes.length))}
          </span>
          <div className={css.choice}>
            <Segmented<ImportChoice['assets']>
              label={t('pack.clashes').replace('{n}', String(preview.clashes.length))}
              value={choice.assets}
              options={[
                { value: 'local', label: t('pack.keepLocal') },
                { value: 'package', label: t('pack.usePackage') },
              ]}
              onChange={(assets) => onChoice({ ...choice, assets })}
            />
          </div>
        </div>
      )}
    </div>
  )
  return (
    <PackSection
      flat
      title={t('pack.sectionName')}
      note={
        <>
          <span className={cx(hub.tag, css.clashTag)} data-tone="warn">
            {t('pack.clashTag')}
          </span>
          <span>{t('pack.exists').replace('{name}', preview.name)}</span>
        </>
      }
      testId="wl-pack-target"
    >
      <div className={css.target}>
        <div className={css.mode}>
          <Segmented<ImportChoice['mode']>
            label={t('pack.sectionName')}
            value={choice.mode}
            fit
            testId="wl-pack-mode"
            options={[
              { value: 'new', label: t('pack.asNew'), icon: 'plus' },
              { value: 'merge', label: t('pack.merge'), icon: 'moveIn' },
            ]}
            onChange={(mode) => onChoice({ ...choice, mode })}
          />
        </div>
        <FadeStack
          at={choice.mode}
          items={[
            { key: 'new', node: newPane },
            { key: 'merge', node: mergePane },
          ]}
        />
      </div>
    </PackSection>
  )
}

/**
 * 导入后的一张工作流：图标、名字、小时间线、数目、状态。`hot` = 这次会写的那张。
 * 名字是字时这里包一层（太长省略）；是输入框时原样放进那一格（它自己管宽度，底线要画出格子下沿）。
 */
function TargetRow(props: {
  t: T
  hot?: boolean
  name: React.ReactNode
  track: ImportTrack
  pool: readonly TrackVersion[]
  status: string
  testId: string
}): React.JSX.Element {
  const hot = props.hot === true
  return (
    <div className={css.afterRow} data-hot={hot} data-testid={props.testId}>
      <span className={cx(ui.kind, css.afterMark)} data-color={hot ? 'blue' : 'slate'}>
        <Icon name="hub" size={11} />
      </span>
      {typeof props.name === 'string' ? (
        <span className={css.afterName}>{props.name}</span>
      ) : (
        props.name
      )}
      <VersionTrack t={props.t} track={props.track} pool={props.pool} />
      <TrackCount t={props.t} track={props.track} />
      <span className={css.afterStatus}>{props.status}</span>
    </div>
  )
}

/**
 * 新那张的名字：平时是名字 + 铅笔（和工作流中心的标题一样），点了换成底线输入框，边打边改，「导入」跟着名字行不行。
 * 回车、失焦收起；名字不行（空、重名）就留在框里，线和下面那句标红。Esc 换回改之前的名字收起（只退出改名）。
 * 名字 `wl-pack-name`、铅笔 `wl-pack-name-rename`、输入框 `wl-pack-name-input`。
 */
function NewName(props: {
  t: T
  name: string
  /** 名字有什么问题；`null` = 能用。 */
  problem: string | null
  onName(name: string): void
}): React.JSX.Element {
  const [editing, setEditing] = useState(false)
  const nameRef = useRef<HTMLButtonElement>(null)
  /** 改名是用键盘收的：回到名字上，Tab 接着能用（点别处失焦收的不抢焦点）。 */
  const refocus = useRef(false)
  useEffect(() => {
    if (editing || !refocus.current) return
    refocus.current = false
    nameRef.current?.focus({ preventScroll: true })
  }, [editing])
  if (editing) {
    return (
      <NameInput
        {...props}
        label={props.t('pack.nameLabel')}
        onDone={(focus) => {
          refocus.current = focus
          setEditing(false)
        }}
      />
    )
  }
  return (
    <TitleText
      text={props.name}
      label={props.t('wf.rename')}
      testId="wl-pack-name"
      size="row"
      nameRef={nameRef}
      onEdit={() => setEditing(true)}
    />
  )
}

function NameInput(props: {
  name: string
  problem: string | null
  label: string
  onName(name: string): void
  /** 收起；`focus` = 焦点还在这儿（回车、Esc），回到名字上。 */
  onDone(focus: boolean): void
}): React.JSX.Element {
  const ref = useRef<HTMLInputElement>(null)
  const lineRef = useLineExit()
  /** 打开时的名字：Esc 换回它。 */
  const [before] = useState(props.name)
  /** 收起之后输入框被卸掉时可能还会补一个 blur：那一下不再收一次（会把「回到名字上」冲掉）。 */
  const settled = useRef(false)
  useEffect(() => {
    ref.current?.select()
  }, [])
  const done = (focus: boolean): void => {
    if (settled.current || props.problem !== null) return
    settled.current = true
    props.onDone(focus)
  }
  return (
    <span className={cx(ui.editRow, css.nameField)}>
      <span
        ref={lineRef}
        className={ui.lineField}
        data-invalid={props.problem !== null || undefined}
      >
        <input
          ref={ref}
          className={cx(ui.lineInput, css.nameInput)}
          value={props.name}
          maxLength={64}
          aria-label={props.label}
          aria-invalid={props.problem !== null}
          data-testid="wl-pack-name-input"
          onChange={(event) => props.onName(event.currentTarget.value)}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing) return
            if (event.key === 'Enter') {
              event.preventDefault()
              done(true)
            }
            if (event.key === 'Escape') {
              event.preventDefault()
              event.stopPropagation()
              settled.current = true
              props.onName(before)
              props.onDone(true)
            }
          }}
          onBlur={() => done(false)}
        />
      </span>
    </span>
  )
}
