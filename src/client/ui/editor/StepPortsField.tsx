/**
 * dsh-workflow-lite — 属性面板里的「端口」区：展示步骤声明的输入 / 输出端口，
 * 并为每个输入端口编辑具名数据绑定（从哪个上游步骤的哪个输出端口取数）。
 *
 * 未声明 ports 或端口清单为空的老节点整块不渲染（返回 null），既有属性面板保持不变。
 *
 * @module @xiaoso/dsh-workflow-lite/client/ui/editor/StepPortsField
 */

import { portTypesCompatible } from '../../../shared/linkRules.ts'
import { idKey, isStep } from '../../../shared/model.ts'
import type {
  NodeData,
  NodePorts,
  PortBindings,
  PortSpec,
  StepNode,
  WorkflowDocument,
} from '../../../shared/types.ts'
import css from '../panel/panel.module.css'
import local from './stepPortsField.module.css'

/** 面板写回文档的动作（与 inspector 的 Edit 联合里的 patchNode 分支同形）。 */
export interface StepPortsEditAction {
  type: 'patchNode'
  id: string
  patch: Partial<NodeData>
  merge?: string
}

export interface StepPortsFieldProps {
  ports?: NodePorts
  node?: StepNode
  doc?: WorkflowDocument
  onEdit?(action: StepPortsEditAction): void
  /** 端口类型别名表（子类型 → 父类型），与连线校验 / checkPorts 用同一份。 */
  subtypes?: Record<string, string[]>
}

interface Candidate {
  nodeId: string
  nodeLabel: string | undefined
  portName: string
  type: string
}

/** 上游步骤的可选输出端口：类型必须与目标输入端口兼容（portTypesCompatible）。 */
function candidatesFor(
  node: StepNode,
  doc: WorkflowDocument,
  port: PortSpec,
  subtypes: Record<string, string[]> | undefined,
): Candidate[] {
  const out: Candidate[] = []
  for (const other of doc.nodes) {
    if (!isStep(other) || idKey(other.id) === idKey(node.id)) continue
    for (const outPort of other.data.ports?.outputs ?? []) {
      if (!portTypesCompatible(outPort.type, port.type, subtypes)) continue
      out.push({
        nodeId: other.id,
        nodeLabel: other.data.label,
        portName: outPort.name,
        type: outPort.type,
      })
    }
  }
  return out
}

/** 候选的下拉选项文案：上游步骤 (节点 id) / 端口名 (类型)；没有标题时只写节点 id。 */
function candidateText(c: Candidate): string {
  const node =
    c.nodeLabel === undefined || c.nodeLabel === '' ? c.nodeId : `${c.nodeLabel} (${c.nodeId})`
  return `${node} / ${c.portName} (${c.type})`
}

/** 绑定写回：去掉空对象，避免在文档里留下无意义的空 bindings。 */
function cleanBindings(
  next: Record<string, { node: string; port: string }>,
): PortBindings | undefined {
  return Object.keys(next).length === 0 ? undefined : next
}

