/**
 * dsh-workflow-lite — 一步的运行状态叫什么、用什么图标：卡片上的状态小标、状态菜单、面板、展示画布都用这一套。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/faces/runFace
 */

import type { NodeStatus } from '../../../shared/runState.ts'
import type { LocaleKey } from '../../i18n.ts'
import type { IconName } from '../kit/Icon.tsx'

export const RUN_TEXT: Record<NodeStatus, LocaleKey> = {
  pending: 'run.status.pending',
  running: 'run.status.running',
  waiting: 'run.status.waiting',
  done: 'run.status.done',
  failed: 'run.status.failed',
  skipped: 'run.status.skipped',
}

export const RUN_ICON: Record<NodeStatus, IconName> = {
  pending: 'clock',
  running: 'play',
  waiting: 'hourglass',
  done: 'check',
  failed: 'alert',
  skipped: 'skip',
}
