/**
 * `workflowSteps`：解析 `workflow.md` 的步骤，从会话事件里找 `--step`，以及三层降级。
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  clearSessionCache,
  parseWorkflowSteps,
  readCurrentStep,
  readTriggeredSteps,
  readWorkflowSteps,
  runsCommand,
  type SessionQueryLike,
  SUBAGENT_WINDOW_MS,
  stepFromText,
  subagentActive,
  type TriggeredStep,
} from '../../src/host/workflowSteps.ts'

beforeEach(() => {
  clearSessionCache()
})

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

  it('写文档 / 引号里的完整命令不算执行过（段首判断）', () => {
    expect(
      stepFromText(`cat > notes.md <<'EOF'\nspecrune context --mode phase --step 2.1\nEOF`),
    ).toBeNull()
    expect(
      stepFromText(`python3 - <<PY\ncmd = "specrune context --mode phase --step 2.3"\nPY`),
    ).toBeNull()
    expect(stepFromText('echo "specrune context --mode phase --step 2.1"')).toBeNull()
    // 真的执行：命令段首（含 cd ... && 的第二段）。
    expect(stepFromText('cd repo && specrune context --mode phase --step 1.3')).toBe('1.3')
    expect(
      stepFromText('specrune task create --title x; specrune context --mode phase --step 2.1'),
    ).toBe('2.1')
  })
})

describe('readCurrentStep', () => {
  const query = (events: unknown[]): SessionQueryLike => {
    // 每个 query 是新事件集：清会话缓存，避免跨用例/跨调用串味。
    clearSessionCache()
    return { readSession: async () => events }
  }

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

  it('按被跟随任务定位边界：旧 create A + --step 1.1 + task start B（SR-2）', async () => {
    const command = (cmd: string): unknown => ({
      type: 'tool/call',
      data: { name: 'bash', arguments: JSON.stringify({ command: cmd }) },
    })
    const events = [
      command('specrune task create "旧任务" --slug old-task'),
      command('specrune context --mode phase --step 1.1'),
      command('specrune task start 12-01-new-task'),
    ]
    // 跟随 new-task：边界是它的 start，之后没有 --step → null（不返回 A 的 1.1，SR2-1）。
    expect(
      await readCurrentStep(query(events), 's', '/repo/.specrune/tasks/12-01-new-task'),
    ).toBeNull()
    // 跟随 old-task：边界是它的 create，1.1 返回。
    expect(await readCurrentStep(query(events), 's', '/repo/.specrune/tasks/12-01-old-task')).toBe(
      '1.1',
    )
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
  const query = (events: unknown[]): SessionQueryLike => {
    // 每个 query 是新事件集：清会话缓存，避免跨用例/跨调用串味。
    clearSessionCache()
    return { readSession: async () => events }
  }

  /** 期望值：主会话触发的步骤。 */
  const main = (...ids: string[]): TriggeredStep[] => ids.map((id) => ({ id, via: 'main' }))
  /** 期望值：子代理会话触发的步骤。 */
  const sub = (...ids: string[]): TriggeredStep[] => ids.map((id) => ({ id, via: 'subagent' }))
  /** 只比 id/via/signal（忽略事件时间 `at`，那是 P0-3 的内部字段）。 */
  const brief = (steps: TriggeredStep[]): unknown[] =>
    steps.map(({ id, via, signal }) => ({ id, via, ...(signal === true ? { signal: true } : {}) }))
  /** 期望值：命令类补充信号（不是 `--step`）。 */
  const sig = (...ids: string[]): TriggeredStep[] =>
    ids.map((id) => ({ id, via: 'main', signal: true }))
  /** 期望值：派发记录（子代理，不是 `--step`）。 */
  const delegated = (...ids: string[]): TriggeredStep[] =>
    ids.map((id) => ({ id, via: 'subagent', signal: true }))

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
    expect(await readTriggeredSteps(query(events), 's')).toEqual(main('1.1', '1.3', '2.1'))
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
    // task create → 1.0、task start → 1.4 是命令信号；1.4 随后真的跑了 `--step`，升级成显式进度。
    expect(await readTriggeredSteps(query(events), 's')).toEqual([
      ...sig('1.0'),
      ...main('1.1', '1.3', '1.4', '2.1'),
    ])
  })

  it('以最近一次 task create 为边界：旧任务的步骤不算', async () => {
    const events = [
      call('specrune task create --title 旧任务'),
      call('specrune context --mode phase --step 2.3'),
      call('specrune task create --title 新任务'),
      call('specrune context --mode phase --step 1.1'),
      call('specrune context --mode phase --step 2.1'),
    ]
    expect(await readTriggeredSteps(query(events), 's')).toEqual([
      ...sig('1.0'),
      ...main('1.1', '2.1'),
    ])
    // 边界之后没有 step：只有 task create 自己的 1.0 信号（派生图按阶段回退）。
    expect(
      await readTriggeredSteps(
        query([
          call('specrune context --mode phase --step 2.3'),
          call('specrune task create --title 新任务'),
        ]),
        's',
      ),
    ).toEqual(sig('1.0'))
  })

  it('没有 task create 时退回最近一次 task start（恢复已有任务）', async () => {
    const events = [
      call('specrune context --mode phase --step 2.3'),
      call('specrune task start 12-01-old'),
      call('specrune context --mode phase --step 1.1'),
    ]
    expect(await readTriggeredSteps(query(events), 's')).toEqual([...sig('1.4'), ...main('1.1')])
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
    expect(await readTriggeredSteps(query(events), 's')).toEqual(main('2.1'))
  })

  /** 派发工具调用：`data.name` 是工具名，arguments 是给子代理的 prompt。 */
  const dispatch = (tool: string): unknown => ({
    type: 'tool/call',
    data: { name: tool, arguments: JSON.stringify({ name: 'agent', prompt: '干活' }) },
  })

  describe('派发记录与命令信号', () => {
    it('派发 implement/check/research 分别补 2.1 / 2.2 / 1.2（via subagent）', async () => {
      const events = [
        call('specrune task create --title 演示任务'),
        dispatch('specrune_implement'),
        dispatch('specrune_check'),
        dispatch('specrune_research'),
      ]
      expect(await readTriggeredSteps(query(events), 's')).toEqual([
        ...sig('1.0'),
        ...delegated('2.1', '2.2', '1.2'),
      ])
    })

    it('审查之后再派 implement → 2.3（修复）；首次 implement 仍是 2.1', async () => {
      const events = [
        call('specrune task create --title 演示任务'),
        dispatch('specrune_implement'),
        dispatch('specrune_check'),
        dispatch('specrune_implement'),
      ]
      expect(await readTriggeredSteps(query(events), 's')).toEqual([
        ...sig('1.0'),
        ...delegated('2.1', '2.2', '2.3'),
      ])
    })

    it('边界之前的旧派发不并入', async () => {
      const events = [
        dispatch('specrune_check'),
        call('specrune task create --title 新任务'),
        dispatch('specrune_implement'),
      ]
      expect(await readTriggeredSteps(query(events), 's')).toEqual([
        ...sig('1.0'),
        ...delegated('2.1'),
      ])
    })

    it('命令信号：task create → 1.0、task start → 1.4、finish/archive → 3.4、git commit → 3.3', async () => {
      const events = [
        call('specrune task create --title 演示任务'),
        call('specrune task start 12-01-demo'),
        call('git commit -m "feat: x"'),
        call('specrune task finish'),
        call('specrune task archive 12-01-demo'),
      ]
      expect(await readTriggeredSteps(query(events), 's')).toEqual(sig('1.0', '1.4', '3.3', '3.4'))
    })

    it('边界之前的旧命令不并入', async () => {
      const events = [
        call('git commit -m "旧任务"'),
        call('specrune task finish'),
        call('specrune task create --title 新任务'),
        call('git commit -m "新任务"'),
      ]
      expect(await readTriggeredSteps(query(events), 's')).toEqual(sig('1.0', '3.3'))
    })

    it('写文档的命令里出现完整命令不算执行过（heredoc / 引号）', async () => {
      const events = [
        call('specrune task create --title 演示任务', 'bash', 1000),
        call(
          `cat > notes.md <<'EOF'\n- specrune task create → 1.0\n- specrune task finish\n- git commit\nEOF`,
          'bash',
          1100,
        ),
        call('python3 - <<PY\np = "specrune task start"\nPY', 'bash', 1200),
        call('echo "specrune context --mode phase --step 2.1"', 'bash', 1300),
        call('git commit -m "specrune task finish"', 'bash', 1400),
      ]
      // 只有真的 create（边界 + 1.0）与真的 commit（3.3）；heredoc / 引号里的都不算。
      expect(brief(await readTriggeredSteps(query(events), 's'))).toEqual(sig('1.0', '3.3'))
    })

    it('消息类工具名不是派发工具：不误判', async () => {
      const events = [
        call('specrune task create --title 演示任务'),
        {
          type: 'tool/call',
          data: { name: 'send_message', arguments: '{"agent":"x","message":"specrune_check"}' },
        },
        {
          type: 'tool/call',
          data: { name: 'subagent', arguments: '{"prompt":"specrune_implement"}' },
        },
      ]
      expect(await readTriggeredSteps(query(events), 's')).toEqual(sig('1.0'))
    })
  })

  it('SessionLogSnapshot（{ events }）也能读；读不到回空数组，不抛', async () => {
    const snapshot = {
      session: { id: 'session-a' },
      inheritedEventCount: 0,
      events: [call('specrune context --mode phase --step 1.2')],
    }
    expect(await readTriggeredSteps({ readSession: async () => snapshot }, 's')).toEqual(
      main('1.2'),
    )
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

  it('子代理会话的 --step 并进主会话：取并集、去重；同一步主会话优先（via main）', async () => {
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
    expect(await readTriggeredSteps(query, 'session-a')).toEqual([
      ...sig('1.0'),
      ...main('1.1'),
      ...sub('2.1'),
    ])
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
    expect(await readTriggeredSteps(query, 'session-a')).toEqual([
      ...sig('1.0'),
      ...sig('1.4'),
      ...sub('2.1'),
    ])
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
    expect(await readTriggeredSteps(query, 'session-a')).toEqual([
      ...sig('1.0'),
      ...sub('2.1', '2.2'),
    ])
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
    expect(await readTriggeredSteps(query, 'session-a')).toEqual([...sig('1.0'), ...main('1.1')])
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
    ).toEqual([...sig('1.0'), ...main('1.1')])
    // 旧适配器没有 traceSession：只读主会话。
    expect(await readTriggeredSteps(withTrace(undefined), 'session-a')).toEqual([
      ...sig('1.0'),
      ...main('1.1'),
    ])
    // descendants 不是数组、节点没有会话 id、返回形状不对：都不影响主会话。
    expect(
      await readTriggeredSteps(
        withTrace(async () => ({ descendants: [{ session: {} }, null] })),
        'session-a',
      ),
    ).toEqual([...sig('1.0'), ...main('1.1')])
    expect(
      await readTriggeredSteps(
        withTrace(async () => undefined),
        'session-a',
      ),
    ).toEqual([...sig('1.0'), ...main('1.1')])
    expect(
      await readTriggeredSteps(
        withTrace(async () => ({ descendants: 'nope' })),
        'session-a',
      ),
    ).toEqual([...sig('1.0'), ...main('1.1')])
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
      expect(brief(await readTriggeredSteps(query, 'session-a'))).toEqual([
        ...sig('1.0'),
        ...main('2.1'),
        ...sub('2.2'),
      ])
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
      expect(brief(await readTriggeredSteps(query, 'session-a'))).toEqual([
        ...sig('1.0'),
        ...main('2.1'),
        ...sub('2.2'),
      ])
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
      expect(brief(await readTriggeredSteps(query, 'session-a'))).toEqual([
        ...sig('1.0'),
        ...sub('2.2'),
      ])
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
      expect(brief(await readTriggeredSteps(query, 'session-a'))).toEqual([
        ...sig('1.0'),
        ...sub('2.2'),
      ])
    })

    it('创建时间早于本任务起点的子会话也读（复用子代理），旧事件不并入', async () => {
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
      expect(brief(await readTriggeredSteps(query, 'session-a'))).toEqual(sig('1.0'))
      // 复用子代理的会话 createdAt 早于本任务起点也要读——正确性优先，事件时间过滤旧步骤。
      expect(reads).toEqual(['session-a', 'session-old', 'session-new'])
    })

    it('maxAgeMs：0 时第二次重读会话；默认值复用缓存（需求 1）', async () => {
      const readSession = vi.fn(async () => [call('specrune task create --title 演示任务')])
      const query: SessionQueryLike = { readSession }
      await readTriggeredSteps(query, 'session-a')
      await readTriggeredSteps(query, 'session-a')
      expect(readSession).toHaveBeenCalledTimes(1)
      // ensure 传 3 秒 → 缓存过期后重读（这里用 0 模拟「一定过期」）。
      await readTriggeredSteps(query, 'session-a', undefined, { maxAgeMs: 0 })
      expect(readSession).toHaveBeenCalledTimes(2)
    })

    it('同一会话两个不同 taskDir：会话只读一次（事件缓存按 sessionId，需求 1）', async () => {
      // 会话里先后建了两个任务：同一次读到的 events 要能按各自的 taskDir 算出各自的边界。
      const readSession = vi.fn(async () => [
        call('specrune task create "任务 A" --slug 12-01-demo', 'bash', 1000),
        call('specrune context --mode phase --step 1.1', 'bash', 2000),
        call('specrune task create "任务 B" --slug 12-02-second', 'bash', 3000),
        call('specrune context --mode phase --step 2.1', 'bash', 4000),
      ])
      const query: SessionQueryLike = { readSession }
      const taskA = '/repo/.specrune/tasks/12-01-demo'
      const taskB = '/repo/.specrune/tasks/12-02-second'
      const stepsA = await readTriggeredSteps(query, 'session-a', taskA, { skipChildren: true })
      const stepsB = await readTriggeredSteps(query, 'session-a', taskB, { skipChildren: true })
      expect(brief(stepsA)).toEqual([...sig('1.0'), ...main('1.1')])
      expect(brief(stepsB)).toEqual([...sig('1.0'), ...main('2.1')])
      // 18 个任务恢复时都读同一个会话：以前 key 是 `sessionId|taskDir`，会读 18 次几十 MB。
      expect(readSession).toHaveBeenCalledTimes(1)
    })

    it('没有 time 的事件证明不了归属：不并入', async () => {
      const query = traced(
        {
          'session-a': [call('specrune task create --title 新任务', 'bash', 1000)],
          'session-child': [call('specrune context --mode phase --step 2.2')],
        },
        [node('session-child')],
      )
      expect(brief(await readTriggeredSteps(query, 'session-a'))).toEqual(sig('1.0'))
    })
  })
})

