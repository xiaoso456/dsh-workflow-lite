/**
 * dsh-workflow-lite — 工作流中心「工作流」页右栏：导出一个工作流。
 *
 * 两步：① 选版本（只导出存成了版本的内容；现在的内容没存成版本就提醒一句，不自动存）；
 * ② 资源清单：按资源种类分类（Skill、文件、文件夹、网址、自定义、资料目录）。能打包的几类在分类标题右端
 * 各有一个开关，开着才列出逐项的勾选（能打包的缺省勾上）和其余各项不打包的原因；资料目录总是整个带上。
 * 工作流的会话设置放在清单最前，触发卡片及各自的会话设置在末尾（见 `ExportTriggers.tsx`）。
 * 点「导出」主机打好 zip，前端一块块取回来交给浏览器下载。
 *
 * 顶上可以换成「导出成 Skill」（见 `shared/skillPack.ts`）：版本只能选一个，资源清单照旧勾（触发卡片、触发脚本不带，提醒一句），
 * 多一步「Skill 信息」（{@link HubSkillInfo}）填 SKILL.md 头部，再下载 zip 或直接装到本机。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/HubExport
 */

import { type ComponentProps, useCallback, useEffect, useState } from 'react'
import { memoryTitle } from '../../../shared/memoryLib.ts'
import type { PackScanItem, PackScanResponse } from '../../../shared/pack.ts'
import { workflowRelative } from '../../../shared/pathVars.ts'
import { type ChoiceKeep, DEFAULT_CHOICE_KEEP } from '../../../shared/sessionChoice.ts'
import { SKILL_PATHS, suggestSkillName } from '../../../shared/skillPack.ts'
import type { VersionEntry } from '../../../shared/types.ts'
import { agentCatalog, useAgentCatalog } from '../../app/agents.ts'
import { downloadPack, saveFile } from '../../app/packTransfer.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import {
  categoryItems,
  categoryOf,
  defaultPacked,
  defaultVersions,
  effectivePack,
  isSwitchable,
  leftAbsolute,
  PACK_CATEGORIES,
  type PackCategory,
  type PackSwitch,
  type PackSwitches,
  packedBytes,
  shownCategories,
  usesMcp,
} from '../../model/pack.ts'
import { packSteps, type StepPick, stepRequest, workflowSpots } from '../../model/packChoices.ts'
import {
  defaultTriggerPick,
  packsAnySecrets,
  type TriggerPick,
  triggerBytes,
  triggerRequest,
} from '../../model/packTriggers.ts'
import { shortTime } from '../../model/time.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../rpc.ts'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { KIND_ICON, KIND_LABEL } from '../kit/resourceUi.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { Steps } from '../kit/Steps.tsx'
import { useScrollFade } from '../kit/scrollFade.ts'
import ui from '../kit/ui.module.css'
import { Presence } from '../motion/exits.tsx'
import { useResizeFlip } from '../motion/flip.ts'
import { FadeStack, Staged } from '../motion/stage.tsx'
import { SwapText } from '../motion/swapText.tsx'
import { memoryTypeText } from '../resources/ResourcePresets.tsx'
import { ExportCategory } from './ExportCategory.tsx'
import { ChoiceCategory } from './ExportChoices.tsx'
import { StepCategory } from './ExportSteps.tsx'
import { TriggerCategory } from './ExportTriggers.tsx'
import { HubSkillInfo, type SkillDraft } from './HubSkillInfo.tsx'
import hub from './hub.module.css'
import css from './hubExport.module.css'
import { Callout, PackRow, PackSection } from './PackRow.tsx'
import pack from './pack.module.css'
import { WorkflowHead } from './workflows/WorkflowHead.tsx'
import detail from './workflows/workflowDetail.module.css'

/** 导出成什么：工作流包（`.wflite.zip`，导回 workflow-lite）或 skill（不装插件也能用）。 */
type ExportKind = 'pack' | 'skill'

export interface PackScope {
  cwd?: string
  session?: string
}

