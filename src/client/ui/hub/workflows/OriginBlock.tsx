/**
 * dsh-workflow-lite — 「工作流」页右栏里这张工作流记住的来源：一张信息卡片（和「触发」「运行实例」页同一套
 * {@link InfoCard}），放在标题下面、版本列表上面。
 *
 * - 卡片标题：「来源 · 源清单里的一条 / 工作流包链接」，右上角状态签（已有最新版、有更新 vN、来源读不到、
 *   来源里没有这一条了、还没检查）；
 * - 一行一项：地址、当前用（哪一版，是不是来源的版本）、来源最新、上次检查（读不到时补一句原因）；
 * - 卡片底下一排按钮：有更新时主按钮「查看更新」（打开更新对话框），否则「检查更新」；「换地址」把地址那一行换成输入框
 *   （回车保存、Esc 取消），存下后检查一次；右边「解除关联」浮出确认卡；
 * - 读不到、来源撤下了这一条时，卡片下面一句「不影响本机使用」。
 *
 * 换了工作流还是这张卡片：字原地换，改到一半的收起来。
 * 检查、换地址、解除关联都在这里办完（记录在 {@link Origins} 里跟上），外面只管「查看更新」打开对话框。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/hub/workflows/OriginBlock
 */

import type { OriginView } from '../../../../shared/wire/remote.ts'
import type { Origins } from '../../../app/useOrigins.ts'
import { useOwnState } from '../../../app/useOwnState.ts'
import type { LocaleKey, T } from '../../../i18n.ts'
import { canSuggestMirror } from '../../../model/mirror.ts'
import { addressText } from '../../../model/sources.ts'
import { shortTime } from '../../../model/time.ts'
import { errorMessage, type WorkflowLiteRpc } from '../../../rpc.ts'
import { Callout } from '../../kit/Callout.tsx'
import { useConfirm } from '../../kit/Confirm.tsx'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import ui from '../../kit/ui.module.css'
import { SwapText } from '../../motion/swapText.tsx'
import hub from '../hub.module.css'
import { InfoCard, InfoRows } from '../pane/InfoCard.tsx'
import { MirrorHint } from '../remote/MirrorHint.tsx'
import { MirrorTag } from '../remote/MirrorTag.tsx'
import css from './originBlock.module.css'

/** 状态签的颜色（hub.tag 的 data-tone；不给是主色）。 */
const STATE_TONE: Record<OriginView['state'], string | undefined> = {
  latest: 'ok',
  update: undefined,
  broken: 'danger',
  gone: 'warn',
  unknown: 'plain',
}

const STATE: Record<OriginView['state'], LocaleKey> = {
  latest: 'org.state.latest',
  update: 'org.state.update',
  broken: 'org.state.broken',
  gone: 'org.state.gone',
  unknown: 'org.state.unknown',
}

