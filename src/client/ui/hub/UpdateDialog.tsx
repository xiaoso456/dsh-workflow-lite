/**
 * dsh-workflow-lite — 从来源更新一张工作流：一屏，不分步。
 *
 * - 标题「名字 有 N 个新版本」，下面一行来自哪、现在用的是哪一版；
 * - 加入后的版本：一版一行（编号、说明、来源 vN / 本机、日期、当前 / 新），新加的底色带左边一道主色；
 *   有没存的改动时在新版本下面单独一行，切过去时标「先自动存成 vN」；
 * - 当前用哪一版：两张单选卡（{@link ChoiceCards}），切到最新的来源版本或留在现在这版，缺省那张标「推荐」
 *   （现在用的就是来源的版本才缺省切）；
 * - 版本之外：名字 / 值两列（{@link InfoRows}：资料、skill、触发卡片、记忆），要选的在行尾；资料文件撞了统一选一边
 *   （缺省跟着切不切走），skill 照导入时的选法（要装就得勾确认）；
 * - 底下一句「不比较、不合并内容」，取消、更新。
 *
 * 打开时取来源最新的包（暂存在主机上）；关掉没更新就让主机删掉暂存。
 *
 * 整个工作流中心只有一个（挂在 `HubDialog` 上），「工作流」页、「发现」页都从那里打开；
 * 更新完各页照 {@link UpdateDone} 跟上。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/UpdateDialog
 */

import { useEffect, useRef, useState } from 'react'
import type { PackSkillAction } from '../../../shared/pack.ts'
import type { UpdatePreview } from '../../../shared/wire/remote.ts'
import type { T } from '../../i18n.ts'
import { canSuggestMirror } from '../../model/mirror.ts'
import { skillAction, skillPicks, writesSkills } from '../../model/pack.ts'
import { hostOf } from '../../model/sources.ts'
import { updateRows } from '../../model/updateRows.ts'
import { errorMessage, unreachableUrl, type WorkflowLiteRpc } from '../../rpc.ts'
import { ChoiceCards } from '../kit/ChoiceCards.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { Modal } from '../kit/Modal.tsx'
import overlay from '../kit/overlay.module.css'
import { Segmented } from '../kit/Segmented.tsx'
import { Skeleton } from '../kit/Skeleton.tsx'
import ui from '../kit/ui.module.css'
import type { PackScope } from './HubExport.tsx'
import hub from './hub.module.css'
import { MirrorHint } from './MirrorHint.tsx'
import { Callout } from './PackRow.tsx'
import { type InfoRow, InfoRows } from './pane/InfoCard.tsx'
import { SkillActionSwitch, SkillTrust } from './SkillChoice.tsx'
import css from './updateDialog.module.css'

/** 一次更新的结果，各页据此刷新（`seq` 每次加一）。 */
export interface UpdateDone {
  workflow: string
  /** 一句结果。 */
  text: string
  seq: number
}

