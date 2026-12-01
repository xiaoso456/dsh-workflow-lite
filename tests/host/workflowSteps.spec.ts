/**
 * `workflowSteps`：解析 `workflow.md` 的步骤，从会话事件里找 `--step`，以及三层降级。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  parseWorkflowSteps,
  readCurrentStep,
  readTriggeredSteps,
  readWorkflowSteps,
  type SessionQueryLike,
  stepFromText,
} from '../../src/host/workflowSteps.ts'

describe('parseWorkflowSteps', () => {
  const markdown = [
    '# 工作流',
    '#### 1.0 Create task `[required · once]`',
    '#### 1.1 Requirement exploration `[required · repeatable]`',
    '#### 1.2 研究 [optional]',
    '### 2. 阶段标题不是步骤',
    '#### 2.1 Implement',
    '#### 2.1 重复的编号只取第一次',
    '#### 3.1   ',
    '#### 3.2 Debug retrospective [on demand]',
  ].join('\n')

  it('解析 `#### N.N 标题`，去掉方括号标记', () => {
    expect(parseWorkflowSteps(markdown)).toEqual([
      { id: '1.0', title: 'Create task' },
      { id: '1.1', title: 'Requirement exploration' },
      { id: '1.2', title: '研究' },
      { id: '2.1', title: 'Implement' },
      { id: '3.2', title: 'Debug retrospective' },
    ])
  })

  it('没有步骤时回空数组', () => {
    expect(parseWorkflowSteps('')).toEqual([])
    expect(parseWorkflowSteps('#### 1 没有小数点')).toEqual([])
    expect(parseWorkflowSteps('### 1.1 不是四级标题')).toEqual([])
  })

  it('读 `<repo>/.specrune/workflow.md`；读不到回空数组', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wl-steps-'))
    try {
      await mkdir(join(root, '.specrune'), { recursive: true })
      await writeFile(join(root, '.specrune', 'workflow.md'), '#### 1.1 读文件\n')
      expect(await readWorkflowSteps(root)).toEqual([{ id: '1.1', title: '读文件' }])
      expect(await readWorkflowSteps(join(root, 'missing'))).toEqual([])
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('stepFromText', () => {
  it('同时要求 `specrune context` 与 `--mode phase`', () => {
    expect(stepFromText('specrune context --mode phase --step 2.1')).toBe('2.1')
    expect(stepFromText('specrune context --mode phase --step 2')).toBe('2')
    expect(stepFromText('cd repo && specrune context --mode phase --step 1.3')).toBe('1.3')
  })

  it('误匹配不中：echo、缺 --mode phase、缺 --step', () => {
    expect(stepFromText('echo "--step 2.1"')).toBeNull()
    expect(stepFromText('specrune context --step 2.1')).toBeNull()
    expect(stepFromText('specrune context --mode phase')).toBeNull()
    expect(stepFromText('other context --mode phase --step 2.1')).toBeNull()
    expect(stepFromText('specrune context --mode full --step 2.1')).toBeNull()
  })
})

describe('readCurrentStep', () => {
  const query = (events: unknown[]): SessionQueryLike => ({
    readSession: async () => events,
  })

  it('从后往前找最后一次 `tool/call` 的 `--step`', async () => {
    const events = [
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune context --mode phase --step 1.1"}' },
      },
      { type: 'assistant/message', data: {} },
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune context --mode phase --step 2.2"}' },
      },
      { type: 'tool/result', data: {} },
    ]
    expect(await readCurrentStep(query(events), 'session-a')).toBe('2.2')
  })

  it('arguments 是对象时也能读', async () => {
    const events = [
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: { command: 'specrune context --mode phase --step 1.4' } },
      },
    ]
    expect(await readCurrentStep(query(events), 'session-a')).toBe('1.4')
  })

  it('没有匹配的事件回 null（调用方退回 phase 级）', async () => {
    expect(
      await readCurrentStep(
        query([{ type: 'tool/call', data: { name: 'bash', arguments: '{"command":"ls"}' } }]),
        's',
      ),
    ).toBeNull()
    expect(await readCurrentStep(query([]), 's')).toBeNull()
    expect(await readCurrentStep(query([{ type: 'other' }]), 's')).toBeNull()
  })

  it('以最近一次 task start 为边界：不把上一个任务的 --step 标过来（R1-2）', async () => {
    const events: unknown[] = [
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune task start 12-01-old"}' },
      },
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune context --mode phase --step 2.1"}' },
      },
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune task start 12-01-new"}' },
      },
    ]
    // 新任务还没有 step：边界之后没有 step → null（不返回旧任务的 2.1）
    expect(await readCurrentStep(query(events), 's')).toBeNull()
    // 新任务随后有了 step → 1.1
    events.push({
      type: 'tool/call',
      data: { name: 'bash', arguments: '{"command":"specrune context --mode phase --step 1.1"}' },
    })
    expect(await readCurrentStep(query(events), 's')).toBe('1.1')
    // 没有任何 task start 的历史：最后一条 step 就是当前步骤
    expect(
      await readCurrentStep(
        query([
          {
            type: 'tool/call',
            data: {
              name: 'bash',
              arguments: '{"command":"specrune context --mode phase --step 2.1"}',
            },
          },
        ]),
        's',
      ),
    ).toBe('2.1')
  })

  it('裸名 task start 也算边界：`specrune-workflow-bridge` 对目录 `12-01-specrune-workflow-bridge`（R1-2 reopened）', async () => {
    const events: unknown[] = [
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune task start 12-01-specrune-workflow-bridge"}',
        },
      },
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune context --mode phase --step 2.3"}' },
      },
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune task start specrune-workflow-bridge"}',
        },
      },
    ]
    // 裸名（无 12-01- 前缀）也是任务切换：旧任务的 2.3 不串进来
    expect(await readCurrentStep(query(events), 's')).toBeNull()
    events.push({
      type: 'tool/call',
      data: { name: 'bash', arguments: '{"command":"specrune context --mode phase --step 1.1"}' },
    })
    expect(await readCurrentStep(query(events), 's')).toBe('1.1')
  })

  it('readSession 返回 SessionLogSnapshot（{ events }）时也能解析（R5-1）', async () => {
    const snapshot = {
      session: { id: 'session-a' },
      inheritedEventCount: 0,
      events: [
        {
          type: 'tool/call',
          data: {
            name: 'bash',
            arguments: '{"command":"specrune context --mode phase --step 1.2"}',
          },
        },
      ],
    }
    const snapshotQuery: SessionQueryLike = { readSession: async () => snapshot }
    expect(await readCurrentStep(snapshotQuery, 's')).toBe('1.2')
  })

  it('消息类工具里的 --step / task start 不误判（R5-1）', async () => {
    const events = [
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune context --mode phase --step 2.1"}',
        },
      },
      {
        type: 'tool/call',
        data: {
          name: 'send_message',
          arguments: '{"message":"请按 specrune task start 与 --step 2.3 处理"}',
        },
      },
      {
        type: 'tool/call',
        data: {
          name: 'subagent',
          arguments: '{"prompt":"specrune task start specrune-workflow-bridge; --step 1.1"}',
        },
      },
      {
        type: 'tool/call',
        data: {
          // 非命令工具即使参数里有 command 字段也不认（工具名过滤是第二道保险）。
          name: 'send_message',
          arguments: '{"command":"specrune context --mode phase --step 9.9"}',
        },
      },
    ]
    // 消息里的 task start 不是边界、消息里的 step 不是步骤 → 仍是 2.1
    expect(await readCurrentStep(query(events), 's')).toBe('2.1')
    // 只有消息类工具：没有边界、没有 step → null
    expect(await readCurrentStep(query(events.slice(1)), 's')).toBeNull()
    // 命令类工具都认：shell / exec
    expect(
      await readCurrentStep(
        query([
          {
            type: 'tool/call',
            data: {
              name: 'shell',
              arguments: '{"command":"specrune context --mode phase --step 3.2"}',
            },
          },
        ]),
        's',
      ),
    ).toBe('3.2')
  })

  it('task create 边界：激活窗口（--step 1.4 在 task start 之前）仍读到最后一次 --step（R3-1）', async () => {
    const events = [
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune task create --title 演示任务"}',
        },
      },
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune context --mode phase --step 1.1"}',
        },
      },
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune context --mode phase --step 1.3"}',
        },
      },
      {
        type: 'tool/call',
        data: {
          name: 'bash',
          arguments: '{"command":"specrune context --mode phase --step 1.4"}',
        },
      },
      {
        type: 'tool/call',
        data: { name: 'bash', arguments: '{"command":"specrune task start 12-01-demo"}' },
      },
    ]
    // task start 之后没有下一个 --step：不能返回 null（否则高亮退回已触发子集的第一项）。
    expect(await readCurrentStep(query(events), 's')).toBe('1.4')
  })

  it('服务不在 / 会话不在 / 读失败都回 null，不抛', async () => {
    expect(await readCurrentStep(undefined, 's')).toBeNull()
    expect(await readCurrentStep(query([]), undefined)).toBeNull()
    const broken: SessionQueryLike = {
      readSession: async () => {
        throw new Error('会话不在')
      },
    }
    expect(await readCurrentStep(broken, 's')).toBeNull()
    const notArray: SessionQueryLike = { readSession: async () => undefined }
    expect(await readCurrentStep(notArray, 's')).toBeNull()
  })
})

describe('readTriggeredSteps', () => {
  const query = (events: unknown[]): SessionQueryLike => ({
    readSession: async () => events,
  })

  const call = (command: string, name = 'bash', time?: number): unknown => ({
    type: 'tool/call',
    ...(time === undefined ? {} : { time }),
    data: { name, arguments: JSON.stringify({ command }) },
  })

  /** 带时间戳的 `--step` 调用（子代理的任务归属按事件 `time` 判，见 R1-1）。 */
  const stepCall = (step: string, time: number): unknown =>
    call(`specrune context --mode phase --step ${step}`, 'bash', time)

  it('收集全部已触发的步骤：去重、按发生顺序', async () => {
    const events = [
      call('specrune context --mode phase --step 1.1'),
      { type: 'tool/result', data: {} },
      call('specrune context --mode phase --step 1.3'),
      call('specrune context --mode phase --step 1.1'),
      call('specrune context --mode phase --step 2.1'),
      call('specrune context --mode phase --step 2.1'),
    ]
    expect(await readTriggeredSteps(query(events), 's')).toEqual(['1.1', '1.3', '2.1'])
  })

  it('真实顺序：task create → 1.1 → 1.3 → task start → 1.4 → 2.1，四步都在（R1-1）', async () => {
    const events = [
      call('specrune task create --title 演示任务'),
      call('specrune context --mode phase --step 1.1'),
      call('specrune context --mode phase --step 1.3'),
      call('specrune task start 12-01-demo'),
      call('specrune context --mode phase --step 1.4'),
      call('specrune context --mode phase --step 2.1'),
    ]
    // 1.4 的 task start 晚于 1.1/1.3：不能把边界放在它上面。
    expect(await readTriggeredSteps(query(events), 's')).toEqual(['1.1', '1.3', '1.4', '2.1'])
  })

  it('以最近一次 task create 为边界：旧任务的步骤不算', async () => {
    const events = [
      call('specrune task create --title 旧任务'),
      call('specrune context --mode phase --step 2.3'),
      call('specrune task create --title 新任务'),
      call('specrune context --mode phase --step 1.1'),
      call('specrune context --mode phase --step 2.1'),
    ]
    expect(await readTriggeredSteps(query(events), 's')).toEqual(['1.1', '2.1'])
    // 边界之后没有 step：空数组（派生图按阶段回退）。
    expect(
      await readTriggeredSteps(
        query([
          call('specrune context --mode phase --step 2.3'),
          call('specrune task create --title 新任务'),
        ]),
        's',
      ),
    ).toEqual([])
  })

  it('没有 task create 时退回最近一次 task start（恢复已有任务）', async () => {
    const events = [
      call('specrune context --mode phase --step 2.3'),
      call('specrune task start 12-01-old'),
      call('specrune context --mode phase --step 1.1'),
    ]
    expect(await readTriggeredSteps(query(events), 's')).toEqual(['1.1'])
  })

  it('消息类工具里的完整 specrune 命令不误判（工具过滤的独立防线）', async () => {
    const events = [
      call('specrune context --mode phase --step 2.1'),
      // 消息类工具携带完整命令：去掉工具过滤时这条会让用例变红。
      call('specrune context --mode phase --step 9.9', 'send_message'),
      call('specrune context --mode phase --step 8.8', 'subagent'),
      call('请按 --step 2.3 处理', 'send_message'),
      call('specrune context --step 1.2'),
      call('echo "--step 1.4"'),
      { type: 'tool/call', data: { name: 'bash', arguments: '{"command":"ls"}' } },
    ]
    expect(await readTriggeredSteps(query(events), 's')).toEqual(['2.1'])
  })

  it('SessionLogSnapshot（{ events }）也能读；读不到回空数组，不抛', async () => {
    const snapshot = {
      session: { id: 'session-a' },
      inheritedEventCount: 0,
      events: [call('specrune context --mode phase --step 1.2')],
    }
    expect(await readTriggeredSteps({ readSession: async () => snapshot }, 's')).toEqual(['1.2'])
    expect(await readTriggeredSteps(undefined, 's')).toEqual([])
    expect(await readTriggeredSteps(query([]), undefined)).toEqual([])
    const broken: SessionQueryLike = {
      readSession: async () => {
        throw new Error('会话不在')
      },
    }
    expect(await readTriggeredSteps(broken, 's')).toEqual([])
    expect(await readTriggeredSteps({ readSession: async () => undefined }, 's')).toEqual([])
  })

  /** 血缘节点（`SessionLineageNode`）：`{ session: { header: { id } }, descendants }`。 */
  const node = (id: string, descendants: unknown[] = [], createdAt?: number): unknown => ({
    session: { header: createdAt === undefined ? { id } : { id, createdAt } },
    descendants,
  })

  /** 会话 → 它的事件；没给这个会话的 `readSession` 会抛（模拟会话读不到）。 */
  const traced = (
    sessions: Record<string, unknown[]>,
    descendants: unknown[],
    options: { traceError?: boolean } = {},
  ): SessionQueryLike => ({
    readSession: async (id) => {
      const events = sessions[id]
      if (events === undefined) throw new Error('会话不在')
      return events
    },
    traceSession: async () => {
      if (options.traceError === true) throw new Error('血缘成环')
      return { descendants }
    },
  })

  it('子代理会话的 --step 并进主会话：取并集、去重', async () => {
    const query = traced(
      {
        'session-a': [
          call('specrune task create --title 演示任务'),
          call('specrune context --mode phase --step 1.1'),
        ],
        'session-child': [
          call('specrune context --mode phase --step 1.1'),
          call('specrune context --mode phase --step 2.1'),
        ],
      },
      [node('session-child')],
    )
    expect(await readTriggeredSteps(query, 'session-a')).toEqual(['1.1', '2.1'])
  })

  it('主会话一步都没跑：子代理跑的步骤也画得出来（验收 5）', async () => {
    const query = traced(
      {
        'session-a': [
          call('specrune task create --title 演示任务'),
          call('specrune task start 12-01-demo'),
        ],
        'session-child': [call('specrune context --mode phase --step 2.1')],
      },
      [node('session-child')],
    )
    expect(await readTriggeredSteps(query, 'session-a')).toEqual(['2.1'])
  })

  it('子代理再派子代理：整棵 descendants 树都聚合', async () => {
    const query = traced(
      {
        'session-a': [call('specrune task create --title 演示任务')],
        'session-child': [call('specrune context --mode phase --step 2.1')],
        'session-grandchild': [call('specrune context --mode phase --step 2.2')],
      },
      [node('session-child', [node('session-grandchild')])],
    )
    expect(await readTriggeredSteps(query, 'session-a')).toEqual(['2.1', '2.2'])
  })

  it('子会话读不到：跳过它，主会话的步骤照常', async () => {
    const query = traced(
      {
        'session-a': [
          call('specrune task create --title 演示任务'),
          call('specrune context --mode phase --step 1.1'),
        ],
      },
      [node('session-missing')],
    )
    expect(await readTriggeredSteps(query, 'session-a')).toEqual(['1.1'])
  })

  it('追踪失败 / 没有 traceSession / 节点形状不对：只读主会话，不抛', async () => {
    const sessions = {
      'session-a': [
        call('specrune task create --title 演示任务'),
        call('specrune context --mode phase --step 1.1'),
      ],
    }
    const withTrace = (traceSession: SessionQueryLike['traceSession']): SessionQueryLike => ({
      readSession: async () => sessions['session-a'],
      ...(traceSession === undefined ? {} : { traceSession }),
    })
    expect(
      await readTriggeredSteps(
        traced(sessions, [node('session-child')], { traceError: true }),
        'session-a',
      ),
    ).toEqual(['1.1'])
    // 旧适配器没有 traceSession：只读主会话。
    expect(await readTriggeredSteps(withTrace(undefined), 'session-a')).toEqual(['1.1'])
    // descendants 不是数组、节点没有会话 id、返回形状不对：都不影响主会话。
    expect(
      await readTriggeredSteps(
        withTrace(async () => ({ descendants: [{ session: {} }, null] })),
        'session-a',
      ),
    ).toEqual(['1.1'])
    expect(
      await readTriggeredSteps(
        withTrace(async () => undefined),
        'session-a',
      ),
    ).toEqual(['1.1'])
    expect(
      await readTriggeredSteps(
        withTrace(async () => ({ descendants: 'nope' })),
        'session-a',
      ),
    ).toEqual(['1.1'])
  })

  // 子代理没有自己的 `task create`：只有主会话最近一次任务命令的 `time` 能证明它的 `--step`
  // 属于本任务（R1-1）。`traceSession` 返回的是**有史以来**的全部 descendants，不按任务过滤。
  describe('子代理的任务归属（R1-1）', () => {
    it('主会话换了任务：旧子会话的 --step 不并入', async () => {
      const query = traced(
        {
          'session-a': [
            call('specrune task create --title 新任务', 'bash', 1000),
            stepCall('2.1', 1100),
          ],
          // 旧任务的子代理：跑过 2.3 / 1.4，都早于本任务起点。
          'session-old': [stepCall('2.3', 500), stepCall('1.4', 600)],
          // 本任务的子代理：建任务之后派出去，跑了 2.2。
          'session-new': [stepCall('2.2', 1200)],
        },
        [node('session-old', [], 500), node('session-new', [], 1050)],
      )
      expect(await readTriggeredSteps(query, 'session-a')).toEqual(['2.1', '2.2'])
    })

    it('创建时间挡不住时按事件时间判：旧任务的 --step 仍不并入', async () => {
      const query = traced(
        {
          'session-a': [
            call('specrune task create --title 新任务', 'bash', 1000),
            stepCall('2.1', 1100),
          ],
          // 同一个子会话里既有旧任务（500）也有本任务（1200）的 --step。
          'session-child': [stepCall('2.3', 500), stepCall('2.2', 1200)],
        },
        // 没有 createdAt：预过滤放行，交给事件时间。
        [node('session-child')],
      )
      expect(await readTriggeredSteps(query, 'session-a')).toEqual(['2.1', '2.2'])
    })

    it('子会话自己的 task create 更晚：只收它自己的边界之后', async () => {
      const query = traced(
        {
          'session-a': [call('specrune task create --title 新任务', 'bash', 1000)],
          'session-child': [
            stepCall('1.1', 1100),
            call('specrune task create --title 子任务', 'bash', 1200),
            stepCall('2.2', 1300),
          ],
        },
        [node('session-child', [], 1050)],
      )
      expect(await readTriggeredSteps(query, 'session-a')).toEqual(['2.2'])
    })

    it('子会话自己的 task create 更早：仍按本任务起点过滤', async () => {
      const query = traced(
        {
          'session-a': [call('specrune task create --title 新任务', 'bash', 1000)],
          'session-child': [
            call('specrune task create --title 旧任务', 'bash', 500),
            stepCall('2.3', 600),
            stepCall('2.2', 1200),
          ],
        },
        // 没有 createdAt：预过滤放行，验证事件级起点取 max(子会话边界, 本任务起点)。
        [node('session-child')],
      )
      expect(await readTriggeredSteps(query, 'session-a')).toEqual(['2.2'])
    })

    it('创建时间早于本任务起点的子会话：不读它的日志', async () => {
      const reads: string[] = []
      const query: SessionQueryLike = {
        readSession: async (id) => {
          reads.push(id)
          return id === 'session-a'
            ? [call('specrune task create --title 新任务', 'bash', 1000)]
            : []
        },
        traceSession: async () => ({
          descendants: [node('session-old', [], 500), node('session-new', [], 1500)],
        }),
      }
      expect(await readTriggeredSteps(query, 'session-a')).toEqual([])
      expect(reads).toEqual(['session-a', 'session-new'])
    })

    it('没有 time 的事件证明不了归属：不并入', async () => {
      const query = traced(
        {
          'session-a': [call('specrune task create --title 新任务', 'bash', 1000)],
          'session-child': [call('specrune context --mode phase --step 2.2')],
        },
        [node('session-child')],
      )
      expect(await readTriggeredSteps(query, 'session-a')).toEqual([])
    })
  })
})
