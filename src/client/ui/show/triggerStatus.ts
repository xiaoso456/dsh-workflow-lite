/**
 * dsh-workflow-lite — 展示画布上一张触发卡的状态：卡片自己、顶带框上的各状态个数都按它算，口径一致。
 *
 * 模板视图有本机现场（`env`）；实例视图没有，回退为开关快照（开着 / 关着）。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/show/triggerStatus
 */

import type { TriggerNode } from '../../../shared/types.ts'
import type { T } from '../../i18n.ts'
import { sourceFace, type TriggerCardStatus, triggerCardStatus } from '../../model/triggerText.ts'
import type { TriggerEnv } from '../trigger/triggerEnv.ts'

export function showTriggerStatus(
  t: T,
  env: TriggerEnv | null,
  node: TriggerNode,
): TriggerCardStatus {
  return triggerCardStatus(t, sourceFace(node.data.source), env?.triggers.view(node.id), {
    hasEnv: env !== null,
    enabled: node.data.enabled === true,
  })
}
