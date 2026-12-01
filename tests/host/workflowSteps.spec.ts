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