export function HubExport(props: {
  t: T
  rpc: WorkflowLiteRpc
  name: string
  scope: PackScope
  onBack(): void
  /** 导出完了：回版本页，带一句结果。 */
  onDone(text: string): void
}): React.JSX.Element {
  const { t, rpc, name } = props
  const { cwd, session } = props.scope
  const scrollFade = useScrollFade()
  const [kind, setKind] = useState<ExportKind>('pack')
  const [step, setStep] = useState<0 | 1 | 2>(0)
  const [draft, setDraft] = useState<SkillDraft>(() => ({
    meta: { name: suggestSkillName(name), description: '', whenToUse: '' },
    touched: false,
  }))
  const [list, setList] = useState<VersionEntry[] | null>(null)
  const [picked, setPicked] = useState<ReadonlySet<number>>(new Set())
  const [scan, setScan] = useState<PackScanResponse | null>(null)
  const [packed, setPacked] = useState<ReadonlySet<string>>(new Set())
  /** 能打包的几类各一个开关：关着的那类整个不打包，下面的逐项勾选也收起来。 */
  const [switches, setSwitches] = useState<PackSwitches>({
    skill: true,
    file: true,
    folder: true,
    memory: true,
  })
  /** 新建会话用的设置带哪几项（缺省：模型、预设不带，导入的人按自己的默认跑；权限带上）。 */
  const [choice, setChoice] = useState<ChoiceKeep>(DEFAULT_CHOICE_KEEP)
  /** 各步骤的执行设置带哪几项（每次盘点后重置，缺省都不带）。 */
  const [steps, setSteps] = useState<StepPick>(() => new Map())
  /** 触发卡片怎么带（每次盘点后重置，默认关）。 */
  const [triggers, setTriggers] = useState<TriggerPick | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** 打包 / 下载中的那句进度；`null` = 没在忙。 */
  const [busy, setBusy] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    rpc
      .call('graph/versions', { name })
      .then(({ versions }) => {
        if (!live) return
        setList(versions)
        setPicked(new Set(defaultVersions(versions)))
      })
      .catch((caught: unknown) => {
        if (!live) return
        setList([])
        setError(errorMessage(caught))
      })
    return () => {
      live = false
    }
  }, [rpc, name])

  const skill = kind === 'skill'
  const scanning = step !== 0 && scan === null

  // 资源清单和 Skill 信息共用盘点。回到选版本或换导出种类时，丢弃过期的结果。
  useEffect(() => {
    if (!scanning) return
    let live = true
    rpc
      .call('pack/scan', { name, versions: [...picked], cwd, session })
      .then((result) => {
        if (!live) return
        const defaults = defaultPacked(result)
        setPacked(defaults)
        setSteps(new Map())
        setTriggers(defaultTriggerPick(result))
        // 直达 Skill 信息时先核对大小。超限就打开清单，让用户调整勾选。
        if (
          skill &&
          packedBytes(result, effectivePack(result, defaults, switches)) > result.limit
        ) {
          setStep((current) => (current === 2 ? 1 : current))
        }
        setScan(result)
      })
      .catch((caught: unknown) => {
        if (!live) return
        setError(errorMessage(caught))
        setStep(0)
      })
    return () => {
      live = false
    }
  }, [scanning, skill, rpc, name, picked, cwd, session, switches])

  const effective = scan === null ? new Set<string>() : effectivePack(scan, packed, switches)
  const resourceBytes = scan === null ? 0 : packedBytes(scan, effective)
  const total =
    resourceBytes + (skill || scan === null || triggers === null ? 0 : triggerBytes(scan, triggers))
  const canOpenSkillInfo = skill && picked.size > 0 && (scan === null || total <= scan.limit)

  const moveTo = (next: number): void => {
    if (busy !== null || next === step) return
    if (next === 0 || (next === 1 && picked.size > 0) || (next === 2 && canOpenSkillInfo)) {
      setError(null)
      setStep(next)
    }
  }

  const pickVersions = (next: ReadonlySet<number>): void => {
    setPicked(next)
    setScan(null)
  }

  const doExport = async (): Promise<void> => {
    setError(null)
    setBusy(t('pack.packing'))
    try {
      const out = await rpc.call('pack/export', {
        name,
        versions: [...picked],
        pack: [...effective],
        choice,
        ...(scan === null ? {} : stepRequest(packSteps(scan.choices), steps)),
        ...(scan === null || triggers === null ? {} : triggerRequest(scan, triggers)),
        ...props.scope,
      })
      const bytes = await downloadPack(rpc, out.token, out.bytes, (done, total) =>
        setBusy(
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
      setError(errorMessage(caught))
      setBusy(null)
    }
  }

  const usable = (list ?? []).filter((entry) => entry.invalid !== true)
  const unsaved = list !== null && list.length > 0 && !list.some((entry) => entry.current)
  const multi = picked.size > 1

  /** 下面那一块此刻是什么：换了就整块交接（往后一步从右边进、往回从左边进，读完了原地淡入）。 */
  const phase =
    busy !== null
      ? 'busy'
      : step === 0
        ? list === null
          ? 'loading'
          : 'ready'
        : scanning
          ? 'loading'
          : 'ready'

  /** 换导出的种类：回到第一步；skill 只带一个版本，选了几个就留编号最大的那个。 */
  const switchKind = (next: ExportKind): void => {
    if (next === kind) return
    setKind(next)
    setStep(0)
    setScan(null)
    setError(null)
    if (next === 'skill' && picked.size > 1) setPicked(new Set([Math.max(...picked)]))
  }

  return (
    <div
      className={cx(hub.wfDetail, pack.page)}
      data-detail-pane="export"
      data-testid="wl-pack-export"
    >
      <WorkflowHead
        title={
          <p className={cx(hub.wfTitle, detail.title)}>
            {t('pack.exportTitle').replace('{name}', name)}
          </p>
        }
        subtitle={
          <p className={hub.wfSub}>
            {/* 两句叠在一格里：换导出种类时原地换，标题栏不跟着变高变矮。 */}
            <FadeStack
              at={kind}
              items={[
                { key: 'pack', node: t('pack.versionsHint') },
                { key: 'skill', node: t('skillExport.versionsHint') },
              ]}
            />
          </p>
        }
        actions={
          <button
            type="button"
            className={cx(ui.btn, ui.small)}
            disabled={busy !== null}
            data-testid="wl-pack-back"
            onClick={props.onBack}
          >
            <Icon name="chevronLeft" size={14} />
            {t('pack.back')}
          </button>
        }
      />
      <div className={css.kindRow}>
        <Segmented<ExportKind>
          label={t('pack.kindLabel')}
          value={kind}
          disabled={busy !== null}
          testId="wl-pack-kind"
          options={[
            { value: 'pack', label: t('pack.kind.pack') },
            { value: 'skill', label: t('pack.kind.skill') },
          ]}
          onChange={switchKind}
        />
        <FadeStack
          at={kind}
          items={[
            { key: 'pack', node: t('pack.kind.packHint') },
            { key: 'skill', node: t('pack.kind.skillHint') },
          ]}
        />
      </div>
      <Steps
        steps={[
          {
            label: t(skill ? 'pack.stepVersion' : 'pack.stepVersions'),
            testId: 'wl-pack-step-versions',
            disabled: busy !== null,
          },
          {
            label: t('pack.stepResources'),
            testId: 'wl-pack-step-resources',
            disabled: busy !== null || picked.size === 0,
          },
          ...(skill
            ? [
                {
                  label: t('skillExport.step'),
                  testId: 'wl-pack-step-skill',
                  disabled: busy !== null || !canOpenSkillInfo,
                },
              ]
            : []),
        ]}
        at={step}
        onPick={moveTo}
      />
      <Presence show={error !== null}>
        {error !== null && <Callout tone="error">{error}</Callout>}
      </Presence>

      <Staged at={`${step}:${phase}`} order={step} className={pack.flow}>
        {busy !== null ? (
          <div className={pack.busy} data-testid="wl-pack-busy">
            <span className={hub.spinner} />
            {busy}
          </div>
        ) : step === 0 ? (
          list === null ? (
            <div className={pack.busy}>
              <span className={hub.spinner} />
              {t('hub.loading')}
            </div>
          ) : usable.length === 0 ? (
            <div className={hub.empty}>
              <span className={hub.emptyIcon}>
                <Icon name="history" size={20} />
              </span>
              <p className={hub.emptyTitle}>{t('pack.noVersions')}</p>
              <p className={hub.emptyText}>{t('pack.noVersionsText')}</p>
            </div>
          ) : (
            <>
              <div ref={scrollFade} className={cx(pack.scroll, ui.scrollFade)}>
                {unsaved && (
                  <Callout tone="warn" testId="wl-pack-unsaved">
                    {t('pack.unsaved')}
                  </Callout>
                )}
                {/* Skill 只带一个版本：「已选几个」「全选」淡掉但位置留着，来回切时标题行不跳。 */}
                <PackSection
                  title={skill ? t('pack.stepVersion') : t('pack.stepVersions')}
                  note={t('pack.picked').replace('{n}', String(picked.size))}
                  quiet={skill}
                  action={{
                    label:
                      picked.size === usable.length ? t('pack.selectNone') : t('pack.selectAll'),
                    onClick: () =>
                      pickVersions(
                        picked.size === usable.length
                          ? new Set()
                          : new Set(usable.map((entry) => entry.n)),
                      ),
                  }}
                >
                  {usable.map((entry) => (
                    <PackRow
                      key={entry.n}
                      icon="bookmark"
                      tone={entry.current ? 'accent' : undefined}
                      title={
                        <>
                          v{entry.n}
                          <span className={hub.wfSub}>
                            {' '}
                            {entry.note !== ''
                              ? entry.note
                              : entry.autoBefore !== undefined
                                ? t('ver.autoNote').replace('{n}', String(entry.autoBefore))
                                : t('ver.noNote')}
                          </span>
                        </>
                      }
                      badge={
                        entry.current ? <span className={hub.tag}>{t('ver.current')}</span> : null
                      }
                      meta={[
                        shortTime(entry.createdAt),
                        t('ver.steps').replace('{n}', String(entry.nodeCount)),
                      ]}
                      checked={picked.has(entry.n)}
                      dim={!picked.has(entry.n)}
                      testId={`wl-pack-ver-${entry.n}`}
                      onCheck={(on) => {
                        // skill：单选，点哪个就是哪个（不能一个都不选）。
                        if (skill) {
                          if (!picked.has(entry.n)) pickVersions(new Set([entry.n]))
                          return
                        }
                        const next = new Set(picked)
                        if (on) next.add(entry.n)
                        else next.delete(entry.n)
                        pickVersions(next)
                      }}
                    />
                  ))}
                </PackSection>
              </div>
              <div className={pack.foot}>
                <div className={pack.footInfo}>
                  <SwapText
                    text={
                      picked.size === 0
                        ? t(skill ? 'skillExport.pickOne' : 'pack.pickOne')
                        : skill
                          ? `v${[...picked][0]}`
                          : t('pack.picked').replace('{n}', String(picked.size))
                    }
                  />
                </div>
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, ui.primary)}
                  disabled={picked.size === 0}
                  data-testid="wl-pack-next"
                  onClick={() => moveTo(1)}
                >
                  {t('pack.next')}
                  <Icon name="chevronRight" size={14} />
                </button>
              </div>
            </>
          )
        ) : step === 2 && skill && scan !== null ? (
          <HubSkillInfo
            t={t}
            rpc={rpc}
            name={name}
            version={[...picked][0] ?? 0}
            pack={[...effective]}
            scope={props.scope}
            draft={draft}
            onDraft={setDraft}
            onBusy={setBusy}
            onError={setError}
            onPrev={() => setStep(1)}
            onDone={props.onDone}
          />
        ) : scan === null || triggers === null ? (
          <div className={pack.busy}>
            <span className={hub.spinner} />
            {t('pack.scanning')}
          </div>
        ) : (
          <Resources
            t={t}
            scan={scan}
            packed={packed}
            effective={effective}
            total={total}
            switches={switches}
            multi={multi}
            skill={skill}
            rpc={rpc}
            session={props.scope.session}
            choice={choice}
            onChoice={setChoice}
            steps={steps}
            onSteps={setSteps}
            triggers={triggers}
            onTrigger={setTriggers}
            onSwitch={(kind, on) => setSwitches({ ...switches, [kind]: on })}
            onToggle={(key, on) => {
              const next = new Set(packed)
              if (on) next.add(key)
              else next.delete(key)
              setPacked(next)
            }}
            onPrev={() => moveTo(0)}
            onExport={() => (skill ? moveTo(2) : void doExport())}
          />
        )}
      </Staged>
    </div>
  )
}