describe('readTriggeredSteps：工具调用推断的信号', () => {
  const TASK = '/repo/.specrune/tasks/12-01-demo'
  const command = (cmd: string): unknown => ({
    type: 'tool/call',
    data: { name: 'bash', arguments: JSON.stringify({ command: cmd }) },
  })
  const sig = (...ids: string[]): TriggeredStep[] =>
    ids.map((id) => ({ id, via: 'main', signal: true }))
  const query = (events: unknown[]): SessionQueryLike => {
    clearSessionCache()
    return { readSession: async () => events }
  }
  const write = (path: string): unknown => ({
    type: 'tool/call',
    data: { name: 'write', arguments: JSON.stringify({ file_path: path }) },
  })

  it('主会话的文件写入 / add-context / 技能并进触发集合', async () => {
    const events = [
      command('specrune task create "演示任务" --slug demo'),
      write(`${TASK}/prd.md`),
      command('specrune task add-context 12-01-demo implement .specrune/spec/x.md'),
      { type: 'tool/call', data: { name: 'skill', arguments: '{"name":"specrune-brainstorm"}' } },
    ]
    expect(await readTriggeredSteps(query(events), 's', TASK)).toEqual([
      ...sig('1.0'),
      { id: '1.1', via: 'main', signal: true },
      { id: '1.3', via: 'main', signal: true },
    ])
  })

  it('子代理的文件写入也算（via subagent）；主会话已有同一步时 main 优先', async () => {
    const query2: SessionQueryLike = {
      readSession: async (id) =>
        id === 'session-a'
          ? [
              command('specrune task create "演示任务" --slug demo'),
              command('specrune context --mode phase --step 1.1'),
            ]
          : [write(`${TASK}/prd.md`), write(`${TASK}/review.md`)],
      traceSession: async () => ({
        descendants: [{ session: { header: { id: 'session-child' } }, descendants: [] }],
      }),
    }
    expect(await readTriggeredSteps(query2, 'session-a', TASK)).toEqual([
      ...sig('1.0'),
      { id: '1.1', via: 'main' },
      { id: '2.2', via: 'subagent', signal: true },
    ])
  })

  it('review.md 写入后再次 implement → 2.3（R1-2）', async () => {
    const dispatch = (): unknown => ({
      type: 'tool/call',
      data: { name: 'specrune_implement', arguments: '{}' },
    })
    const events = [
      command('specrune task create "演示任务" --slug demo'),
      command('specrune task start 12-01-demo'),
      dispatch(),
      write(`${TASK}/review.md`),
      dispatch(),
    ]
    const ids = (await readTriggeredSteps(query(events), 's', TASK)).map((step) => step.id).sort()
    expect(ids).toEqual(['1.0', '1.4', '2.1', '2.2', '2.3'])
  })

  it('同一会话里做了下一个任务：旧任务的边界仍按自己的 create（SR-2）', async () => {
    const events = [
      command('specrune task create "任务 A" --slug task-a'),
      command('specrune context --mode phase --step 1.1'),
      command('specrune task create "任务 B" --slug task-b'),
      command('specrune context --mode phase --step 2.1'),
    ]
    expect(
      await readTriggeredSteps(query(events), 's', '/repo/.specrune/tasks/12-01-task-a'),
    ).toEqual([...sig('1.0'), { id: '1.1', via: 'main' }])
    expect(
      await readTriggeredSteps(query(events), 's', '/repo/.specrune/tasks/12-01-task-b'),
    ).toEqual([...sig('1.0'), { id: '2.1', via: 'main' }])
  })

  it('边界之前的写入不并入；边界后任务目录外的源码写入算 2.1', async () => {
    const events = [
      write(`${TASK}/prd.md`),
      command('specrune task create "演示任务" --slug demo'),
      write('/repo/src/a.ts'),
    ]
    expect(await readTriggeredSteps(query(events), 's', TASK)).toEqual(sig('1.0', '2.1'))
  })

  it('主会话先命中（无 at）、子代理后到（有 at）：补上 at，来源仍是 main（R2-1）', async () => {
    // 带事件时间的事件（`command` 辅助不带 time，这里自己构造）。
    const timed = (name: string, args: unknown, time: number): unknown => ({
      type: 'tool/call',
      time,
      data: { name, arguments: JSON.stringify(args) },
    })
    const query: SessionQueryLike = {
      readSession: async (id) =>
        id === 'session-a'
          ? [
              timed('bash', { command: 'specrune task create "演示任务" --slug demo' }, 1000),
              // 主会话的 2.1：源码写入（文件信号，按 R1-6 不带 at）。
              timed('write', { file_path: '/repo/src/a.ts' }, 2000),
            ]
          : [
              // 子代理的 2.1：显式 --step，带 at。
              timed('bash', { command: 'specrune context --mode phase --step 2.1' }, 3000),
            ],
      traceSession: async () => ({
        descendants: [{ session: { header: { id: 'session-child' } }, descendants: [] }],
      }),
    }
    const steps = await readTriggeredSteps(query, 'session-a', TASK)
    const found = steps.find((entry) => entry.id === '2.1')
    // 来源保留先到的 main；at 补成子代理那条事件的时间。
    expect(found?.via).toBe('main')
    expect(found?.at).toBe(3000)
  })

  it('1.5 推断：任务已开始 + prd 验收标准 + manifests 非空 → inferred 1.5', async () => {
    const root = await mkdtemp(join(tmpdir(), 'wl-step-15-'))
    try {
      const dir = join(root, '.specrune', 'tasks', '12-01-demo')
      await mkdir(dir, { recursive: true })
      await writeFile(join(dir, 'prd.md'), '# 任务\n\n## 验收标准\n\n- [ ] 能跑通\n')
      await writeFile(join(dir, 'implement.jsonl'), '{"file":"x"}\n')
      await writeFile(join(dir, 'check.jsonl'), '{"file":"y"}\n')
      const events = [
        command('specrune task create "演示任务" --slug demo'),
        command('specrune task start 12-01-demo'),
      ]
      const steps = await readTriggeredSteps(query(events), 's', dir)
      expect(steps).toContainEqual({ id: '1.5', via: 'main', inferred: true })
      // 只有 task create（planning 期）：不推断 1.5（R1-3）。
      expect(await readTriggeredSteps(query(events.slice(0, 1)), 's', dir)).toEqual(sig('1.0'))
    } finally {
      await rm(root, { recursive: true, force: true })
    }
  })
})