export function UpdateDialog(props: {
  t: T
  rpc: WorkflowLiteRpc
  workflow: string
  scope: PackScope
  /** 编辑页正开着的那张（更新它之前先把改动写下去）。 */
  current: string | null
  flush(): Promise<boolean>
  onClose(): void
  /** 更新完：一句结果；`reload` = 编辑页正开着它，要按磁盘重新加载。 */
  onDone(name: string, text: string, reload: boolean): void
}): React.JSX.Element {
  const { t, rpc } = props
  const [preview, setPreview] = useState<UpdatePreview | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 取更新时没连通的 GitHub 地址（给镜像建议）；`attempt` 换了镜像之后加一，重取一次。 */
  const [mirrorFor, setMirrorFor] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [switching, setSwitching] = useState(false)
  /** 资料文件撞了用哪边；没动过就跟着切不切走。 */
  const [assets, setAssets] = useState<'package' | 'local' | null>(null)
  const [skills, setSkills] = useState<Record<string, PackSkillAction>>({})
  const [trusted, setTrusted] = useState(false)
  const [busy, setBusy] = useState(false)
  const pending = useRef<string | null>(null)

  useEffect(() => {
    let live = true
    setError(null)
    setMirrorFor(null)
    const load = async (): Promise<void> => {
      // 正开着的这张：先把编辑页的改动写下去，「没存的改动」才算得准。
      if (props.workflow === props.current) await props.flush()
      const loaded = await rpc.call('remote/update', { workflow: props.workflow, ...props.scope })
      if (!live) {
        void rpc.call('pack/discard', { token: loaded.token }).catch(() => undefined)
        return
      }
      pending.current = loaded.token
      setPreview(loaded)
      setSwitching(loaded.defaultSwitch)
    }
    load().catch((caught: unknown) => {
      if (!live) return
      setError(errorMessage(caught))
      const url = unreachableUrl(caught)
      setMirrorFor(canSuggestMirror(url) ? url : null)
    })
    return () => {
      live = false
      const token = pending.current
      pending.current = null
      if (token !== null) void rpc.call('pack/discard', { token }).catch(() => undefined)
    }
  }, [rpc, props.workflow, attempt])

  const needsTrust = preview !== null && writesSkills(preview.skills, skills)
  const assetChoice = assets ?? (switching ? 'package' : 'local')

  const apply = async (): Promise<void> => {
    if (preview === null) return
    setBusy(true)
    setError(null)
    try {
      if (preview.workflow === props.current && !(await props.flush())) {
        setError(t('ver.flushFailed'))
        setBusy(false)
        return
      }
      const result = await rpc.call('remote/updateApply', {
        token: preview.token,
        workflow: preview.workflow,
        switch: switching && preview.target !== null,
        assets: assetChoice,
        skills: skillPicks(preview.skills, skills),
        ...props.scope,
      })
      pending.current = null
      let text = t('upd.done')
        .replace('{name}', result.workflow)
        .replace('{n}', String(result.added.length))
      if (result.switched !== null) {
        text += t('upd.doneSwitched').replace('{n}', String(result.switched))
      }
      if (result.saved !== null) text += t('upd.doneSaved').replace('{n}', String(result.saved))
      props.onDone(result.workflow, text, result.workflow === props.current)
    } catch (caught) {
      setError(errorMessage(caught))
      setBusy(false)
    }
  }

  const rows = preview === null ? [] : updateRows(preview, switching)
  const target = preview?.target ?? null
  const canSwitch = target !== null && target.n !== preview?.current
  const fresh = preview === null ? 0 : preview.versions.filter((row) => row.fresh).length
  const title =
    preview === null || preview.nothing
      ? t('upd.title').replace('{name}', props.workflow)
      : t('upd.titleCount').replace('{name}', props.workflow).replace('{n}', String(fresh))
  const using =
    preview === null
      ? null
      : preview.unsaved || preview.current === null
        ? t('org.usingUnsaved')
        : preview.currentUpstream === null
          ? t('org.usingLocal').replace('{n}', String(preview.current))
          : t('org.usingUpstream')
              .replace('{n}', String(preview.current))
              .replace('{m}', String(preview.currentUpstream))
  const changedSkills = preview?.skills.filter((skill) => skill.state !== 'same') ?? []
  const recommended = <span className={hub.tag}>{t('upd.recommended')}</span>
  return (
    <Modal
      label={title}
      onDismiss={props.onClose}
      className={cx(overlay.sheet, css.dialog)}
      testId="wl-update-dialog"
    >
      <header className={cx(overlay.sheetHead, css.head)}>
        <span className={overlay.sheetIcon}>
          <Icon name="reload" size={16} />
        </span>
        <div className={overlay.sheetTitles}>
          <p className={cx(overlay.sheetTitle, css.headTitle)}>{title}</p>
          <p className={cx(overlay.sheetSub, css.headSub)}>
            {preview === null || using === null
              ? t('upd.sub')
              : t('upd.subFrom')
                  .replace('{source}', hostOf(preview.trace.url))
                  .replace('{using}', using)}
          </p>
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
        {error !== null && (
          <Callout tone="error" testId="wl-update-error">
            {error}
          </Callout>
        )}
        {mirrorFor !== null && (
          <MirrorHint
            t={t}
            rpc={rpc}
            url={mirrorFor}
            testId="wl-update-mirror"
            onRetry={() => setAttempt((n) => n + 1)}
          />
        )}
        {preview === null ? (
          error === null && (
            <div className={css.loading}>
              <Skeleton label={t('upd.loading')} shape="form" />
            </div>
          )
        ) : (
          <>
            {preview.nothing && (
              <Callout tone="ok" testId="wl-update-nothing">
                {t('upd.nothing')}
              </Callout>
            )}
            <section className={css.section}>
              <h3 className={css.title}>{t('upd.versions')}</h3>
              <div className={cx(hub.box, css.versions)} data-testid="wl-update-versions">
                {rows.map((row) => (
                  <div
                    key={row.key}
                    className={css.row}
                    data-fresh={row.fresh}
                    data-unsaved={row.unsaved}
                    data-testid={`wl-update-row-${row.key}`}
                  >
                    <span className={css.n}>{row.unsaved ? '—' : `v${row.n}`}</span>
                    <span className={css.note}>
                      {row.unsaved
                        ? t('upd.unsavedRow')
                        : row.note !== ''
                          ? row.note
                          : row.autoBefore !== undefined
                            ? t('ver.autoNote').replace('{n}', String(row.autoBefore))
                            : t('ver.noNote')}
                    </span>
                    <span
                      className={hub.tag}
                      data-tone={row.unsaved ? 'amber' : row.upstream === undefined ? 'ok' : 'teal'}
                    >
                      {row.unsaved
                        ? t('upd.unsavedTag')
                        : row.upstream === undefined
                          ? t('upd.local')
                          : t('upd.fromSource').replace('{n}', String(row.upstream))}
                    </span>
                    <span className={css.time}>
                      {row.unsaved ? t('upd.now') : shortDate(row.createdAt)}
                    </span>
                    <span className={css.mark}>
                      {row.current ? (
                        <span
                          key={row.key}
                          className={cx(hub.tag, css.currentTag)}
                          data-testid="wl-update-current"
                        >
                          {t('ver.current')}
                        </span>
                      ) : row.unsaved && row.n !== null ? (
                        <span className={css.autoSave}>
                          {t('upd.autoSaveAs').replace('{n}', String(row.n))}
                        </span>
                      ) : row.fresh ? (
                        <span className={hub.tag} data-tone="plain">
                          {t('upd.fresh')}
                        </span>
                      ) : null}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {canSwitch && target !== null && (
              <section className={css.section}>
                <h3 className={css.title}>{t('upd.which')}</h3>
                <ChoiceCards<'switch' | 'stay'>
                  label={t('upd.which')}
                  value={switching ? 'switch' : 'stay'}
                  className={css.choices}
                  options={[
                    {
                      value: 'switch',
                      title: t('upd.switch')
                        .replace('{n}', String(target.n))
                        .replace('{m}', String(target.upstream)),
                      desc:
                        preview.unsaved && preview.autoSave !== null
                          ? t('upd.switchDescUnsaved').replace('{n}', String(preview.autoSave))
                          : preview.currentUpstream !== null
                            ? t('upd.switchDescClean')
                            : t('upd.switchDescEdited').replace(
                                '{n}',
                                String(preview.current ?? ''),
                              ),
                      badge: preview.defaultSwitch ? recommended : undefined,
                      testId: 'wl-update-switch',
                    },
                    {
                      value: 'stay',
                      title:
                        preview.unsaved || preview.current === null
                          ? t('upd.stayUnsaved')
                          : t('upd.stayAt').replace('{n}', String(preview.current)),
                      desc: t('upd.stayDesc'),
                      badge: preview.defaultSwitch ? undefined : recommended,
                      testId: 'wl-update-stay',
                    },
                  ]}
                  onChange={(next) => setSwitching(next === 'switch')}
                />
              </section>
            )}

            <section className={css.section}>
              <h3 className={css.title}>{t('upd.outside')}</h3>
              <InfoRows
                className={css.sum}
                rows={[
                  [
                    t('upd.k.assets'),
                    preview.clashes.length > 0 ? (
                      <span
                        key="assets"
                        className={css.sumValue}
                        data-testid="wl-update-assets-row"
                      >
                        <span className={css.sumText}>
                          {t('upd.assets').replace('{n}', String(preview.clashes.length))}
                          <span className={css.files}>{preview.clashes.join('、')}</span>
                        </span>
                        <Segmented<'package' | 'local'>
                          label={t('upd.assets').replace('{n}', String(preview.clashes.length))}
                          value={assetChoice}
                          testId="wl-update-assets"
                          options={[
                            { value: 'package', label: t('upd.assetsSource') },
                            { value: 'local', label: t('upd.assetsLocal') },
                          ]}
                          onChange={setAssets}
                        />
                      </span>
                    ) : (
                      t('upd.assetsClean')
                    ),
                  ],
                  ...changedSkills.map(
                    (skill): InfoRow => [
                      t('upd.k.skill'),
                      <span
                        key={skill.name}
                        className={css.sumValue}
                        data-testid={`wl-update-skill-${skill.name}`}
                      >
                        <span className={css.sumText}>
                          <span className={css.mono}>{skill.name}</span>
                          <span className={css.files}>
                            {t(skill.state === 'new' ? 'pack.skill.new' : 'pack.skill.different')}
                          </span>
                        </span>
                        <SkillActionSwitch
                          t={t}
                          skill={skill}
                          value={skillAction(skills, skill)}
                          testId={`wl-update-skill-${skill.name}`}
                          onChange={(next) => setSkills({ ...skills, [skill.name]: next })}
                        />
                      </span>,
                    ],
                  ),
                  [t('upd.k.triggers'), switching && canSwitch ? t('upd.triggers') : undefined],
                  [
                    t('upd.k.memories'),
                    preview.memories.kept + preview.memories.created > 0
                      ? t('upd.memories')
                          .replace('{kept}', String(preview.memories.kept))
                          .replace('{created}', String(preview.memories.created))
                      : t('upd.memoriesNone'),
                  ],
                ]}
              />
            </section>

            {needsTrust && (
              <SkillTrust
                t={t}
                root={preview.skillsRoot}
                checked={trusted}
                testId="wl-update-trust"
                onChange={setTrusted}
              />
            )}
          </>
        )}
      </div>
      <footer className={cx(overlay.sheetFoot, css.foot)}>
        <span className={css.footNote}>{t('upd.footNote')}</span>
        <button type="button" className={cx(ui.btn, ui.small)} onClick={props.onClose}>
          {t('common.cancel')}
        </button>
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.primary)}
          disabled={preview === null || busy || (needsTrust && !trusted)}
          data-testid="wl-update-do"
          onClick={() => void apply()}
        >
          {busy && <span className={hub.spinner} />}
          {t('upd.do')}
        </button>
      </footer>
    </Modal>
  )
}

/** 月-日（版本行里只看哪天）。 */
function shortDate(at: number): string {
  const date = new Date(at)
  return `${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}
