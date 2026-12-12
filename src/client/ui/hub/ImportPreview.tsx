/**
 * dsh-workflow-lite — 导入预览：包里的版本、导入后叫什么（或并入同名的那张）、资料文件、skill、记忆、触发卡片、
 * 包里没带的引用，确认之后才写入。工作流页的导入和「发现」页的导入共用这一块。
 *
 * 预览把每样东西**落到哪**都写明：资料文件放进 `<dataDir>/assets/<名>/`，skill 装进 `~/.agents/skills/<名>/`；
 * 包里没带的引用逐条说本机有没有。要往 `~/.agents/skills` 里写东西时，得先勾「我确认」才能导入
 * （skill 里的脚本会被 agent 执行）。名字撞了：另存为新名字（缺省），或并入已有的那张——
 * 并入**不自动存**本机现在的内容，没存成版本就提醒一句。
 *
 * 从链接读的、或包里写了发布地址的，顶上一行「记住来源」（缺省勾上）：记住了之后能检查更新。
 *
 * 带了触发卡片的包另有一段：每张卡片导入后的开关、打不开的原因、带了几个密钥文件；
 * 密钥、脚本数据和别的资料文件一样落进工作流目录，并入时撞了的照「保留本机的 / 用包里的」处理。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/ImportPreview
 */

import { Fragment, useState } from 'react'
import { memoryTitle } from '../../../shared/memoryLib.ts'
import type {
  PackImportPreview,
  PackMemoryAction,
  PackTriggerPreview,
} from '../../../shared/pack.ts'
import type { LocaleKey, T } from '../../i18n.ts'
import { formatBytes } from '../../model/fileKind.ts'
import {
  defaultImportChoice,
  gapLines,
  type ImportChoice,
  importSummary,
  importTriggerRows,
  memoryActionOf,
  skillAction,
  skillChoices,
  skillDestination,
} from '../../model/pack.ts'
import { shortTime } from '../../model/time.ts'
import { useConfirm } from '../kit/Confirm.tsx'
import { cx } from '../kit/cx.ts'
import { Icon } from '../kit/Icon.tsx'
import { KIND_ICON } from '../kit/resourceUi.ts'
import { Segmented } from '../kit/Segmented.tsx'
import { useScrollFade } from '../kit/scrollFade.ts'
import ui from '../kit/ui.module.css'
import { WarnMark } from '../kit/WarnMark.tsx'
import { Presence } from '../motion/exits.tsx'
import { Checkbox } from '../motion/marks.tsx'
import { memoryTypeText } from '../resources/ResourcePresets.tsx'
import hub from './hub.module.css'
import css from './importPreview.module.css'
import { Callout, PackRow, PackSection } from './PackRow.tsx'
import pack from './pack.module.css'
import { SkillActionSwitch, SkillTrust } from './SkillChoice.tsx'

/** 资料文件一开始列几个（多了点「还有 N 个」展开）。 */
const ASSET_PREVIEW = 6

const SKILL_STATE: Record<PackImportPreview['skills'][number]['state'], LocaleKey> = {
  new: 'pack.skill.new',
  same: 'pack.skill.same',
  different: 'pack.skill.different',
}

