/**
 * dsh-workflow-lite — 导入预览的「包里的版本」：一条竖线，新的在上，导入后的内容是哪一版，那个点是实心的主色。
 *
 * 标题行右边一条小分段选导入哪几版：「最新」（缺省）或「全部」；包里的当前版本总要导入。
 * 当前那版不是包里最新的一版时，这一格叫「当前」，悬停说导入后的内容是哪一版。
 * 只要最新时只列当前那一版，下面一句其余几版不导入；全部且多于 5 版时只列最近 4 版，其余折成一行，点开看全。
 * 并入时和本机已有的一样的那几版标「已有，跳过」、淡下去。
 *
 * 换选法、点开折起来的那几版时，每一行各自展开收起（{@link Presence}），下面的内容跟着滑开、收回。
 * 竖线分两半画在每一行自己里面（上半段从行顶到点、下半段从点到行底），行被裁着长出来时线跟着一起长；
 * 第一行没有上半段、最后一行没有下半段，换了谁是第一、最后，那半段淡入淡出。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/import/ImportVersions
 */

import { useState } from 'react'
import type { PackImportPreview, PackVersionPick } from '../../../../shared/pack.ts'
import type { T } from '../../../i18n.ts'
import { currentIsNewest, type ImportPlanView, versionRows } from '../../../model/importPlan.ts'
import { shortTime } from '../../../model/time.ts'
import { Segmented } from '../../kit/Segmented.tsx'
import { Presence } from '../../motion/exits.tsx'
import hub from '../hub.module.css'
import { PackSection } from '../PackRow.tsx'
import pack from '../pack.module.css'
import css from './importPreview.module.css'

export function ImportVersions(props: {
  t: T
  preview: PackImportPreview
  plan: ImportPlanView
  pick: PackVersionPick
  onPick(pick: PackVersionPick): void
}): React.JSX.Element {
  const { t, preview, plan } = props
  const [expanded, setExpanded] = useState(false)
  const { rows, rest } = versionRows(preview, plan, expanded)
  const listed = rows.filter((row) => row.shown)
  const first = listed[0]?.n
  const last = rest === null ? listed.at(-1)?.n : undefined
  const total = preview.versions.length
  const newest = currentIsNewest(preview)
  const meta = t('pack.meta')
    .replace('{format}', String(preview.format))
    .replace('{plugin}', preview.plugin || '?')
    .replace('{time}', shortTime(preview.exportedAt))
  return (
    <PackSection
      flat
      title={t('pack.versionsIn')}
      note={`${t('pack.versionCount').replace('{n}', String(total))} · ${meta}`}
      end={
        total > 1 ? (
          <Segmented<PackVersionPick>
            label={t('pack.pick.label')}
            value={props.pick}
            fit
            small
            testId="wl-pack-versions-pick"
            options={[
              newest
                ? { value: 'latest', label: t('pack.pick.latest') }
                : {
                    value: 'latest',
                    label: t('pack.pick.current'),
                    tip: t('pack.pick.currentTip').replace('{n}', String(preview.current)),
                  },
              { value: 'all', label: t('pack.pick.all') },
            ]}
            onChange={props.onPick}
          />
        ) : undefined
      }
      testId="wl-pack-versions"
    >
      <div className={css.timeline} role="list">
        {rows.map((version) => (
          <Presence key={version.n} show={version.shown}>
            <div
              className={css.tick}
              role="listitem"
              data-first={version.n === first}
              data-last={version.n === last}
              data-current={version.current}
              data-skipped={version.skipped}
              data-testid="wl-pack-version"
            >
              <span className={css.tickDot} />
              <span className={css.tickHead}>
                <span className={css.tickN}>v{version.n}</span>
                <span className={css.tickNote}>
                  {version.note === '' ? t('ver.noNote') : version.note}
                </span>
                {version.current && (
                  <span className={hub.tag} data-wl-tip={t('pack.contentIs')}>
                    {t('ver.current')}
                  </span>
                )}
                {version.skipped && (
                  <span className={hub.tag} data-tone="plain">
                    {t('pack.skippedTag')}
                  </span>
                )}
              </span>
              <span className={css.tickMeta}>
                {`${shortTime(version.createdAt)} · ${t('ver.steps').replace('{n}', String(version.nodeCount))}`}
              </span>
            </div>
          </Presence>
        ))}
        <Presence show={rest !== null}>
          {rest !== null && (
            <div className={css.tick} role="listitem" data-more="true" data-last="true">
              <span className={css.tickDot} />
              <button
                type="button"
                className={pack.sectionLink}
                data-testid="wl-pack-versions-more"
                onClick={() => setExpanded(true)}
              >
                {t('pack.rest').replace('{n}', String(rest.count))}
                {rest.skipped > 0 && t('pack.restSkipped').replace('{n}', String(rest.skipped))}
              </button>
            </div>
          )}
        </Presence>
      </div>
      <Presence show={plan.left > 0}>
        {plan.left > 0 && (
          <p className={css.left} data-testid="wl-pack-versions-left">
            {t('pack.left').replace('{n}', String(plan.left))}
          </p>
        )}
      </Presence>
    </PackSection>
  )
}
