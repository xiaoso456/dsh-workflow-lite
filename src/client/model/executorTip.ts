/**
 * dsh-workflow-lite — 步骤卡上执行者标志的悬停提示：这一步派出去的执行者用哪个预设、哪个模型、哪档思考强度。
 *
 * 编辑画布上沿的圆标、展示画布上沿的小机器人共用。名字按清单写（预设、模型的显示名，档位按模型给的叫法）；
 * 清单还没读到（`null`）时写预设的内置叫法和模型 id。
 *
 * @module @xiaoso/dsh-workflow-lite/client/model/executorTip
 */

import { executorOf, hasExecutor } from '../../shared/executor.ts'
import type { NodeData } from '../../shared/types.ts'
import type { HostAgentsResponse } from '../../shared/wire/host.ts'
import type { T } from '../i18n.ts'
import { effortName, findModel, modelName, presetName } from './sessionChoice.ts'

/**
 * 几行文字（`\n` 分行）：「执行者」，再是设了的「预设：…」「模型：…」「思考强度：…」；
 * `idle`（这种执行方式下不生效）时末尾加一句。没设执行者回 `null`。
 */
export function executorTip(
  t: T,
  catalog: HostAgentsResponse | null,
  data: NodeData,
  idle: boolean,
): string | null {
  if (!hasExecutor(data)) return null
  const { preset, model } = executorOf(data)
  const line = (label: string, value: string): string =>
    t('node.executorLine').replace('{label}', label).replace('{value}', value)
  const lines = [t('node.executorTip')]
  if (preset !== undefined)
    lines.push(line(t('session.presetShort'), presetName(t, catalog, preset)))
  if (model !== undefined) {
    lines.push(line(t('session.model'), modelName(catalog, model)))
    if (model.effort !== undefined) {
      const level = effortName(findModel(catalog, model), model.effort)
      lines.push(line(t('session.effort'), level))
    }
  }
  if (idle) lines.push(t('ins.executorIdle'))
  return lines.join('\n')
}
