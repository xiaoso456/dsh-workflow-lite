/**
 * dsh-workflow-lite — 步骤卡：标题、提示词摘要、运行状态小标、记忆开关、「微停」的暂停图标、执行者圆标与各个连接点。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/canvas/cards/StepCard
 */

import { Handle, type NodeProps, Position } from '@xyflow/react'
import { memo, useRef } from 'react'
import type { ResourceRole } from '../../../../shared/resources.ts'
import type { NodePorts, PortBindings } from '../../../../shared/types.ts'
import { STEP_SPOTS } from '../../../model/route.ts'
import face from '../../faces/card.module.css'
import { RunChip } from '../../faces/RunChip.tsx'
import { cx } from '../../kit/cx.ts'
import { Icon } from '../../kit/Icon.tsx'
import { StepMark } from '../../kit/StepMark.tsx'
import { FadeRing } from '../../motion/marks.tsx'
import shared from '../canvas.module.css'
import { useHandlesMeasured } from '../hooks/useHandlesMeasured.ts'
import type { StepData, StepFlowNode } from '../types.ts'
import { spotVar } from './BusHandles.tsx'
import css from './stepCard.module.css'

/** 卡片描边是哪一层：运行中 / 失败 / 等待优先，其次是悬停资源时的读写角色。 */
function ringOf(data: StepData): string | undefined {
  const status = data.run?.status
  if (status === 'running' || status === 'failed' || status === 'waiting') return status
  return data.role ?? undefined
}

/**
 * 开了「微停」的步骤挂在右沿的暂停图标：实心圆里两根竖条，圆心和标题行齐平，出口点在它正下方。
 * 只是标志、不能点；竖条落在整像素上（3 宽、中间空 2），两根才一样粗。
 * 每张步骤卡都挂着，开关只翻 `data-on`，出现、消失走 CSS 过渡：挂上、卸掉元素在这个页面里是整页重算样式，
 * 而且卸掉了就没有退场可放。`tip` 是 `null` 就是关着（藏起来、读屏不念、没有悬停提示）。
 */
function PauseMark(props: { tip: string | null }): React.JSX.Element {
  const { tip } = props
  return (
    <span
      className={css.pauseMark}
      data-on={tip !== null}
      {...(tip !== null
        ? { role: 'img', 'aria-label': tip, 'data-wl-tip': tip }
        : { 'aria-hidden': true })}
      data-testid="wl-step-pause"
    >
      <svg viewBox="0 0 20 20" aria-hidden="true">
        <circle className={css.pauseDisc} cx={10} cy={10} r={10} />
        <rect className={css.pauseBar} x={6} y={5.5} width={3} height={9} rx={1} />
        <rect className={css.pauseBar} x={11} y={5.5} width={3} height={9} rx={1} />
      </svg>
    </span>
  )
}

/**
 * 指定了执行者（预设、模型、思考强度）的步骤挂在上沿右边的圆标：和触发卡片的闪电圆标同一种，薄荷底、机器人图标。
 * 只是标志、不能点，悬停看设了什么；执行方式不派执行者时换灰。
 * 和暂停图标一样每张卡都挂着，开关只翻 `data-on`（不插拔元素）；`tip` 是 `null` 就是没指定。
 */
function ExecutorMark(props: { tip: string | null; idle: boolean }): React.JSX.Element {
  const { tip } = props
  return (
    <span
      className={css.executorMark}
      data-on={tip !== null}
      data-idle={props.idle || undefined}
      {...(tip !== null
        ? { role: 'img', 'aria-label': tip, 'data-wl-tip': tip }
        : { 'aria-hidden': true })}
      data-testid="wl-step-executor"
    >
      <Icon name="bot" size={12} />
    </span>
  )
}

export interface StepCardPortsProps {
  ports?: NodePorts
  bindings?: PortBindings
}