/** 看清单、做决定。 */
export function ImportPreview(props: {
  t: T
  preview: PackImportPreview
  taken: ReadonlySet<string>
  onCancel(): void
  onApply(choice: ImportChoice): Promise<void>
}): React.JSX.Element {
  const { t, preview } = props
  const [choice, setChoice] = useState<ImportChoice>(() => defaultImportChoice(preview))
  const [trusted, setTrusted] = useState(false)
  const [allAssets, setAllAssets] = useState(false)
  const [openSkill, setOpenSkill] = useState<string | null>(null)
  const confirm = useConfirm<HTMLButtonElement>()
  const scrollFade = useScrollFade()

  const summary = importSummary(preview, choice)
  const trimmed = choice.name.trim()
  const nameProblem =
    choice.mode === 'merge'
      ? null
      : trimmed === ''
        ? t('pack.nameEmpty')
        : props.taken.has(trimmed.toLowerCase())
          ? t('pack.nameTaken')
          : null
  const target = choice.mode === 'merge' ? preview.name : trimmed || preview.name
  const assetsDir = `${preview.assetsRoot}/${target}/`
  const needsTrust = summary.skills > 0
  const ready = nameProblem === null && (!needsTrust || trusted)
  const shownAssets = allAssets ? preview.assets : preview.assets.slice(0, ASSET_PREVIEW)

  const origin = preview.origin
  return (
    <>
      <div ref={scrollFade} className={cx(pack.scroll, ui.scrollFade)}>
        {origin !== undefined && (
          <label className={css.remember} data-testid="wl-pack-remember">
            <Checkbox
              className={css.rememberCheck}
              checked={choice.remember}
              data-testid="wl-pack-remember-check"
              onChange={(event) => setChoice({ ...choice, remember: event.currentTarget.checked })}
            />
            <span className={css.rememberText}>
              <span>
                {t('imp.remember')}
                {origin.from === 'manifest' && (
                  <span className={hub.wfSub}>{` · ${t('imp.rememberManifest')}`}</span>
                )}
              </span>
              <code className={css.path}>{origin.url}</code>
            </span>
          </label>
        )}
        <PackSection
          title={t('pack.versionsIn')}
          note={t('pack.meta')
            .replace('{format}', String(preview.format))
            .replace('{plugin}', preview.plugin || '?')
            .replace('{time}', shortTime(preview.exportedAt))}
        >
          {[...preview.versions].reverse().map((version) => (
            <PackRow
              key={version.n}
              icon="bookmark"
              tone={version.n === preview.current ? 'accent' : undefined}
              title={
                <>
                  v{version.n}
                  <span className={hub.wfSub}>
                    {' '}
                    {version.note === '' ? t('ver.noNote') : version.note}
                  </span>
                </>
              }
              badge={
                version.n === preview.current ? (
                  <span className={hub.tag} data-wl-tip={t('pack.contentIs')}>
                    {t('ver.current')}
                  </span>
                ) : null
              }
              meta={[
                shortTime(version.createdAt),
                t('ver.steps').replace('{n}', String(version.nodeCount)),
              ]}
            />
          ))}
        </PackSection>

        <PackSection title={t('pack.sectionName')} testId="wl-pack-target">
          {preview.exists && (
            <div className={pack.field}>
              <span>{t('pack.exists').replace('{name}', preview.name)}</span>
              <div className={css.choice}>
                <Segmented<ImportChoice['mode']>
                  label={t('pack.sectionName')}
                  value={choice.mode}
                  testId="wl-pack-mode"
                  options={[
                    { value: 'new', label: t('pack.asNew') },
                    { value: 'merge', label: t('pack.merge') },
                  ]}
                  onChange={(mode) => setChoice({ ...choice, mode })}
                />
              </div>
            </div>
          )}
          {choice.mode === 'new' ? (
            <div className={pack.field}>
              <label className={pack.fieldRow}>
                <span className={hub.wfSub}>{t('pack.nameLabel')}</span>
                <input
                  className={ui.input}
                  value={choice.name}
                  maxLength={64}
                  aria-invalid={nameProblem !== null}
                  data-testid="wl-pack-name"
                  onChange={(event) => setChoice({ ...choice, name: event.currentTarget.value })}
                />
              </label>
              {nameProblem !== null && <span className={pack.fieldError}>{nameProblem}</span>}
            </div>
          ) : (
            <div className={pack.field}>
              <span className={hub.wfSub}>
                {t('pack.mergeHint').replace('{n}', String(preview.current))}
              </span>
              {preview.unsaved && (
                <Callout tone="warn" testId="wl-pack-merge-unsaved">
                  {t('pack.mergeUnsaved').replace('{name}', preview.name)}
                </Callout>
              )}
              {preview.clashes.length > 0 && (
                <div className={pack.fieldRow}>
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
                      onChange={(assets) => setChoice({ ...choice, assets })}
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </PackSection>

        {preview.assets.length > 0 && (
          <PackSection
            title={t('pack.sectionAssets')}
            note={
              <>
                {`${t('pack.to')} `}
                <code className={css.path}>{assetsDir}</code>
              </>
            }
            testId="wl-pack-assets"
          >
            {shownAssets.map((file) => (
              <PackRow
                key={file.path}
                icon="file"
                title={file.path}
                mono
                end={formatBytes(file.bytes)}
                {...(choice.mode === 'merge' && preview.clashes.includes(file.path)
                  ? {
                      metaTone: 'warn' as const,
                      meta: [
                        choice.assets === 'local' ? t('pack.keepLocal') : t('pack.usePackage'),
                      ],
                      dim: choice.assets === 'local',
                    }
                  : {})}
              />
            ))}
            {preview.assets.length > ASSET_PREVIEW && (
              <div className={pack.row}>
                <span />
                <button
                  type="button"
                  className={pack.sectionLink}
                  onClick={() => setAllAssets(!allAssets)}
                >
                  {allAssets
                    ? t('pack.hideFiles')
                    : t('pack.more').replace('{n}', String(preview.assets.length - ASSET_PREVIEW))}
                </button>
                <span />
              </div>
            )}
          </PackSection>
        )}

        {preview.skills.length > 0 && (
          <PackSection
            title={t('pack.sectionSkills')}
            note={
              <>
                {`${t('pack.to')} `}
                <code className={css.path}>{preview.skillsRoot}/</code>
              </>
            }
            testId="wl-pack-skills"
          >
            {preview.skills.map((skill) => {
              const action = skillAction(choice.skills, skill)
              const choices = skillChoices(skill)
              const destination = skillDestination(preview, skill, action)
              const open = openSkill === skill.name
              return (
                <PackRow
                  key={skill.name}
                  icon={KIND_ICON.skill}
                  tone={
                    skill.state === 'different' ? 'warn' : action === 'skip' ? undefined : 'accent'
                  }
                  title={skill.name}
                  badge={
                    <span
                      className={hub.tag}
                      data-tone={skill.state === 'new' ? undefined : 'plain'}
                    >
                      {t(SKILL_STATE[skill.state])}
                    </span>
                  }
                  meta={[
                    skill.source,
                    `${t('pack.files').replace('{n}', String(skill.files.length))} · ${formatBytes(skill.bytes)}`,
                    skill.existing !== undefined ? (
                      <Fragment key="existing">
                        {`${t('pack.skill.existing')} `}
                        <code>{skill.existing}</code>
                      </Fragment>
                    ) : null,
                  ]}
                  end={
                    <button
                      type="button"
                      className={pack.sectionLink}
                      onClick={() => setOpenSkill(open ? null : skill.name)}
                    >
                      {open ? t('pack.hideFiles') : t('pack.showFiles')}
                    </button>
                  }
                  testId={`wl-pack-skill-${skill.name}`}
                >
                  {choices.length > 1 && (
                    <div className={css.choice}>
                      <SkillActionSwitch
                        t={t}
                        skill={skill}
                        value={action}
                        testId={`wl-pack-skill-${skill.name}`}
                        onChange={(next) =>
                          setChoice({ ...choice, skills: { ...choice.skills, [skill.name]: next } })
                        }
                      />
                    </div>
                  )}
                  <span
                    className={pack.rowMeta}
                    data-tone={action === 'overwrite' ? 'warn' : undefined}
                  >
                    {destination !== null ? (
                      <span>
                        {action === 'rename'
                          ? t('pack.skill.renameAs').replace('{name}', skill.rename)
                          : `${t('pack.to')} `}
                        {action !== 'rename' && <code>{destination}/</code>}
                      </span>
                    ) : (
                      <span>
                        {skill.state === 'new'
                          ? t('pack.skill.notInstalled')
                          : t('pack.skill.skipped')}
                      </span>
                    )}
                  </span>
                  <Presence show={open}>
                    <ul className={css.files}>
                      {skill.files.map((file) => (
                        <li key={file.path}>
                          <span>{file.path}</span>
                          <span>{formatBytes(file.bytes)}</span>
                        </li>
                      ))}
                    </ul>
                  </Presence>
                </PackRow>
              )
            })}
          </PackSection>
        )}

        {preview.memories.length > 0 && (
          <PackSection title={t('pack.sectionMemories')} testId="wl-pack-memories">
            {preview.memories.map((memory) => {
              const action = memoryActionOf(choice, memory)
              return (
                <PackRow
                  key={memory.id}
                  icon="memory"
                  tone={memory.exists ? undefined : 'accent'}
                  title={memoryTitle(memory)}
                  badge={
                    <span className={hub.tag} data-tone={memory.exists ? 'plain' : undefined}>
                      {t(memory.exists ? 'pack.mem.exists' : 'pack.mem.new')}
                    </span>
                  }
                  meta={[
                    memoryTypeText(t, memory.type),
                    memory.files === 0
                      ? t('pack.mem.empty')
                      : `${t('pack.files').replace('{n}', String(memory.files))} · ${formatBytes(memory.bytes)}`,
                  ]}
                  testId={`wl-pack-memory-${memory.id}`}
                >
                  {memory.exists && (
                    <div className={css.choice}>
                      <Segmented<PackMemoryAction>
                        label={memoryTitle(memory)}
                        value={action === 'copy' ? 'copy' : 'use'}
                        testId={`wl-pack-memory-${memory.id}`}
                        options={[
                          { value: 'copy', label: t('pack.mem.copy') },
                          { value: 'use', label: t('pack.mem.use') },
                        ]}
                        onChange={(next) =>
                          setChoice({
                            ...choice,
                            memories: { ...choice.memories, [memory.id]: next },
                          })
                        }
                      />
                    </div>
                  )}
                  <span className={pack.rowMeta}>
                    {action === 'create'
                      ? t('pack.mem.toNew').replace('{id}', memory.id)
                      : action === 'use'
                        ? t('pack.mem.toUse').replace('{name}', memory.existingName || memory.id)
                        : t('pack.mem.toCopy').replace('{id}', memory.rename)}
                  </span>
                </PackRow>
              )
            })}
          </PackSection>
        )}

        {preview.triggers !== null && (
          <ImportTriggers
            t={t}
            triggers={preview.triggers}
            enable={choice.enable}
            replacing={choice.mode === 'merge' ? preview.name : undefined}
            onEnable={(enable) => setChoice({ ...choice, enable })}
          />
        )}

        {preview.external.length > 0 && (
          <PackSection title={t('pack.sectionExternal')} testId="wl-pack-external">
            {preview.external.map((entry) => (
              <PackRow
                key={`${entry.kind}\n${entry.value}`}
                icon={entry.kind === 'root' ? 'folder' : KIND_ICON[entry.kind]}
                tone={entry.found === false ? 'warn' : undefined}
                title={entry.value}
                mono={entry.kind !== 'skill' && entry.kind !== 'mcp'}
                meta={[t(`pack.why.${entry.why}` as LocaleKey)]}
                end={
                  entry.found === null ? (
                    // MCP 看不出这台 DSH 有没有：不标。
                    entry.kind === 'mcp' ? null : (
                      <span className={hub.tag} data-tone="plain">
                        {t('pack.relative')}
                      </span>
                    )
                  ) : entry.found ? (
                    <span className={hub.tag}>
                      <Icon name="check" size={11} />
                      {t('pack.found')}
                    </span>
                  ) : (
                    <span className={hub.tag} data-tone="plain">
                      {t('pack.notFound')}
                    </span>
                  )
                }
              />
            ))}
          </PackSection>
        )}

        {needsTrust && (
          <SkillTrust
            t={t}
            root={preview.skillsRoot}
            checked={trusted}
            testId="wl-pack-trust"
            onChange={setTrusted}
          />
        )}
      </div>
      <div className={pack.foot}>
        <div className={pack.footInfo}>
          {t('pack.confirmDesc')
            .replace('{v}', String(summary.versions))
            .replace('{a}', String(summary.assets))
            .replace('{s}', String(summary.skills))}
        </div>
        <button type="button" className={cx(ui.btn, ui.small)} onClick={props.onCancel}>
          {t('common.cancel')}
        </button>
        <button
          ref={confirm.anchorRef}
          type="button"
          className={cx(ui.btn, ui.small, ui.primary)}
          disabled={!ready}
          aria-expanded={confirm.open}
          data-testid="wl-pack-do-import"
          onClick={confirm.toggle}
        >
          <Icon name="upload" size={14} />
          {t('pack.doImport')}
        </button>
        {confirm.render({
          t,
          title: t('pack.confirmTitle').replace('{name}', target),
          desc:
            t('pack.confirmDesc')
              .replace('{v}', String(summary.versions))
              .replace('{a}', String(summary.assets))
              .replace('{s}', String(summary.skills)) +
            (summary.overwrite > 0
              ? ` ${t('pack.confirmOverwrite').replace('{n}', String(summary.overwrite))}`
              : ''),
          confirmText: t('pack.doImport'),
          danger: summary.overwrite > 0,
          testId: 'wl-pack-confirm',
          onConfirm: () => void props.onApply(choice),
        })}
      </div>
    </>
  )
}

/**
 * 包里的触发卡片：一张一行，右端一个开关决定导入后开不开（照导出时的开关预选）。
 * 本机缺少依赖或 HTTP 地址被占用时，开关灰掉，悬停说原因；
 * 导出时开着的，名字后面再挂一个告警图标，说导入后先关着、配好再打开。
 * 带了密钥的，末尾一行说几个、放到哪。
 */
function ImportTriggers(props: {
  t: T
  triggers: PackTriggerPreview
  enable: readonly string[]
  replacing: string | undefined
  onEnable(enable: string[]): void
}): React.JSX.Element {
  const { t, triggers, enable } = props
  const rows = importTriggerRows(triggers, enable, props.replacing)
  return (
    <PackSection
      title={t('pack.sectionTriggers')}
      note={t('pack.trg.cards')
        .replace('{n}', String(triggers.cards.length))
        .replace('{m}', String(rows.filter((row) => row.checked).length))}
      testId="wl-pack-triggers"
    >
      {rows.map(({ card, checked, gaps: missing }) => {
        const name = card.label === '' ? t('pack.trg.unnamed') : card.label
        const gaps = gapLines(t, missing)
        const blocked = gaps.length > 0
        return (
          <PackRow
            key={card.node}
            icon="bolt"
            {...(checked ? { tone: 'accent' as const } : {})}
            title={
              <>
                {name}
                {card.enabled && blocked && (
                  <WarnMark
                    title={t('pack.trg.offTitle')}
                    lines={[...gaps, t('pack.trg.gapFix')]}
                    testId={`wl-pack-trigger-gap-${card.node}`}
                  />
                )}
              </>
            }
            badge={
              <span className={hub.tag} data-tone="plain">
                {t(`trigger.source.${card.kind}` as LocaleKey)}
              </span>
            }
            end={
              <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={t('pack.trg.switch').replace('{name}', name)}
                className={ui.switch}
                disabled={blocked}
                data-wl-tip={blocked ? [...gaps, t('pack.trg.gapFix')].join('\n') : undefined}
                data-testid={`wl-pack-trigger-on-${card.node}`}
                onClick={() =>
                  props.onEnable(
                    checked ? enable.filter((node) => node !== card.node) : [...enable, card.node],
                  )
                }
              >
                <span className={ui.knob} />
              </button>
            }
            testId="wl-pack-import-trigger"
          />
        )
      })}
      {triggers.secrets > 0 && (
        <PackRow
          icon="shield"
          title={t('pack.trg.secretsIn').replace('{n}', String(triggers.secrets))}
          testId="wl-pack-triggers-secrets"
        />
      )}
    </PackSection>
  )
}
