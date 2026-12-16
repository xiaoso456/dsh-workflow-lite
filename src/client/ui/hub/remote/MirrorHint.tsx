/**
 * dsh-workflow-lite — GitHub 的地址没连通时，紧跟在报错下面的镜像建议：同时测几个预设镜像，
 * 标出通不通、多快，最快的标「推荐」；点「用这个重试」就把「下载镜像」设置换成它，再让调用的地方重试。
 *
 * 行一开始就按预设列好（测速中），结果回来只改行里的字，不增删行。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/remote/MirrorHint
 */

import { useEffect, useState } from 'react'
import { mirrorChoices } from '../../../../shared/remoteLink.ts'
import type { MirrorProbe } from '../../../../shared/wire/remote.ts'
import { readMirror, switchMirror } from '../../../app/mirrorSwitch.ts'
import type { T } from '../../../i18n.ts'
import { fastestMirror, secondsText } from '../../../model/mirror.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../rpc.ts'
import { cx } from '../../kit/cx.ts'
import ui from '../../kit/ui.module.css'
import hub from '../hub.module.css'
import css from './mirrorHint.module.css'

export function MirrorHint(props: {
  t: T
  rpc: WorkflowLiteRpc
  /** 没连通的地址。 */
  url: string
  /** 设置换好之后重试；抛错由调用的地方自己提示。 */
  onRetry(): void | Promise<void>
  testId?: string
}): React.JSX.Element {
  const { t, rpc, url } = props
  const [probes, setProbes] = useState<MirrorProbe[] | null>(null)
  const [current, setCurrent] = useState<string | null>(null)
  const [writable, setWritable] = useState(true)
  const [applying, setApplying] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    setProbes(null)
    setProblem(null)
    rpc
      .call('remote/probeMirrors', { url })
      .then((result) => {
        if (live) setProbes(result.probes)
      })
      .catch((caught: unknown) => {
        if (live) setProblem(errorMessage(caught))
      })
    readMirror(rpc)
      .then((read) => {
        if (!live) return
        setCurrent(read.mirror)
        setWritable(read.writable)
      })
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [rpc, url])

  const choices = mirrorChoices(url)
  const best = probes === null ? null : fastestMirror(probes)
  const allFailed = probes !== null && best === null

  const use = async (mirror: string): Promise<void> => {
    setApplying(mirror)
    setProblem(null)
    try {
      if ((await switchMirror(rpc, mirror)) === 'locked') {
        setWritable(false)
        return
      }
      setCurrent(mirror)
      await props.onRetry()
    } catch (caught) {
      setProblem(errorMessage(caught))
    } finally {
      setApplying(null)
    }
  }

  return (
    <div className={cx(hub.box, css.hint)} data-testid={props.testId ?? 'wl-mirror-hint'}>
      <p className={css.title}>{t('mir.title')}</p>
      <div className={css.rows}>
        {choices.map((choice) => {
          const probe = probes?.find((item) => item.mirror === choice.value)
          const ms = probe === undefined ? undefined : probe.ms
          return (
            <div key={choice.value} className={css.row} data-mirror={choice.value}>
              <span className={css.name}>{choice.label}</span>
              <span
                className={css.speed}
                data-state={ms === undefined ? 'probing' : ms === null ? 'failed' : 'ok'}
                data-wl-tip={probe?.error}
              >
                {ms === undefined ? (
                  <>
                    <span className={cx(hub.spinner, css.spinner)} />
                    {t('mir.probing')}
                  </>
                ) : ms === null ? (
                  t('mir.failed')
                ) : (
                  t('mir.seconds').replace('{s}', secondsText(ms))
                )}
              </span>
              <span className={css.tags}>
                {choice.value === best && (
                  <span className={hub.tag} data-tone="ok">
                    {t('mir.recommend')}
                  </span>
                )}
                {choice.value === current && (
                  <span className={hub.tag} data-tone="plain">
                    {t('mir.current')}
                  </span>
                )}
              </span>
              <button
                type="button"
                className={cx(ui.btn, ui.small, choice.value === best && ui.primary)}
                disabled={!writable || ms == null || applying !== null}
                data-testid="wl-mirror-use"
                onClick={() => void use(choice.value)}
              >
                {applying === choice.value && <span className={cx(hub.spinner, css.spinner)} />}
                {choice.value === current ? t('mir.retry') : t('mir.use')}
              </button>
            </div>
          )
        })}
      </div>
      <p
        className={css.foot}
        data-tone={!writable || allFailed || problem !== null ? 'warn' : undefined}
      >
        {problem ?? (!writable ? t('mir.locked') : allFailed ? t('mir.none') : t('mir.foot'))}
      </p>
    </div>
  )
}
