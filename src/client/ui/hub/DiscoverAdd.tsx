/**
 * dsh-workflow-lite — 「发现」页右栏「添加」：收来源和工作流的唯一入口（{@link ImportEntry}，收链接也收文件）。
 *
 * - 链接：主机取回来自己认——是源清单（仓库地址按约定读根目录的清单）就加成来源，交给外面选中它，
 *   里面的工作流在来源那一栏挑着导入；是工作流包就暂存好，原地出导入预览（{@link ImportPreview}）；
 *   都不是就说读到了什么、能用的链接长什么样；
 * - 本机文件：一块块传到主机暂存 → 主机解开、校验 → 导入预览 → 确认 → 落盘；
 * - 读的过程按步骤列出来（连接、下载多大、经哪个镜像、校验）；导入完一句结果，可到「工作流」页看它。
 *
 * 拖到「发现」页上、在页面上粘贴的文件或链接由外面交进来（`incoming`），一进来就开始读。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/DiscoverAdd
 */

import { useEffect, useRef, useState } from 'react'
import type { PackImportPreview } from '../../../shared/pack.ts'
import { parseLink } from '../../../shared/remoteLink.ts'
import type { FetchTrace, SourceView } from '../../../shared/wire/remote.ts'
import { applyImport, type ImportApplyDeps, saveBeforeMerge } from '../../app/importApply.ts'
import { uploadPack } from '../../app/packTransfer.ts'
import type { T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import type { Incoming } from '../../model/incoming.ts'
import { canSuggestMirror } from '../../model/mirror.ts'
import { hostOf } from '../../model/sources.ts'
import { errorMessage, unreachableUrl, type WorkflowLiteRpc } from '../../rpc.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import ui from '../kit/ui.module.css'
import { Presence } from '../motion/exits.tsx'
import css from './discoverAdd.module.css'
import type { PackScope } from './HubExport.tsx'
import hub from './hub.module.css'
import { EntryHead, ImportEntry, ReadableKinds, type ReadStep, ReadSteps } from './ImportEntry.tsx'
import { ImportPreview } from './ImportPreview.tsx'
import entryCss from './importEntry.module.css'
import { MirrorHint } from './MirrorHint.tsx'
import { MirrorTag } from './MirrorTag.tsx'
import { Callout } from './PackRow.tsx'
import pack from './pack.module.css'

type Phase =
  | { kind: 'pick' }
  | { kind: 'busy'; steps: ReadStep[] }
  | {
      kind: 'preview'
      preview: PackImportPreview
      trace: FetchTrace | null
      /** 已有的工作流名（小写，判断新名字撞没撞）。 */
      taken: ReadonlySet<string>
    }

/** 读取失败：`shapes` = 后面列出能用的链接；`mirror` = 没连通的 GitHub 地址和要重读的链接。 */
interface ReadError {
  text: string
  shapes: boolean
  mirror?: { url: string; link: string }
}

/** 导入完的一句结果，和导进来的那张。 */
interface Done {
  name: string
  text: string
}

/** 本机文件只能是工作流包（看后缀；内容由主机再验）。 */
function looksLikePackage(file: File): boolean {
  return file.name.toLowerCase().endsWith('.zip')
}

/** 下载那一步：连的是哪（经镜像时是镜像）、多大，后面跟经镜像的签。 */
function downloadSteps(t: T, trace: FetchTrace): ReadStep[] {
  const reached =
    trace.mirror !== undefined && 'url' in trace.mirror ? trace.mirror.url : trace.final
  return [
    {
      key: 'connect',
      label: t('imp.step.connect').replace('{host}', hostOf(reached)),
      done: true,
    },
    {
      key: 'download',
      label: t('imp.step.downloaded').replace('{size}', formatBytes(trace.bytes)),
      after: <MirrorTag t={t} mirror={trace.mirror} testId="wl-disc-add-step-mirror" />,
      done: true,
    },
  ]
}

export function DiscoverAdd(props: {
  t: T
  rpc: WorkflowLiteRpc
  scope: PackScope
  /** 拖到 / 粘贴到页面上的文件或链接：一进来就开始读（`seq` 变了算新的一次）。 */
  incoming: { incoming: Incoming; seq: number } | null
  /** 有东西正拖在这一页上（高亮虚线框）。 */
  over: boolean
  /** 编辑页正开着的那张（并入它之前先把改动写下去）。 */
  current: string | null
  flush(): Promise<boolean>
  /** 加一个来源（读到的是源清单时）。 */
  addSource(url: string): Promise<SourceView>
  /** 「返回」：一个来源都没有时没有（这一栏就是这一页的全部）。 */
  onBack: (() => void) | null
  /** 加好了来源：外面选中它。 */
  onSourceAdded(source: SourceView): void
  /** 导入完了；`reload` = 编辑页正开着它，要按磁盘重新加载。 */
  onImported(name: string, reload: boolean): void
  /** 到「工作流」页选中这一张。 */
  onShow(name: string): void
}): React.JSX.Element {
  const { t, rpc } = props
  /** 导入、并入前存一版共用：作用域、编辑页正开着哪张、怎么把编辑页的改动写下去。 */
  const importDeps: ImportApplyDeps = {
    t,
    rpc,
    scope: props.scope,
    current: props.current,
    flush: props.flush,
  }
  const [phase, setPhase] = useState<Phase>({ kind: 'pick' })
  const [text, setText] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [error, setError] = useState<ReadError | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  /** 传上去 / 取回来还没导入的暂存：离开这一栏时让主机删掉。 */
  const pending = useRef<string | null>(null)
  /** 每读一次加一：读到一半又换了东西，旧的那次的结果不要。 */
  const seq = useRef(0)

  const drop = (): void => {
    const token = pending.current
    pending.current = null
    if (token !== null) void rpc.call('pack/discard', { token }).catch(() => undefined)
  }
  useEffect(() => drop, [])

  /** `link`：读的是这个链接（没连通时据此建议镜像、重读）。 */
  const fail = (caught: unknown, shapes = false, link?: string): void => {
    const url = unreachableUrl(caught)
    setError({
      text: errorMessage(caught),
      // 没连通不是链接写错了，不列「能用的链接」。
      shapes: shapes && url === null,
      ...(link !== undefined && canSuggestMirror(url) ? { mirror: { url, link } } : {}),
    })
    setPhase({ kind: 'pick' })
  }

  /** 开始读一样新东西：旧的暂存、结果、错误都收掉。 */
  const begin = (): number => {
    const mine = ++seq.current
    drop()
    setError(null)
    setDone(null)
    return mine
  }

  const inspect = async (
    mine: number,
    token: string,
    trace: FetchTrace | null,
    steps: ReadStep[],
  ): Promise<void> => {
    pending.current = token
    setPhase({
      kind: 'busy',
      steps: [...steps, { key: 'verify', label: t('imp.step.verify'), done: false }],
    })
    const [preview, catalog] = await Promise.all([
      rpc.call('pack/inspect', { token, ...props.scope }),
      rpc.call('graph/list', {}),
    ])
    if (mine !== seq.current) return
    const taken = new Set(catalog.workflows.map((entry) => entry.name.toLowerCase()))
    setPhase({ kind: 'preview', preview, trace, taken })
  }

  const readFile = async (picked: File): Promise<void> => {
    const mine = begin()
    setFile(picked)
    setText('')
    if (!looksLikePackage(picked)) {
      setError({ text: t('imp.notPackage').replace('{name}', picked.name), shapes: false })
      setPhase({ kind: 'pick' })
      return
    }
    const uploadStep = (sent: number, total: number): ReadStep => ({
      key: 'upload',
      label: t('pack.uploading')
        .replace('{done}', formatBytes(sent))
        .replace('{total}', formatBytes(total)),
      done: sent >= total,
    })
    setPhase({ kind: 'busy', steps: [uploadStep(0, picked.size)] })
    try {
      const token = await uploadPack(rpc, picked, (sent, total) => {
        if (mine === seq.current) setPhase({ kind: 'busy', steps: [uploadStep(sent, total)] })
      })
      if (mine !== seq.current) {
        void rpc.call('pack/discard', { token }).catch(() => undefined)
        return
      }
      await inspect(mine, token, null, [uploadStep(picked.size, picked.size)])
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
    const mine = begin()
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
        await inspect(mine, read.token, read.trace, steps)
        return
      }
      // 源清单：加成来源，交给外面选中它。
      setPhase({
        kind: 'busy',
        steps: [
          ...steps,
          {
            key: 'list',
            label: t('imp.step.list').replace('{n}', String(read.source.entries.length)),
            done: true,
          },
          { key: 'add', label: t('disc.adding'), done: false },
        ],
      })
      const source = await props.addSource(read.source.url)
      if (mine !== seq.current) return
      setText('')
      setPhase({ kind: 'pick' })
      props.onSourceAdded(source)
    } catch (caught) {
      if (mine === seq.current) fail(caught, true, link)
    }
  }

  const receive = (incoming: Incoming): void => {
    if ('file' in incoming) void readFile(incoming.file)
    else {
      setText(incoming.link)
      void readLink(incoming.link)
    }
  }

  // 拖进来 / 粘贴进来的：进这一栏就开始。
  const outside = props.incoming
  useEffect(() => {
    if (outside !== null) receive(outside.incoming)
  }, [outside?.seq])

  const reset = (): void => {
    seq.current += 1
    drop()
    setFile(null)
    setText('')
    setError(null)
    setPhase({ kind: 'pick' })
  }

  /**
   * 读着的时候停下：这次的结果不要了（晚到的暂存照样让主机删掉），输入框里的链接留着好改了再读。
   * 主机那边的下载自己到时候结束，不占这一栏。
   */
  const cancel = (): void => {
    seq.current += 1
    drop()
    setFile(null)
    setPhase({ kind: 'pick' })
  }

  const busy = phase.kind === 'busy'
  return (
    <div
      className={cx(hub.wfDetail, hub.paneIn, pack.page, entryCss.page)}
      data-testid="wl-disc-add-pane"
    >
      <EntryHead icon="plus" color="teal" title={t('disc.addTitle')} sub={t('disc.addSub')}>
        {props.onBack !== null && (
          <button
            type="button"
            className={cx(ui.btn, ui.small)}
            data-testid="wl-disc-add-back"
            onClick={() => {
              reset()
              props.onBack?.()
            }}
          >
            <Icon name="chevronLeft" size={14} />
            {t('disc.addBack')}
          </button>
        )}
      </EntryHead>
      <ImportEntry
        t={t}
        text={text}
        file={file}
        busy={busy}
        files
        placeholder={t('imp.placeholder')}
        action={t('imp.read')}
        testId="wl-disc-add"
        onText={(next) => {
          setText(next)
          if (error?.shapes === true) setError(null)
        }}
        onRead={() => void readLink(text)}
        onIncoming={receive}
        onClear={reset}
        onCancel={cancel}
      />
      <Presence show={error !== null}>
        {error !== null && (
          <div className={css.errorStack}>
            <Callout tone="error" testId="wl-disc-add-error">
              {error.text}
              {error.shapes && <span className={css.shapes}>{t('imp.shapes')}</span>}
            </Callout>
            {error.mirror !== undefined && (
              <MirrorHint
                t={t}
                rpc={rpc}
                url={error.mirror.url}
                onRetry={() => readLink(error.mirror?.link ?? text)}
              />
            )}
          </div>
        )}
      </Presence>
      <Presence show={done !== null}>
        {done !== null && (
          <Callout
            tone="ok"
            testId="wl-disc-add-done"
            closeLabel={t('common.close')}
            onClose={() => setDone(null)}
            action={
              <button
                type="button"
                className={cx(ui.btn, ui.small, ui.soft)}
                data-testid="wl-disc-add-show"
                onClick={() => props.onShow(done.name)}
              >
                {t('disc.showImported')}
              </button>
            }
          >
            {done.text}
          </Callout>
        )}
      </Presence>
      {phase.kind === 'busy' ? (
        <ReadSteps steps={phase.steps} />
      ) : phase.kind === 'pick' ? (
        <ReadableKinds t={t} title={t('imp.canRead')} over={props.over} testId="wl-disc-kinds" />
      ) : (
        <>
          {phase.trace !== null && <TraceLine t={t} trace={phase.trace} />}
          <ImportPreview
            key={phase.preview.token}
            t={t}
            preview={phase.preview}
            taken={phase.taken}
            onCancel={reset}
            onSaveCurrent={() => saveBeforeMerge(importDeps, phase.preview)}
            onApply={async (choice) => {
              setError(null)
              setPhase({
                kind: 'busy',
                steps: [{ key: 'apply', label: t('pack.importing'), done: false }],
              })
              try {
                const result = await applyImport(importDeps, phase.preview, choice)
                pending.current = null
                setFile(null)
                setText('')
                setPhase({ kind: 'pick' })
                setDone({ name: result.name, text: result.text })
                props.onImported(result.name, result.reload)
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

/** 预览顶上一行：从哪取的（原地址）、多大，后面跟经镜像的签。 */
function TraceLine(props: { t: T; trace: FetchTrace }): React.JSX.Element {
  const { t, trace } = props
  return (
    <p className={css.trace} data-testid="wl-disc-add-trace">
      <Icon name="link" size={12} />
      <span
        className={css.traceUrl}
        data-wl-tip={trace.final}
        data-wl-tip-overflow
        data-wl-tip-hold
      >
        {trace.final}
      </span>
      <span>{formatBytes(trace.bytes)}</span>
      <MirrorTag t={t} mirror={trace.mirror} testId="wl-disc-add-trace-mirror" />
    </p>
  )
}