export function OriginBlock(props: {
  t: T
  rpc: WorkflowLiteRpc
  origin: OriginView
  origins: Origins
  /** 「查看更新」。 */
  onView(): void
}): React.JSX.Element {
  const { t, rpc, origin, origins } = props
  const [editing, setEditing] = useOwnState<string | null>(origin.workflow, null)
  const [saving, setSaving] = useOwnState(origin.workflow, false)
  /** 换地址、解除关联没成的原因。 */
  const [problem, setProblem] = useOwnState<string | null>(origin.workflow, null)
  const unlink = useConfirm<HTMLButtonElement>()
  const checking = origins.checking === '*' || origins.checking === origin.workflow

  const save = async (): Promise<void> => {
    if (editing === null || editing.trim() === '') return
    setSaving(true)
    try {
      await rpc.call('remote/relink', { workflow: origin.workflow, url: editing.trim() })
      setProblem(null)
      setEditing(null)
      void origins.check(origin.workflow)
    } catch (caught) {
      setProblem(errorMessage(caught))
    } finally {
      setSaving(false)
    }
  }

  const remove = (): void => {
    rpc
      .call('remote/unlink', { workflow: origin.workflow })
      .then(origins.reload)
      .catch((caught: unknown) => setProblem(errorMessage(caught)))
  }

  const stateText = t(STATE[origin.state]).replace('{n}', String(origin.latest ?? ''))
  const current = origin.current
  const using =
    current === null
      ? t('org.usingUnsaved')
      : current.upstream === null
        ? t('org.usingLocal').replace('{n}', String(current.n))
        : t('org.usingUpstream')
            .replace('{n}', String(current.n))
            .replace('{m}', String(current.upstream))
  const broken = origin.state === 'broken' || origin.state === 'gone'
  const address =
    editing === null ? (
      <span>
        <span className={css.url} data-testid="wl-origin-url">
          <SwapText text={addressText(origin.url, t('src.made'))} />
        </span>
        {/* 空格而不是外边距隔开：地址占满一行时签折到下一行，行首的空格自然不占地方。 */}
        {!broken && origin.mirror !== undefined && ' '}
        {!broken && (
          <MirrorTag
            t={t}
            mirror={origin.mirror}
            className={css.mirror}
            testId="wl-origin-mirror-tag"
          />
        )}
      </span>
    ) : (
      <input
        className={cx(ui.input, css.input)}
        value={editing}
        placeholder={t('org.relinkPlaceholder')}
        aria-label={t('org.relink')}
        spellCheck={false}
        // biome-ignore lint/a11y/noAutofocus: 点了「换地址」就是要填
        autoFocus
        data-testid="wl-origin-relink-input"
        onChange={(event) => {
          setEditing(event.currentTarget.value)
          setProblem(null)
        }}
        onKeyDown={(event) => {
          if (event.key === 'Enter') void save()
          if (event.key === 'Escape') {
            event.stopPropagation()
            setEditing(null)
            setProblem(null)
          }
        }}
      />
    )
  const checked = (
    <span className={css.checked}>
      <SwapText
        text={origin.checkedAt === undefined ? t('org.never') : shortTime(origin.checkedAt)}
      />
      {broken && origin.error !== undefined && (
        <span className={css.reason} data-testid="wl-origin-reason">
          {origin.okAt === undefined
            ? origin.error
            : t('org.brokenDesc')
                .replace('{time}', shortTime(origin.okAt))
                .replace('{reason}', origin.error)}
        </span>
      )}
    </span>
  )
  return (
    <>
      <InfoCard
        t={t}
        icon="link"
        tint="var(--wl-c-teal)"
        title={`${t('org.title')} · ${
          origin.entry === undefined ? t('org.kindPackage') : t('org.kindEntry')
        }`}
        testId="wl-origin"
        action={
          <span
            className={hub.tag}
            data-tone={STATE_TONE[origin.state]}
            data-testid="wl-origin-state"
          >
            <SwapText text={stateText} />
          </span>
        }
      >
        <InfoRows
          rows={[
            [t('org.address'), address],
            [
              t('org.using'),
              <span key="using" data-testid="wl-origin-using">
                <SwapText text={using} />
              </span>,
            ],
            [
              t('org.latest'),
              <SwapText key="latest" text={origin.latest === null ? '—' : `v${origin.latest}`} />,
            ],
            [t('org.checked'), checked],
          ]}
        />
        {problem !== null && (
          <p className={css.problem} data-testid="wl-origin-relink-error">
            {problem}
          </p>
        )}
        <div className={css.foot}>
          {editing !== null ? (
            <>
              <button
                type="button"
                className={cx(ui.btn, ui.small, ui.primary)}
                disabled={saving || editing.trim() === ''}
                data-testid="wl-origin-relink-save"
                onClick={() => void save()}
              >
                {saving && <span className={hub.spinner} />}
                {t('org.relinkSave')}
              </button>
              <button
                type="button"
                className={cx(ui.btn, ui.small)}
                onClick={() => {
                  setEditing(null)
                  setProblem(null)
                }}
              >
                {t('common.cancel')}
              </button>
            </>
          ) : (
            <>
              {origin.state === 'update' ? (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small, ui.primary)}
                  data-testid="wl-origin-view"
                  onClick={props.onView}
                >
                  {t('org.view')}
                </button>
              ) : (
                <button
                  type="button"
                  className={cx(ui.btn, ui.small)}
                  disabled={checking}
                  data-testid="wl-origin-check"
                  onClick={() => void origins.check(origin.workflow)}
                >
                  {checking ? <span className={hub.spinner} /> : <Icon name="reload" size={13} />}
                  {checking ? t('org.checking') : t('org.check')}
                </button>
              )}
              <button
                type="button"
                className={cx(ui.btn, ui.small)}
                data-testid="wl-origin-relink"
                onClick={() => setEditing(addressText(origin.url, ''))}
              >
                <Icon name="pencil" size={13} />
                {t('org.relink')}
              </button>
              <span className={css.spacer} />
              <button
                ref={unlink.anchorRef}
                type="button"
                className={cx(ui.btn, ui.small)}
                aria-expanded={unlink.open}
                data-testid="wl-origin-unlink"
                onClick={unlink.toggle}
              >
                <Icon name="unlink" size={13} />
                {t('org.unlink')}
              </button>
              {unlink.render({
                t,
                title: t('org.unlinkTitle').replace('{name}', origin.workflow),
                desc: t('org.unlinkDesc'),
                confirmText: t('org.unlink'),
                testId: 'wl-origin-unlink-confirm',
                onConfirm: remove,
              })}
            </>
          )}
        </div>
      </InfoCard>
      {broken && (
        <Callout tone="warn" testId="wl-origin-note">
          {t('org.brokenNote')}
        </Callout>
      )}
      {origin.unreachable === true && canSuggestMirror(origin.url) && (
        <MirrorHint
          t={t}
          rpc={rpc}
          url={origin.url}
          testId="wl-origin-mirror"
          onRetry={async () => {
            await origins.check(origin.workflow)
          }}
        />
      )}
    </>
  )
}