export function StepPortsField(props: StepPortsFieldProps): React.JSX.Element | null {
  const { ports, node, doc, onEdit, subtypes } = props
  if (!ports) return null
  const inputs = ports.inputs ?? []
  const outputs = ports.outputs ?? []
  if (inputs.length === 0 && outputs.length === 0) return null
  const total = inputs.length + outputs.length
  const otherSteps =
    doc === undefined || node === undefined
      ? []
      : doc.nodes.filter((n): n is StepNode => isStep(n) && idKey(n.id) !== idKey(node.id))

  const bind = (port: PortSpec, value: string) => {
    if (node === undefined || onEdit === undefined) return
    const at = value.indexOf('::')
    if (at < 0) return
    const sourceNode = value.slice(0, at)
    const sourcePort = value.slice(at + 2)
    if (sourceNode === '' || sourcePort === '') return
    const next = {
      ...(node.data.bindings ?? {}),
      [port.name]: { node: sourceNode, port: sourcePort },
    }
    onEdit({ type: 'patchNode', id: node.id, patch: { bindings: next } })
  }

  const clear = (port: PortSpec) => {
    if (node === undefined || onEdit === undefined) return
    const next = { ...(node.data.bindings ?? {}) }
    delete next[port.name]
    onEdit({ type: 'patchNode', id: node.id, patch: { bindings: cleanBindings(next) } })
  }

  return (
    <section className={css.field} data-testid="wl-step-ports">
      <div className={css.label}>
        <span>端口</span>
        <span className={css.count}>{total}</span>
      </div>
      <div className={css.links}>
        {inputs.length > 0 && (
          <div className={local.group}>
            <p className={css.linkGroup}>输入</p>
            {inputs.map((port) => {
              const binding = node?.data.bindings?.[port.name]
              if (binding) {
                return (
                  <div
                    key={port.name}
                    className={local.row}
                    data-testid="wl-port-row-in"
                    title={port.description}
                  >
                    <div className={local.head}>
                      <span className={local.name}>
                        {port.name}
                        {port.required && (
                          <span className={local.req} data-testid="wl-port-req" title="必填">
                            *
                          </span>
                        )}
                      </span>
                      <span className={local.type} data-testid="wl-port-type">
                        {port.type}
                      </span>
                    </div>
                    <div className={local.boundRow}>
                      <span
                        className={local.boundSource}
                        data-testid="wl-port-bound-source"
                        title={`来自节点 ${binding.node} 的端口 ${binding.port}`}
                      >
                        {`← ${binding.node}/${binding.port}`}
                      </span>
                      {onEdit !== undefined && node !== undefined && (
                        <button
                          type="button"
                          className={local.clear}
                          data-testid="wl-clear-binding"
                          aria-label={`清除端口 ${port.name} 的绑定`}
                          onClick={() => clear(port)}
                        >
                          清除
                        </button>
                      )}
                    </div>
                  </div>
                )
              }
              const candidates =
                doc !== undefined && node !== undefined
                  ? candidatesFor(node, doc, port, subtypes)
                  : []
              const disableReason =
                doc === undefined || node === undefined
                  ? '无上下文'
                  : otherSteps.length === 0
                    ? '无可用源节点'
                    : candidates.length === 0
                      ? '无类型兼容的输出端口'
                      : null
              const disabled = candidates.length === 0 || onEdit === undefined || node === undefined
              return (
                <div
                  key={port.name}
                  className={local.row}
                  data-testid="wl-port-row-in"
                  title={port.description}
                >
                  <div className={local.head}>
                    <span className={local.name}>
                      {port.name}
                      {port.required && (
                        <span className={local.req} data-testid="wl-port-req" title="必填">
                          *
                        </span>
                      )}
                    </span>
                    <span className={local.type} data-testid="wl-port-type">
                      {port.type}
                    </span>
                  </div>
                  <div className={local.bindRow}>
                    {candidates.length > 0 && (
                      <select
                        className={local.select}
                        data-testid={`wl-bind-select-${port.name}`}
                        aria-label={`绑定输入端口 ${port.name}`}
                        disabled={disabled}
                        value=""
                        title="选择源端口"
                        onChange={(event) => {
                          const value = event.currentTarget.value
                          if (value !== '') bind(port, value)
                        }}
                      >
                        <option value="" disabled>
                          -- 选择源端口 --
                        </option>
                        {candidates.map((c) => (
                          <option
                            key={`${c.nodeId}::${c.portName}`}
                            value={`${c.nodeId}::${c.portName}`}
                          >
                            {candidateText(c)}
                          </option>
                        ))}
                      </select>
                    )}
                    {candidates.length === 0 && (
                      <>
                        <select
                          className={local.select}
                          data-testid={`wl-bind-select-${port.name}`}
                          aria-label={`绑定输入端口 ${port.name}`}
                          disabled
                          value=""
                          title={disableReason ?? undefined}
                        >
                          <option value="" disabled>
                            {disableReason ?? '-- 选择源端口 --'}
                          </option>
                        </select>
                        {disableReason !== null && (
                          <span className={local.reason} data-testid="wl-bind-disabled-reason">
                            {disableReason}
                          </span>
                        )}
                      </>
                    )}
                  </div>
                </div>
              )
            })}
          </div>
        )}
        {outputs.length > 0 && (
          <div className={local.group}>
            <p className={css.linkGroup} style={inputs.length > 0 ? { marginTop: 6 } : undefined}>
              输出
            </p>
            {outputs.map((port) => (
              <div
                key={port.name}
                className={local.row}
                data-testid="wl-port-row-out"
                title={port.description}
              >
                <div className={local.head}>
                  <span className={local.name}>
                    {port.name}
                    {port.required && (
                      <span className={local.req} data-testid="wl-port-req" title="必填">
                        *
                      </span>
                    )}
                  </span>
                  <span className={local.type} data-testid="wl-port-type">
                    {port.type}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