/**
 * 步骤卡片上的端口区块（画布节点内紧凑展示）。
 * 声明了 ports 的步骤在摘要下方展示输入/输出端口（名称、类型、必填标记、具名绑定来源）；
 * 未声明 ports 或端口清单为空的老节点返回 null，不渲染任何东西。
 */
export function StepCardPorts({ ports, bindings }: StepCardPortsProps): React.JSX.Element | null {
  if (!ports) return null
  const inputs = ports.inputs ?? []
  const outputs = ports.outputs ?? []
  if (inputs.length === 0 && outputs.length === 0) return null
  return (
    <div className={css.cardPorts} data-testid="wl-step-card-ports">
      {inputs.length > 0 && (
        <div className={css.portGroup}>
          <span className={css.portHeading}>输入</span>
          {inputs.map((port) => {
            const binding = bindings?.[port.name]
            return (
              <div
                key={`in-${port.name}`}
                className={css.portRow}
                data-testid="wl-card-port-in"
                title={port.description}
              >
                <span className={css.portName}>
                  <span>
                    {port.name}
                    {port.required && (
                      <span className={css.portReq} data-testid="wl-port-req" title="必填">
                        *
                      </span>
                    )}
                  </span>
                  {binding && (
                    <span
                      className={css.portBound}
                      data-testid="wl-port-bound"
                      title={`来自 ${binding.node}.${binding.port}`}
                    >
                      {`← ${binding.node}.${binding.port}`}
                    </span>
                  )}
                </span>
                <span className={css.portType} data-testid="wl-port-type">
                  {port.type}
                </span>
              </div>
            )
          })}
        </div>
      )}
      {outputs.length > 0 && (
        <div className={cx(css.portGroup, inputs.length > 0 && css.portGroupOut)}>
          <span className={css.portHeading}>输出</span>
          {outputs.map((port) => (
            <div
              key={`out-${port.name}`}
              className={css.portRow}
              data-testid="wl-card-port-out"
              title={port.description}
            >
              <span className={css.portName}>
                {port.name}
                {port.required && (
                  <span className={css.portReq} data-testid="wl-port-req" title="必填">
                    *
                  </span>
                )}
              </span>
              <span className={css.portType} data-testid="wl-port-type">
                {port.type}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

export const StepCard = memo(function StepCard(props: NodeProps<StepFlowNode>): React.JSX.Element {
  const { data, id, selected } = props
  const measured = useHandlesMeasured(id)
  const lastRole = useRef<{ role: ResourceRole; text: string } | null>(null)
  if (data.role !== null) lastRole.current = { role: data.role, text: data.roleText }
  const shownRole = data.role ?? lastRole.current?.role
  const shownRoleText = data.role !== null ? data.roleText : (lastRole.current?.text ?? '\u00A0')
  return (
    <div
      className={cx(shared.card, face.card, selected && shared.cardSelected)}
      data-selected={selected}
      data-measured={measured}
      data-tone={data.tone}
      data-dim={data.dim}
      data-role={data.role ?? undefined}
      data-run={data.run?.status}
      data-mark={data.run?.mark}
      data-testid="wl-step"
      data-wl-tip={data.note === '' ? undefined : data.note}
    >
      {data.run !== null && (
        <RunChip
          status={data.run.status}
          label={data.run.label}
          round={data.run.round > 1 ? data.run.roundText : undefined}
          edited={data.run.edited}
          place="edge"
          className="nodrag"
          testId="wl-run-chip"
          onOpen={(anchor) => data.onRunStatus(id, anchor)}
        />
      )}
      {data.role === null && data.run?.mark !== undefined && (
        <span className={css.markTag} data-mark={data.run.mark} data-testid="wl-run-mark">
          <Icon name={data.run.mark === 'last' ? 'pin' : 'arrowRight'} size={11} />
          {data.run.markText}
        </span>
      )}
      {/* 卡片的描边（运行态 / 角色）和执行位置的外圈：常驻单层，不插拔 DOM。 */}
      <FadeRing ring={ringOf(data)} className={face.ring} />
      <FadeRing ring={data.run?.mark} className={face.markRing} />
      {/* 悬停资源卡时的读写角色标：同 PauseMark / ExecutorMark 常驻卡片内，只翻 data-on，不插拔 DOM。 */}
      <span
        className={css.roleTag}
        data-on={data.role !== null}
        data-role={shownRole}
        data-testid={data.role !== null ? 'wl-step-role' : undefined}
        aria-hidden={data.role === null || undefined}
      >
        {shownRoleText}
      </span>
      <Handle
        id="in"
        type="target"
        position={Position.Left}
        className={cx(shared.handle, shared.hStepIn)}
      />
      <div className={face.head}>
        <StepMark look={data.look} />
        <span className={face.title}>{data.title}</span>
        {data.tone !== 'ok' && (
          <span className={shared.cardFlag} data-tone={data.tone}>
            <Icon name="alert" size={13} />
          </span>
        )}
        {/* 记忆开关：开着时一直亮着，关着时悬停卡片才露出来。点一下开 / 关（关掉不删文件）。 */}
        {data.onMemory !== null ? (
          <button
            type="button"
            className={cx(shared.memToggle, 'nodrag')}
            data-on={data.memory}
            data-wl-tip={data.memoryText}
            aria-label={data.memoryText}
            aria-pressed={data.memory}
            data-testid="wl-step-memory"
            onClick={(event) => {
              event.stopPropagation()
              data.onMemory?.(id, event.currentTarget)
            }}
          >
            <Icon name="memory" size={14} />
          </button>
        ) : (
          data.memory && (
            <span className={shared.memToggle} data-on="true" aria-hidden="true">
              <Icon name="memory" size={14} />
            </span>
          )
        )}
      </div>
      {data.excerpt === '' ? (
        <p className={cx(face.body, css.cardBodyEmpty)}>{data.noPromptText}</p>
      ) : (
        <p className={face.body}>{data.excerpt}</p>
      )}
      <StepCardPorts ports={data.ports} bindings={data.bindings} />
      <PauseMark tip={data.pause} />
      <ExecutorMark tip={data.executor} idle={data.executorIdle} />
      <Handle
        id="out"
        type="source"
        position={Position.Right}
        className={cx(shared.handle, shared.handleOut, shared.handleSource)}
        data-wl-tip={data.addText}
        onClick={(event) => data.onAdd(id, event.currentTarget)}
      />
      {/* 底边偏左的方点（文件树的树干）：拖到文件卡上 = 写它；拖到空白处 = 就地新建一个产出文件。
          其余读写点平时不露，有线挂上才显示（线挂在哪个点上见 model/route.ts）。 */}
      <Handle
        id="file"
        type="source"
        position={Position.Bottom}
        className={cx(shared.handle, shared.handleOut, shared.handleFile, shared.spotted)}
        style={spotVar(STEP_SPOTS.file)}
        data-used={data.used.includes('file')}
        data-wl-tip={data.fileText}
      />
      <Handle
        id="fileUp"
        type="source"
        position={Position.Top}
        className={cx(
          shared.handle,
          shared.handleOut,
          shared.handleFileUp,
          shared.handleAux,
          shared.spotted,
        )}
        style={spotVar(STEP_SPOTS.fileUp)}
        data-used={data.used.includes('fileUp')}
      />
      <Handle
        id="read"
        type="target"
        position={Position.Bottom}
        className={cx(shared.handle, shared.hRead, shared.handleAux, shared.spotted)}
        style={spotVar(STEP_SPOTS.read)}
        data-used={data.used.includes('read')}
      />
      <Handle
        id="readTop"
        type="target"
        position={Position.Top}
        className={cx(shared.handle, shared.hReadTop, shared.handleAux, shared.spotted)}
        style={spotVar(STEP_SPOTS.readTop)}
        data-used={data.used.includes('readTop')}
      />
    </div>
  )
})
