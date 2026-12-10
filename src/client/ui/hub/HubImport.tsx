/**
 * dsh-workflow-lite — 工作流中心「工作流」页右栏：导入。一个入口收文件和链接（{@link ImportEntry}，和「发现」页添加来源共用）。
 *
 * - 本机文件：一块块传到主机暂存 → 主机解开、校验 → 预览（{@link ImportPreview}）→ 确认 → 落盘；
 * - 链接：主机取回来自己认——是工作流包就暂存好进预览；是源清单就列出其中的工作流（{@link SourceEntries}），
 *   点哪条取哪条再进预览，可勾「添加为来源」（缺省勾上，导入时加进「发现」）；仓库地址按约定读根目录的清单；
 *   都不是就说读到了什么、能用的链接长什么样。
 * - 读的过程按步骤列出来（连接、下载多大、经哪个镜像、校验）。
 *
 * 拖到这一页上、在页面上粘贴的文件或链接由外面交进来（`incoming`），一进来就开始读。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/HubImport
 */

import { useEffect, useRef, useState } from 'react'
import type { PackImportPreview } from '../../../shared/pack.ts'
import { parseLink } from '../../../shared/remoteLink.ts'
import type { FetchTrace, SourceEntryView, SourceView } from '../../../shared/wire/remote.ts'
import { applyImport } from '../../app/importApply.ts'
import { uploadPack } from '../../app/packTransfer.ts'
import type { T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import type { Incoming } from '../../model/incoming.ts'
import { hostOf, sourceTitle } from '../../model/sources.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../rpc.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import ui from '../kit/ui.module.css'
import { Presence } from '../motion/exits.tsx'
import { Checkbox } from '../motion/marks.tsx'
import type { PackScope } from './HubExport.tsx'
import hub from './hub.module.css'
import css from './hubImport.module.css'
import { EntryHead, ImportEntry, ReadableKinds, type ReadStep, ReadSteps } from './ImportEntry.tsx'
import { ImportPreview } from './ImportPreview.tsx'
import entryCss from './importEntry.module.css'
import { Callout } from './PackRow.tsx'
import pack from './pack.module.css'
import { SourceEntries } from './SourceEntries.tsx'

/** 读到的源清单（导入其中一条之后还能回到这里）。 */
interface IndexView {
  source: SourceView
  trace: FetchTrace
  /** 「添加为来源」勾着。 */
  add: boolean
}

type Phase =
  | { kind: 'pick' }
  | { kind: 'busy'; steps: ReadStep[] }
  | { kind: 'index'; view: IndexView }
  | {
      kind: 'preview'
      preview: PackImportPreview
      trace: FetchTrace | null
      /** 从清单里点进来的：取消时回到清单。 */
      from: IndexView | null
    }

/** 本机文件只能是工作流包（看后缀；内容由主机再验）。 */
function looksLikePackage(file: File): boolean {
  const name = file.name.toLowerCase()
  return name.endsWith('.zip')
}

/** 下载那一步：多大、经哪个镜像。 */
function downloadSteps(t: T, trace: FetchTrace): ReadStep[] {
  const steps: ReadStep[] = [
    {
      key: 'connect',
      label: t('imp.step.connect').replace('{host}', hostOf(trace.final)),
      done: true,
    },
    {
      key: 'download',
      label: t('imp.step.downloaded').replace('{size}', formatBytes(trace.bytes)),
      ...(trace.via === undefined
        ? {}
        : { detail: t('imp.step.via').replace('{mirror}', trace.via) }),
      done: true,
    },
  ]
  if (trace.fellBack !== undefined) {
    steps.push({
      key: 'fellBack',
      label: t('imp.step.fellBack'),
      detail: trace.fellBack,
      done: true,
      warn: true,
    })
  }
  return steps
}

export function HubImport(props: {
  t: T
  rpc: WorkflowLiteRpc
  scope: PackScope
  /** 拖到 / 粘贴到页面上的文件或链接：一进来就开始读（`seq` 变了算新的一次）。 */
  incoming: { incoming: Incoming; seq: number } | null
  /** 有东西正拖在这一页上（高亮虚线框）。 */
  over: boolean
  /** 已有的工作流名（小写，判断新名字撞没撞）。 */
  taken: ReadonlySet<string>
  /** 编辑页正开着的那张（并入它之前先把改动写下去）。 */
  current: string | null
  flush(): Promise<boolean>
  onBack(): void
  /** 导入完了：选中它、回版本页，带一句结果；`reload` = 编辑页正开着它，要按磁盘重新加载。 */
  onDone(name: string, text: string, reload: boolean): void
  /** 清单里本机导入过、来源又更新了的：打开更新对话框。 */
  onUpdate(workflow: string): void
  /** 清单里本机导入过的：选中它。 */
  onShow(workflow: string): void
  /** 加了来源（「发现」页跟上）。 */
  onSourceAdded?: () => void
}): React.JSX.Element {
  const { t, rpc } = props
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' })
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<{ text: string; shapes: boolean } | null>(null)
  const [entryBusy, setEntryBusy] = useState<string | null>(null)
  /** 传上去 / 取回来还没导入的暂存：离开这一页时让主机删掉。 */
  const pending = useRef<string | null>(null)
  /** 每读一次加一：读到一半又换了东西，旧的那次的结果不要。 */
  const seq = useRef(0)

  const drop = (): void => {
    const token = pending.current
    pending.current = null
    if (token !== null) void rpc.call('pack/discard', { token }).catch(() => undefined)
  }
  useEffect(() => drop, [])

  const fail = (caught: unknown, shapes = false): void => {
    setError({ text: errorMessage(caught), shapes })
    setPhase({ kind: 'pick' })
  }

  const inspect = async (
    mine: number,
    token: string,
    trace: FetchTrace | null,
    steps: ReadStep[],
    from: IndexView | null,
  ): Promise<void> => {
    pending.current = token
    setPhase({
      kind: 'busy',
      steps: [...steps, { key: 'verify', label: t('imp.step.verify'), done: false }],
    })
    const preview = await rpc.call('pack/inspect', { token, ...props.scope })
    if (mine !== seq.current) return
    setPhase({ kind: 'preview', preview, trace, from })
  }

  const readFile = async (picked: File): Promise<void> => {
    const mine = ++seq.current
    drop()
    setError(null)
    setFile(picked)
    setText('')
    if (!looksLikePackage(picked)) {
      setError({ text: t('imp.notPackage').replace('{name}', picked.name), shapes: false })
      setPhase({ kind: 'pick' })
      return
    }
    const uploadStep = (done: number, total: number): ReadStep => ({
      key: 'upload',
      label: t('pack.uploading')
        .replace('{done}', formatBytes(done))
        .replace('{total}', formatBytes(total)),
      done: done >= total,
    })
    setPhase({ kind: 'busy', steps: [uploadStep(0, picked.size)] })
    try {
      const token = await uploadPack(rpc, picked, (done, total) => {
        if (mine === seq.current) setPhase({ kind: 'busy', steps: [uploadStep(done, total)] })
      })
      if (mine !== seq.current) {
        void rpc.call('pack/discard', { token }).catch(() => undefined)
        return
      }
      await inspect(mine, token, null, [uploadStep(picked.size, picked.size)], null)
    } catch (caught) {
      if (mine === seq.current) fail(caught)
    }
  }

  const readLink = async (link: string): Promise<void> => {
    const parsed = parseLink(link)
    if (parsed === null) {
      setError({ text: t('imp.notLink'), shapes: true })
      return
    }
    const mine = ++seq.current
    drop()
    setError(null)
    setFile(null)
    setPhase({
      kind: 'busy',
      steps: [
        {
          key: 'connect',
          label: t('imp.step.connect').replace('{host}', hostOf(parsed.url)),
          done: false,
        },
      ],
    })
    try {
      const read = await rpc.call('remote/read', { url: link.trim() })
      if (mine !== seq.current) {
        if (read.kind === 'package') {
          void rpc.call('pack/discard', { token: read.token }).catch(() => undefined)
        }
        return
      }
      const steps = downloadSteps(t, read.trace)
      if (read.kind === 'package') {
        await inspect(mine, read.token, read.trace, steps, null)
        return
      }
      setPhase({
        kind: 'index',
        view: { source: read.source, trace: read.trace, add: !read.source.added },
      })
    } catch (caught) {
      if (mine === seq.current) fail(caught, true)
    }
  }

  const receive = (incoming: Incoming): void => {
    if ('file' in incoming) void readFile(incoming.file)
    else {
      setText(incoming.link)
      void readLink(incoming.link)
    }
  }

  // 拖进来 / 粘贴进来的：进页面就开始。
  const outside = props.incoming
  useEffect(() => {
    if (outside !== null) receive(outside.incoming)
  }, [outside?.seq])

  const importEntry = async (view: IndexView, entry: SourceEntryView): Promise<void> => {
    const mine = ++seq.current
    setError(null)
    setEntryBusy(entry.id)
    try {
      if (view.add && !view.source.added) {
        // 勾着「添加为来源」：导入时顺手加进「发现」（加不上不挡导入）。
        await rpc
          .call('remote/sourceAdd', { url: view.source.url })
          .then(() => props.onSourceAdded?.())
          .catch(() => undefined)
        view = { ...view, source: { ...view.source, added: true } }
      }
      const staged = await rpc.call('remote/entry', { url: view.source.url, entry: entry.id })
      if (mine !== seq.current) {
        void rpc.call('pack/discard', { token: staged.token }).catch(() => undefined)
        return
      }
      setEntryBusy(null)
      await inspect(mine, staged.token, staged.trace, downloadSteps(t, staged.trace), view)
    } catch (caught) {
      setEntryBusy(null)
      if (mine !== seq.current) return
      setError({ text: errorMessage(caught), shapes: false })
      setPhase({ kind: 'index', view })
    }
  }

  const clear = (): void => {
    seq.current += 1
    drop()
    setFile(null)
    setText('')
    setError(null)
    setPhase({ kind: 'pick' })
  }

  const cancel = (): void => {
    seq.current += 1
    drop()
    props.onBack()
  }

  const busy = phase.kind === 'busy' || entryBusy !== null
  return (
    <div
      className={cx(hub.wfDetail, hub.paneIn, pack.page, entryCss.page)}
      data-testid="wl-pack-import"
    >
      <EntryHead
        icon="download"
        color="blue"
        title={t('pack.importTitle')}
        sub={t('pack.importSub')}
      >
        <button
          type="button"
          className={cx(ui.btn, ui.small)}
          disabled={phase.kind === 'busy'}
          data-testid="wl-pack-back"
          onClick={cancel}
        >
          <Icon name="chevronLeft" size={14} />
          {t('pack.back')}
        </button>
      </EntryHead>
      <ImportEntry
        t={t}
        text={text}
        file={file}
        busy={busy}
        files
        placeholder={t('imp.placeholder')}
        action={t('imp.read')}
        hint={t('imp.pasteHint')}
        testId="wl-imp"
        onText={(next) => {
          setText(next)
          if (error?.shapes === true) setError(null)
        }}
        onRead={() => void readLink(text)}
        onIncoming={receive}
        onClear={clear}
      />
      <Presence show={error !== null}>
        {error !== null && (
          <Callout tone="error" testId="wl-pack-error">
            {error.text}
            {error.shapes && <span className={css.shapes}>{t('imp.shapes')}</span>}
          </Callout>
        )}
      </Presence>
      {phase.kind === 'busy' ? (
        <ReadSteps steps={phase.steps} />
      ) : phase.kind === 'pick' ? (
        <ReadableKinds
          t={t}
          title={t('imp.canRead')}
          kinds={['package', 'index', 'repo', 'page']}
          over={props.over}
          testId="wl-imp-kinds"
        />
      ) : phase.kind === 'index' ? (
        <IndexResult
          t={t}
          view={phase.view}
          busy={entryBusy}
          onAdd={(add) => setPhase({ kind: 'index', view: { ...phase.view, add } })}
          onImport={(entry) => void importEntry(phase.view, entry)}
          onUpdate={props.onUpdate}
          onShow={props.onShow}
        />
      ) : (
        <>
          {phase.trace !== null && <TraceLine t={t} trace={phase.trace} />}
          <ImportPreview
            key={phase.preview.token}
            t={t}
            preview={phase.preview}
            taken={props.taken}
            onCancel={() => {
              if (phase.from === null) {
                cancel()
                return
              }
              seq.current += 1
              drop()
              setPhase({ kind: 'index', view: phase.from })
            }}
            onApply={async (choice) => {
              setError(null)
              setPhase({
                kind: 'busy',
                steps: [{ key: 'apply', label: t('pack.importing'), done: false }],
              })
              try {
                const done = await applyImport(
                  { t, rpc, scope: props.scope, current: props.current, flush: props.flush },
                  phase.preview,
                  choice,
                )
                pending.current = null
                props.onDone(done.name, done.text, done.reload)
              } catch (caught) {
                setError({ text: errorMessage(caught), shapes: false })
                setPhase(phase)
              }
            }}
          />
        </>
      )}
    </div>
  )
}

/** 预览顶上一行：从哪取的、多大、经哪个镜像。 */
function TraceLine(props: { t: T; trace: FetchTrace }): React.JSX.Element {
  const { t, trace } = props
  return (
    <p className={css.trace} data-testid="wl-imp-trace">
      <Icon name="link" size={12} />
      <span className={css.traceUrl} data-wl-tip={trace.final} data-wl-tip-overflow>
        {trace.final}
      </span>
      <span>{formatBytes(trace.bytes)}</span>
      {trace.via !== undefined && <span>{t('imp.step.via').replace('{mirror}', trace.via)}</span>}
    </p>
  )
}

/** 读到源清单：来源名、地址、「添加为来源」，下面是其中的工作流。 */
function IndexResult(props: {
  t: T
  view: IndexView
  busy: string | null
  onAdd(add: boolean): void
  onImport(entry: SourceEntryView): void
  onUpdate(workflow: string): void
  onShow(workflow: string): void
}): React.JSX.Element {
  const { t, view } = props
  const { source } = view
  return (
    <div className={cx(pack.scroll, css.index)} data-testid="wl-imp-index">
      <div className={css.indexHead}>
        <span className={css.indexIcon}>
          <Icon name="library" size={16} />
        </span>
        <div className={css.indexText}>
          <p className={css.indexName}>{sourceTitle(source, t('disc.unnamed'))}</p>
          <p className={hub.wfSub}>
            {t('src.entries').replace('{n}', String(source.entries.length))}
            {' · '}
            <span className={css.traceUrl}>{source.url}</span>
            {view.trace.via !== undefined && (
              <span className={css.indexVia} data-testid="wl-imp-index-via">
                {' · '}
                {t('imp.step.via').replace('{mirror}', view.trace.via)}
              </span>
            )}
          </p>
          {source.description !== '' && <p className={css.indexDesc}>{source.description}</p>}
        </div>
      </div>
      {source.added ? (
        <p className={css.added} data-testid="wl-imp-added">
          <Icon name="check" size={12} />
          {t('imp.sourceAdded')}
        </p>
      ) : (
        <label className={css.remember} data-testid="wl-imp-add">
          <Checkbox
            className={css.rememberCheck}
            checked={view.add}
            data-testid="wl-imp-add-check"
            onChange={(event) => props.onAdd(event.currentTarget.checked)}
          />
          <span>{t('imp.addSource')}</span>
        </label>
      )}
      <SourceEntries
        t={t}
        entries={source.entries}
        busy={props.busy}
        empty={t('imp.indexEmpty')}
        onImport={props.onImport}
        onUpdate={props.onUpdate}
        onShow={props.onShow}
      />
    </div>
  )
}