describe('subagentActive', () => {
  const now = Date.now()
  const node = (id: string): unknown => ({ session: { header: { id } }, descendants: [] })
  /** 子会话的一次工具调用；`time` 不给 = 没有时间戳（证明不了活跃）。 */
  const tool = (time?: number): unknown => ({
    type: 'tool/call',
    ...(time === undefined ? {} : { time }),
    data: { name: 'bash', arguments: '{"command":"ls"}' },
  })
  /** 主会话的 `task create`（边界，time 0）：subagentActive 按它过滤上一个任务的子代理。 */
  const create = {
    type: 'tool/call',
    time: 0,
    data: {
      name: 'bash',
      arguments: JSON.stringify({ command: 'specrune task create --title 演示任务' }),
    },
  }
  const traced = (
    sessions: Record<string, unknown[]>,
    descendants: unknown[] = [node('session-child')],
  ): SessionQueryLike => ({
    readSession: async (id) => {
      if (id === 's') return sessions.s ?? [create]
      const events = sessions[id]
      if (events === undefined) throw new Error('会话不在')
      return events
    },
    traceSession: async () => ({ descendants }),
  })

  it('窗口内有 tool/call → 子代理活跃', async () => {
    expect(await subagentActive(traced({ 'session-child': [tool(now - 1000)] }), 's')).toBe(true)
  })

  it('窗口外（默认 10 分钟）→ 不活跃', async () => {
    const old = now - SUBAGENT_WINDOW_MS - 1000
    expect(await subagentActive(traced({ 'session-child': [tool(old)] }), 's')).toBe(false)
  })

  it('窗口可调：同一个活动在更短的窗口里算不活跃', async () => {
    const query = traced({ 'session-child': [tool(now - 5000)] })
    expect(await subagentActive(query, 's', 10_000)).toBe(true)
    expect(await subagentActive(query, 's', 1000)).toBe(false)
  })

  it('没有 descendants / 没有 traceSession / 服务不在 / 会话 id 为空 → false', async () => {
    expect(await subagentActive(traced({}, []), 's')).toBe(false)
    expect(await subagentActive({ readSession: async () => [] }, 's')).toBe(false)
    expect(await subagentActive(undefined, 's')).toBe(false)
    expect(await subagentActive(traced({}), undefined)).toBe(false)
    expect(await subagentActive(traced({}), '')).toBe(false)
  })

  it('子会话读不到：跳过它，不抛', async () => {
    expect(await subagentActive(traced({}), 's')).toBe(false)
    const mixed = traced(
      {
        'session-ok': [tool(now - 1000)],
        'session-missing': [],
      },
      [node('session-missing'), node('session-ok')],
    )
    expect(await subagentActive(mixed, 's')).toBe(true)
  })

  it('追踪失败 / 只有消息事件 / 工具调用没有 time → false', async () => {
    expect(
      await subagentActive(
        {
          readSession: async () => [tool(now - 1000)],
          traceSession: async () => {
            throw new Error('血缘成环')
          },
        },
        's',
      ),
    ).toBe(false)
    expect(
      await subagentActive(
        traced({ 'session-child': [{ type: 'assistant/message', time: now, data: {} }] }),
        's',
      ),
    ).toBe(false)
    expect(await subagentActive(traced({ 'session-child': [tool()] }), 's')).toBe(false)
  })

  it('子代理活动早于本任务 task create：不算活跃（R1-3）', async () => {
    const createAt = (time: number): unknown => ({
      type: 'tool/call',
      time,
      data: {
        name: 'bash',
        arguments: JSON.stringify({ command: 'specrune task create --title 新任务' }),
      },
    })
    // 上一个任务的子代理：活动在**窗口内**，但早于本任务的 task create（边界）→ 不算。
    const old = traced({ s: [createAt(now - 1000)], 'session-child': [tool(now - 5000)] }, [
      node('session-child'),
    ])
    expect(await subagentActive(old, 's')).toBe(false)
    // 本任务边界之后还有活动：算活跃。
    const current = traced({ s: [createAt(now - 5000)], 'session-child': [tool(now - 1000)] }, [
      node('session-child'),
    ])
    expect(await subagentActive(current, 's')).toBe(true)
  })

  it('按被跟随任务定位 since：旧子代理活动早于新任务 create 不算活跃（SR2-2）', async () => {
    const command = (cmd: string, time: number): unknown => ({
      type: 'tool/call',
      time,
      data: { name: 'bash', arguments: JSON.stringify({ command: cmd }) },
    })
    const events = [
      command('specrune task create "任务 A" --slug task-a', now - 5000),
      command('specrune task create "任务 B" --slug task-b', now - 3000),
    ]
    const query: SessionQueryLike = {
      readSession: async (id) => (id === 's' ? events : [tool(now - 4000)]),
      traceSession: async () => ({ descendants: [node('session-child')] }),
    }
    // 跟随 B：since = B 的 create（now-3000），子代理活动 now-4000 早于它 → 不算。
    expect(
      await subagentActive(query, 's', SUBAGENT_WINDOW_MS, '/repo/.specrune/tasks/12-01-task-b'),
    ).toBe(false)
    // 跟随 A：since = A 的 create（now-5000），同一活动晚于它 → 算。
    expect(
      await subagentActive(query, 's', SUBAGENT_WINDOW_MS, '/repo/.specrune/tasks/12-01-task-a'),
    ).toBe(true)
  })

  it('只读 descendants：主会话自己的 tool/call 不算子代理活跃', async () => {
    const query: SessionQueryLike = {
      readSession: async (id) => (id === 'session-a' ? [tool(now - 1000)] : []),
      traceSession: async () => ({ descendants: [] }),
    }
    expect(await subagentActive(query, 'session-a')).toBe(false)
  })
})

describe('runsCommand：命令段首判断', () => {
  const create = /^specrune\s+task\s+create\b/u

  it('段首 / && / 换行切出来的段才算执行', () => {
    expect(runsCommand('specrune task create --title x', create)).toBe(true)
    expect(runsCommand('cd repo && specrune task create --title x', create)).toBe(true)
    expect(runsCommand('ls\nspecrune task create --title x', create)).toBe(true)
    expect(runsCommand('ls; specrune task create --title x', create)).toBe(true)
  })

  it('heredoc 内容不算：写文档里的命令不是执行', () => {
    expect(runsCommand(`cat > f <<'EOF'\nspecrune task create --title x\nEOF`, create)).toBe(false)
    expect(runsCommand('python3 - <<PY\nprint("specrune task create")\nPY', create)).toBe(false)
  })

  it('引号里的不算；引号内的 && 不会切出假命令段', () => {
    expect(runsCommand('echo "specrune task create"', create)).toBe(false)
    expect(runsCommand('echo "a && specrune task create"', create)).toBe(false)
    expect(runsCommand(`sed 's/x/specrune task create/' f`, create)).toBe(false)
  })
})