function versionList(item: PackScanItem): string {
  return item.versions.map((n) => `v${n}`).join('、')
}

function sizeOf(t: T, item: PackScanItem): string | null {
  if (item.bytes === undefined) return null
  const files = item.files ?? 0
  return item.kind === 'file'
    ? formatBytes(item.bytes)
    : `${t('pack.files').replace('{n}', String(files))} · ${formatBytes(item.bytes)}`
}

/** 第二步：资源清单。按资源种类分类，每类可以展开收起；能打包的几类在标题右端各有一个打包开关。 */
function Resources(props: {
  t: T
  scan: PackScanResponse
  packed: ReadonlySet<string>
  effective: ReadonlySet<string>
  total: number
  switches: PackSwitches
  multi: boolean
  /** 导出成 skill：打包的放在 skill 里的位置不同，底下的按钮是「下一步」。 */
  skill: boolean
  rpc: WorkflowLiteRpc
  session: string | undefined
  /** 新建会话用的设置带哪几项（只在图里设了、又不是导出成 skill 时问）。 */
  choice: ChoiceKeep
  onChoice(keep: ChoiceKeep): void
  /** 各步骤的执行设置带哪几项（同工作流设置，只在不是导出成 skill 时问）。 */
  steps: StepPick
  onSteps(pick: StepPick): void
  /** 触发卡片怎么带（导出成 skill 时不带，只提醒一句）。 */
  triggers: TriggerPick
  onTrigger(pick: TriggerPick): void
  onToggle(key: string, on: boolean): void
  onSwitch(kind: PackSwitch, on: boolean): void
  onPrev(): void
  onExport(): void
}): React.JSX.Element {
  const { t, scan, packed, effective, total, switches, multi, skill } = props
  const { rpc, session } = props
  const readCatalog = useCallback(() => agentCatalog(rpc, session), [rpc, session])
  const catalog = useAgentCatalog(!skill && scan.choices.length > 0 ? readCatalog : undefined)
  const workflowChoices = workflowSpots(scan.choices)
  const stepChoices = packSteps(scan.choices)
  // 展开、收起：下面的分类滑到新位置，像版本列表那样。
  const listRef = useResizeFlip()
  const scrollFade = useScrollFade()
  const over = total > scan.limit
  const left = leftAbsolute(scan, effective)
  /** 展开着的分类：缺省有东西的都展开；和开关无关。 */
  const [expanded, setExpanded] = useState<ReadonlySet<PackCategory>>(
    () =>
      new Set([
        ...PACK_CATEGORIES.filter(
          (kind) =>
            categoryItems(scan, kind).packable.length + categoryItems(scan, kind).others.length > 0,
        ),
      ]),
  )
  const expand = (key: PackCategory, open: boolean): void => {
    const next = new Set(expanded)
    if (open) next.add(key)
    else next.delete(key)
    setExpanded(next)
  }
  const used = (item: PackScanItem): string | null =>
    multi ? t('pack.inVersions').replace('{list}', versionList(item)) : null

  /** 能打包的一项：一行，勾选框 + 名字 + 来源小标，右端是体积；路径、包内位置放悬停提示。 */
  const packRow = (item: PackScanItem, enabled: boolean): React.JSX.Element => {
    const on = enabled && packed.has(item.key)
    const skipped =
      item.skipped !== undefined ? t('pack.skipped').replace('{n}', String(item.skipped)) : null
    const memory = item.memory
    const where =
      memory !== undefined
        ? skill
          ? `memory/${memory.id}/`
          : `memories/${memory.id}/`
        : item.kind === 'skill'
          ? `skills/${item.value}/`
          : skill && item.as !== undefined
            ? SKILL_PATHS.asset(workflowRelative(item.as))
            : (item.as ?? '')
    const tag = memory !== undefined ? memoryTypeText(t, memory.type) : item.source
    return (
      <PackRow
        key={item.key}
        title={
          memory !== undefined
            ? memoryTitle(memory)
            : item.kind === 'skill'
              ? item.value
              : pathTitle(item.value)
        }
        badge={
          tag !== undefined ? (
            <span className={hub.tag} data-tone="plain">
              {tag}
            </span>
          ) : null
        }
        meta={[skipped, used(item)]}
        end={sizeOf(t, item)}
        tip={[
          item.kind === 'skill' || memory !== undefined ? item.location : item.value,
          on ? `→ ${where}` : null,
        ]
          .filter((part) => part !== null && part !== '')
          .join('  ')}
        checked={packed.has(item.key)}
        disabled={!enabled}
        dim={!on}
        testId="wl-pack-item"
        onCheck={(next) => props.onToggle(item.key, next)}
      />
    )
  }
  /** 不能勾的：一行，最左一格是状态图标（原因在它的悬停提示里），后面只有名字。 */
  const infoRow = (item: PackScanItem): React.JSX.Element => {
    const blocked = item.state === 'missing' || item.state === 'tooLarge'
    const reason =
      categoryOf(item) === 'memory' && item.state === 'missing'
        ? t('pack.state.memoryMissing')
        : t(`pack.state.${item.state}` as LocaleKey)
    const lead: ComponentProps<typeof PackRow>['lead'] = blocked
      ? { icon: 'alert', tone: 'warn', tip: reason }
      : { icon: 'info', tip: reason }
    return (
      <PackRow
        key={item.key}
        title={
          item.kind === 'text'
            ? textPreview(item.value)
            : item.kind === 'mcp'
              ? item.value
              : pathTitle(item.value)
        }
        meta={[used(item)]}
        lead={lead}
        tip={item.value}
      />
    )
  }

  return (
    <>
      {(skill || scan.triggers.length === 0) &&
        PACK_CATEGORIES.every(
          (kind) =>
            categoryItems(scan, kind).packable.length + categoryItems(scan, kind).others.length ===
            0,
        ) && <Callout>{t('pack.nothing')}</Callout>}
      {skill && scan.triggers.length > 0 && (
        <Callout tone="warn" testId="wl-pack-skill-triggers">
          {t('skillExport.noTriggers')}
        </Callout>
      )}
      {usesMcp(scan) && (
        <Callout tone="warn" testId="wl-pack-mcp">
          {t('pack.mcpHint')}
        </Callout>
      )}
      <div ref={scrollFade} className={cx(pack.scroll, ui.scrollFade)}>
        <div ref={listRef} className={pack.cats}>
          {!skill && (
            <ChoiceCategory
              t={t}
              catalog={catalog}
              spots={workflowChoices}
              keep={props.choice}
              onKeep={props.onChoice}
            />
          )}
          {!skill && stepChoices.length > 0 && (
            <StepCategory
              t={t}
              catalog={catalog}
              steps={stepChoices}
              pick={props.steps}
              onPick={props.onSteps}
            />
          )}
          {shownCategories(scan).map((kind) => {
            const { packable, others } = categoryItems(scan, kind)
            const count = packable.length + others.length
            const on = isSwitchable(kind) && switches[kind]
            const picked = packable.filter((item) => packed.has(item.key)).length
            return (
              <ExportCategory
                key={kind}
                icon={kind === 'memory' ? 'memory' : KIND_ICON[kind]}
                title={t(kind === 'memory' ? 'mem.title' : KIND_LABEL[kind])}
                stats={
                  count === 0
                    ? t('pack.catEmpty')
                    : packable.length === 0
                      ? t('pack.catCount').replace('{n}', String(count))
                      : on
                        ? t('pack.catPicked')
                            .replace('{n}', String(count))
                            .replace('{m}', String(picked))
                        : t('pack.catNone').replace('{n}', String(count))
                }
                empty={count === 0}
                expanded={expanded.has(kind)}
                onExpand={(open) => expand(kind, open)}
                {...(isSwitchable(kind)
                  ? {
                      switch: {
                        on: on && packable.length > 0,
                        disabled: packable.length === 0,
                        onChange: (next: boolean) => props.onSwitch(kind, next),
                      },
                    }
                  : {})}
                testId={`wl-pack-cat-${kind}`}
              >
                {packable.map((item) => packRow(item, on))}
                {others.map(infoRow)}
              </ExportCategory>
            )
          })}
          {!skill && scan.triggers.length > 0 && (
            <TriggerCategory
              t={t}
              scan={scan}
              pick={props.triggers}
              catalog={catalog}
              multi={multi}
              onPick={props.onTrigger}
            />
          )}
        </div>
      </div>
      <div className={pack.foot}>
        <div className={pack.footInfo} data-tone={over ? 'error' : left > 0 ? 'warn' : undefined}>
          <span data-testid="wl-pack-total">
            {t('pack.total').replace('{size}', formatBytes(total))}
          </span>
          {over ? (
            <span>{t('pack.limit').replace('{size}', formatBytes(scan.limit))}</span>
          ) : (
            left > 0 && <span>{t('pack.leftAbsolute').replace('{n}', String(left))}</span>
          )}
          {!skill && packsAnySecrets(scan, props.triggers) && (
            <span className={css.plainNote} data-testid="wl-pack-plain-note">
              {t('pack.plainNote')}
            </span>
          )}
        </div>
        <button type="button" className={cx(ui.btn, ui.small)} onClick={props.onPrev}>
          <Icon name="chevronLeft" size={14} />
          {t('pack.prev')}
        </button>
        <button
          type="button"
          className={cx(ui.btn, ui.small, ui.primary)}
          disabled={over}
          data-testid="wl-pack-do-export"
          onClick={props.onExport}
        >
          {skill ? (
            <>
              {t('pack.next')}
              <Icon name="chevronRight" size={14} />
            </>
          ) : (
            <>
              <Icon name="download" size={14} />
              {t('pack.doExport')}
            </>
          )}
        </button>
      </div>
    </>
  )
}

/** 路径当标题：文件名在前，目录按最后两级分段，供单行布局优先保留末尾。 */
function pathTitle(value: string): React.ReactNode {
  const cut = Math.max(value.lastIndexOf('/'), value.lastIndexOf('\\'))
  if (cut <= 0 || cut === value.length - 1 || /^[a-z][a-z0-9+.-]*:\/\//i.test(value)) return value
  const directory = value.slice(0, cut)
  const tail = directory.search(/[/\\][^/\\]+(?:[/\\][^/\\]+)?$/u)
  return (
    <span className={css.pathTitle}>
      <span className={css.pathName}>{value.slice(cut + 1)}</span>{' '}
      <span className={cx(css.dir, css.pathDir)}>
        <span>{tail > 0 ? directory.slice(0, tail) : directory}</span>
        {tail > 0 && <span className={css.pathTail}>{directory.slice(tail)}</span>}
      </span>
    </span>
  )
}

/** 自定义文本当标题：第一行，太长截断。 */
function textPreview(value: string): string {
  const line = value.split('\n', 1)[0] ?? ''
  return line.length > 80 ? `${line.slice(0, 80)}…` : line
}
