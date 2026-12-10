/**
 * dsh-workflow-lite — 导出工作流包的最后一步「导出方式」：发布地址，和包往哪去——下载，或发布到文件夹。
 *
 * - 发布地址（可不填）：源清单或包的链接，写进包里；导入的人记住它，之后能检查更新；
 * - 下载：主机打好 zip，一块块取回来交给浏览器下载；
 * - 发布到文件夹：挑一个本机文件夹（和文件夹在网上的地址，可不填），把包和源清单 `wflite.json` 写进去；
 *   文件夹里已有清单就只更新这一条。文件夹的网址填了就以「网址 + wflite.json」当发布地址。
 *
 * 和「导出成 Skill」的最后一步（{@link HubSkillInfo}）同一个样子：草稿放在外面（来回换步骤不丢），
 * 打包、写文件在这里做，忙、出错、做完报给外面。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/PackDelivery
 */

import { useState } from 'react'
import type { PackExportRequest } from '../../../shared/pack.ts'
import type { HostAccess } from '../../app/host.ts'
import { downloadPack, saveFile } from '../../app/packTransfer.ts'
import type { T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../rpc.ts'
import { ChoiceCards } from '../kit/ChoiceCards.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { useScrollFade } from '../kit/scrollFade.ts'
import ui from '../kit/ui.module.css'
import { HostPicker } from '../resources/HostPicker.tsx'
import { PackSection } from './PackRow.tsx'
import pack from './pack.module.css'
import css from './packDelivery.module.css'

/** 包往哪去。 */
export type DeliveryWay = 'download' | 'folder'

/** 这一步填的东西（放在外面，来回换步骤不丢）。 */
export interface DeliveryDraft {
  /** 发布地址。 */
  source: string
  way: DeliveryWay
  folder: string
  /** 文件夹在网上的地址。 */
  baseUrl: string
}

export const EMPTY_DELIVERY: DeliveryDraft = {
  source: '',
  way: 'download',
  folder: '',
  baseUrl: '',
}

/** 空着，或 http / https 的地址。 */
export function webAddressOk(value: string): boolean {
  const text = value.trim()
  if (text === '') return true
  try {
    const url = new URL(text)
    return url.protocol === 'http:' || url.protocol === 'https:'
  } catch {
    return false
  }
}

export function PackDelivery(props: {
  t: T
  rpc: WorkflowLiteRpc
  /** 前两步定下的那份导出请求（不含发布地址）。 */
  request: PackExportRequest
  /** 挑文件夹用；没有（不在工作流中心里）就只能下载。 */
  host?: HostAccess | undefined
  draft: DeliveryDraft
  onDraft(draft: DeliveryDraft): void
  onBusy(text: string | null): void
  onError(text: string | null): void
  onPrev(): void
  /** 做完了：回版本页，带一句结果。 */
  onDone(text: string): void
}): React.JSX.Element {
  const { t, rpc, draft } = props
  const [picking, setPicking] = useState(false)
  const scrollFade = useScrollFade()
  const canPublish = props.host !== undefined
  const way: DeliveryWay = canPublish ? draft.way : 'download'
  const sourceOk = webAddressOk(draft.source)
  const baseOk = webAddressOk(draft.baseUrl)
  const ready = sourceOk && (way === 'download' || (draft.folder !== '' && baseOk))
  const change = (patch: Partial<DeliveryDraft>): void => props.onDraft({ ...draft, ...patch })

  const request = (): PackExportRequest => ({
    ...props.request,
    ...(draft.source.trim() === '' ? {} : { source: draft.source.trim() }),
  })

  const download = async (): Promise<void> => {
    props.onError(null)
    props.onBusy(t('pack.packing'))
    try {
      const out = await rpc.call('pack/export', request())
      const bytes = await downloadPack(rpc, out.token, out.bytes, (done, total) =>
        props.onBusy(
          t('pack.downloading')
            .replace('{done}', formatBytes(done))
            .replace('{total}', formatBytes(total)),
        ),
      )
      saveFile(bytes, out.fileName)
      props.onDone(
        t('pack.exported')
          .replace('{file}', out.fileName)
          .replace('{size}', formatBytes(out.bytes)),
      )
    } catch (caught) {
      props.onError(errorMessage(caught))
      props.onBusy(null)
    }
  }

  const publish = async (): Promise<void> => {
    props.onError(null)
    props.onBusy(t('pack.publishing'))
    try {
      const baseUrl = draft.baseUrl.trim()
      const out = await rpc.call('pack/publish', {
        ...request(),
        folder: draft.folder,
        ...(baseUrl === '' ? {} : { baseUrl }),
      })
      props.onDone(
        t('pack.published')
          .replace('{folder}', out.folder)
          .replace('{file}', out.file)
          .replace('{n}', String(out.entries)) + (out.created ? t('pack.publishedNew') : ''),
      )
    } catch (caught) {
      props.onError(errorMessage(caught))
      props.onBusy(null)
    }
  }

  return (
    <>
      <div ref={scrollFade} className={cx(pack.scroll, ui.scrollFade)}>
        <PackSection title={t('pack.source')} hint={t('pack.sourceDesc')} testId="wl-pack-publish">
          <div className={css.body}>
            <label className={css.field} data-invalid={!sourceOk}>
              <Icon name="link" size={13} />
              <input
                className={css.input}
                value={draft.source}
                placeholder={t('pack.sourcePlaceholder')}
                aria-label={t('pack.source')}
                spellCheck={false}
                data-testid="wl-pack-source"
                onChange={(event) => change({ source: event.currentTarget.value })}
              />
            </label>
            {!sourceOk && <p className={css.error}>{t('pack.sourceInvalid')}</p>}
          </div>
        </PackSection>
        {canPublish && (
          <PackSection title={t('pack.wayTitle')} testId="wl-pack-way">
            <ChoiceCards<DeliveryWay>
              label={t('pack.wayTitle')}
              value={way}
              onChange={(next) => change({ way: next })}
              options={[
                {
                  value: 'download',
                  title: t('pack.wayDownload'),
                  desc: t('pack.wayDownloadDesc'),
                  icon: 'download',
                  testId: 'wl-pack-way-download',
                },
                {
                  value: 'folder',
                  title: t('pack.publishTitle'),
                  desc: t('pack.publishDesc'),
                  icon: 'folderOpen',
                  testId: 'wl-pack-way-folder',
                },
              ]}
            />
            {way === 'folder' && (
              <div className={css.publish}>
                <div className={css.form}>
                  <div className={css.row}>
                    <span className={css.label}>{t('pack.publishFolder')}</span>
                    <span
                      className={css.folder}
                      data-empty={draft.folder === ''}
                      data-wl-tip={draft.folder === '' ? undefined : draft.folder}
                      data-wl-tip-overflow
                      data-testid="wl-pack-publish-folder"
                    >
                      {draft.folder === '' ? t('pack.publishPick') : draft.folder}
                    </span>
                    <button
                      type="button"
                      className={cx(ui.btn, ui.small)}
                      data-testid="wl-pack-publish-pick"
                      onClick={() => setPicking(true)}
                    >
                      <Icon name="folderOpen" size={13} />
                      {t('pack.publishPick')}
                    </button>
                  </div>
                  <div className={css.row}>
                    <span className={css.label}>{t('pack.publishUrl')}</span>
                    <label className={cx(css.field, css.grow)} data-invalid={!baseOk}>
                      <input
                        className={css.input}
                        value={draft.baseUrl}
                        placeholder="https://…/"
                        aria-label={t('pack.publishUrl')}
                        spellCheck={false}
                        data-testid="wl-pack-publish-url"
                        onChange={(event) => change({ baseUrl: event.currentTarget.value })}
                      />
                    </label>
                  </div>
                </div>
                <p className={css.note}>
                  {baseOk ? t('pack.publishUrlDesc') : t('pack.sourceInvalid')}
                </p>
              </div>
            )}
          </PackSection>
        )}
      </div>
      <div className={pack.foot}>
        <div className={pack.footInfo}>
          {way === 'download' ? t('pack.wayDownloadDesc') : t('pack.publishTip')}
        </div>
        <button type="button" className={cx(ui.btn, ui.small)} onClick={props.onPrev}>
          <Icon name="chevronLeft" size={14} />
          {t('pack.prev')}
        </button>
        {way === 'download' ? (
          <button
            type="button"
            className={cx(ui.btn, ui.small, ui.primary)}
            disabled={!ready}
            data-testid="wl-pack-download"
            onClick={() => void download()}
          >
            <Icon name="download" size={14} />
            {t('pack.doExport')}
          </button>
        ) : (
          <button
            type="button"
            className={cx(ui.btn, ui.small, ui.primary)}
            disabled={!ready}
            data-testid="wl-pack-do-publish"
            onClick={() => void publish()}
          >
            <Icon name="upload" size={14} />
            {t('pack.publish')}
          </button>
        )}
      </div>
      {picking && props.host !== undefined && (
        <HostPicker
          t={t}
          host={props.host}
          mode="folder"
          single
          {...(draft.folder === '' ? {} : { start: draft.folder })}
          onPick={(paths) => {
            const first = paths[0]
            if (first !== undefined) change({ folder: first })
            setPicking(false)
          }}
          onClose={() => setPicking(false)}
        />
      )}
    </>
  )
}
