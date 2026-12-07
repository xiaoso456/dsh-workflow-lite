/**
 * `stepSignals`：从工具调用推断步骤——文件写入 / 技能 / add-context / 2.4 组合信号 / 1.5 推断。
 */

import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  collectStepSignals,
  commandStepOf,
  effectiveCwd,
  fileStepOf,
  inferCompletionCriteria,
  redirectTargets,
  rollbackCommandOf,
  runsCommand,
  skillStepOf,
  slashStepOf,
} from '../../src/host/stepSignals.ts'

const TASK = '/repo/.specrune/tasks/12-01-demo'
const ROOT = '/repo'

/** 工具调用事件（arguments 是 JSON 字符串，与真实会话一致）。 */
const call = (name: string, args: unknown, time?: number): unknown => ({
  type: 'tool/call',
  ...(time === undefined ? {} : { time }),
  data: { name, arguments: JSON.stringify(args) },
})

/** 工具结果事件（`meta.path` 是规范绝对路径）。 */
const result = (callId: string, path: string): unknown => ({
  type: 'tool/result',
  data: { message: { toolCallId: callId }, meta: { path } },
})

const bash = (command: string, time?: number): unknown => call('bash', { command }, time) as unknown

describe('fileStepOf', () => {
  it('任务文件 → 步骤：prd 1.1、manifests 1.3、review 2.2、spec 3.2', () => {
    expect(fileStepOf(`${TASK}/prd.md`, TASK)).toBe('1.1')
    expect(fileStepOf(`${TASK}/implement.jsonl`, TASK)).toBe('1.3')
    expect(fileStepOf(`${TASK}/check.jsonl`, TASK)).toBe('1.3')
    expect(fileStepOf(`${TASK}/review.md`, TASK)).toBe('2.2')
    expect(fileStepOf(`${ROOT}/.specrune/spec/guides/quality-guidelines.md`, TASK)).toBe('3.2')
    expect(fileStepOf(`${ROOT}/.specrune/spec/core/x.md`, TASK)).toBe('3.2')
  })

  it('归档任务：.specrune/spec 仍能匹配（不是 tasks/archive/spec，R1-5）', () => {
    const archived = '/repo/.specrune/tasks/archive/2026-12/foo'
    expect(fileStepOf('/repo/.specrune/spec/core/x.md', archived)).toBe('3.2')
    expect(fileStepOf('/repo/.specrune/spec/guides/quality-guidelines.md', archived)).toBe('3.2')
  })

  it('归档任务：会话里记的还是活跃路径 → 按目录名兜底认出 1.1 / 1.3 / 2.2', () => {
    const archived = '/repo/.specrune/tasks/archive/2026-12/12-01-demo'
    // 会话记录写入的是**归档前**的活跃路径。
    expect(fileStepOf('/repo/.specrune/tasks/12-01-demo/prd.md', archived)).toBe('1.1')
    expect(fileStepOf('/repo/.specrune/tasks/12-01-demo/implement.jsonl', archived)).toBe('1.3')
    expect(fileStepOf('/repo/.specrune/tasks/12-01-demo/check.jsonl', archived)).toBe('1.3')
    expect(fileStepOf('/repo/.specrune/tasks/12-01-demo/review.md', archived)).toBe('2.2')
    // 精确路径仍然优先（归档目录里的文件）。
    expect(fileStepOf(`${archived}/review.md`, archived)).toBe('2.2')
  })

  it('目录名兜底不误伤：别的项目 / 别的任务 / 非 .specrune/tasks 下的同名文件', () => {
    const archived = '/repo/.specrune/tasks/archive/2026-12/12-01-demo'
    // 别的任务的同名文件（目录名不同）。
    expect(fileStepOf('/repo/.specrune/tasks/12-01-other/prd.md', archived)).toBeNull()
    // 不在 .specrune/tasks/ 下（比如随便一个项目目录）。
    expect(fileStepOf('/tmp/other/12-01-demo/prd.md', archived)).toBeNull()
    // `.specrune` 有、但没有 `tasks` 段。
    expect(fileStepOf('/repo/.specrune/notes/12-01-demo/prd.md', archived)).toBeNull()
  })

  it('相对路径按会话 cwd 解析；解析不了 / 不相关回 null', () => {
    expect(fileStepOf('.specrune/tasks/12-01-demo/prd.md', TASK, ROOT)).toBe('1.1')
    expect(fileStepOf('.specrune/tasks/12-01-demo/prd.md', TASK)).toBeNull()
    expect(fileStepOf(`${ROOT}/src/a.ts`, TASK)).toBe('2.1')
    expect(fileStepOf(`${ROOT}/.specrune/tasks/12-01-other/prd.md`, TASK)).toBeNull()
  })
})

describe('skillStepOf / commandStepOf', () => {
  it('skill：brainstorm → 1.1、break-loop → 3.1、其他 null', () => {
    expect(skillStepOf('specrune-brainstorm')).toBe('1.1')
    expect(skillStepOf('specrune-break-loop')).toBe('3.1')
    expect(skillStepOf('ego-browser')).toBeNull()
  })

  it('task add-context → 1.3；写文档里的不算', () => {
    expect(
      commandStepOf('specrune task add-context 12-01-demo implement .specrune/spec/x.md'),
    ).toBe('1.3')
    expect(commandStepOf(`cat > f <<'EOF'\nspecrune task add-context x\nEOF`)).toBeNull()
    expect(commandStepOf('echo "specrune task add-context"')).toBeNull()
    expect(commandStepOf('git status')).toBeNull()
    // 只查帮助 / 版本 / 没给参数：没有真的执行。
    expect(commandStepOf('specrune task add-context --help')).toBeNull()
    expect(commandStepOf('specrune task add-context -h')).toBeNull()
    expect(commandStepOf('specrune task add-context --version')).toBeNull()
    expect(commandStepOf('specrune task add-context')).toBeNull()
  })
})

describe('rollbackCommandOf', () => {
  it('回滚命令与置信度', () => {
    expect(rollbackCommandOf('git revert abc123')).toBe('high')
    expect(rollbackCommandOf('git reset --hard HEAD~1')).toBe('medium-high')
    expect(rollbackCommandOf('git restore src/a.ts')).toBe('medium')
    expect(rollbackCommandOf('git checkout -- src/a.ts')).toBe('medium')
    expect(rollbackCommandOf('git stash')).toBe('low-medium')
  })

  it('排除建分支、恢复现场、取消暂存、stash 查看', () => {
    expect(rollbackCommandOf('git checkout -b feature/x')).toBeNull()
    expect(rollbackCommandOf('git stash pop')).toBeNull()
    expect(rollbackCommandOf('git stash apply')).toBeNull()
    expect(rollbackCommandOf('git reset HEAD src/a.ts')).toBeNull()
    expect(rollbackCommandOf('git restore --staged src/a.ts')).toBeNull()
    expect(rollbackCommandOf('git stash list')).toBeNull()
    expect(rollbackCommandOf('git status')).toBeNull()
  })
})

describe('effectiveCwd：bash 的 cd 前缀', () => {
  it('绝对 / 相对 / 换行 / 分号都按 cd 目录解析；没有 cd 就用会话 cwd', () => {
    expect(effectiveCwd('cd /repo/.specrune/tasks/x && cat > prd.md', '/repo')).toBe(
      '/repo/.specrune/tasks/x',
    )
    expect(effectiveCwd('cd /repo/.specrune/tasks/x\ncat > prd.md', '/repo')).toBe(
      '/repo/.specrune/tasks/x',
    )
    expect(effectiveCwd('cd .specrune/tasks/x; cat > prd.md', '/repo')).toBe(
      '/repo/.specrune/tasks/x',
    )
    expect(effectiveCwd('cat > a.md', '/repo')).toBe('/repo')
    // `cd -` 回上一个目录，静态求不出来：保持当前目录，不拼成 `<base>/-`。
    expect(effectiveCwd('cd - && cat > f', '/repo')).toBe('/repo')
  })
})

describe('collectStepSignals：bash cd 前缀的重定向', () => {
  it('`cd <任务目录>\n cat > prd.md` → 1.1（相对路径按 cd 目录解析，不丢）', () => {
    const taskDir = `${ROOT}/.specrune/tasks/12-05-x`
    const signals = collectStepSignals(
      {
        events: [call('bash', { command: `cd ${taskDir}\ncat > prd.md <<'EOF'\n# prd\nEOF` })],
        boundary: -1,
        cwd: ROOT,
      },
      null,
      'main',
      taskDir,
    )
    expect(signals.map((signal) => signal.id)).toContain('1.1')
  })
})

describe('collectStepSignals', () => {
  it('文件写入：prd 首次写 → 1.1、jsonl → 1.3、review → 2.2、spec → 3.2', () => {
    const signals = collectStepSignals(
      {
        events: [
          call('write', { file_path: `${TASK}/prd.md` }),
          call('write', { file_path: `${TASK}/prd.md` }),
          call('edit', { file_path: `${TASK}/implement.jsonl` }),
          call('write', { file_path: `${TASK}/review.md` }),
          call('edit', { file_path: `${ROOT}/.specrune/spec/core/x.md` }),
        ],
        boundary: -1,
      },
      null,
      'main',
      TASK,
    )
    expect(signals.map((signal) => signal.id)).toEqual(['1.1', '1.3', '2.2', '3.2'])
    // 同一文件写两次只算一步。
    expect(signals.filter((signal) => signal.id === '1.1')).toHaveLength(1)
  })

  it('相对路径 + 会话 cwd；tool/result.meta.path 兜底（call 没给 file_path）', () => {
    const events = [
      call('edit', { file_path: '.specrune/tasks/12-01-demo/prd.md' }),
      call('write', { content: 'x' }),
      result('call-1', `${TASK}/review.md`),
    ]
    // callId 要在 call 上：补一个带 callId 的 write。
    const withId = [
      call('edit', { file_path: '.specrune/tasks/12-01-demo/prd.md' }),
      {
        type: 'tool/call',
        data: { name: 'write', callId: 'call-1', arguments: '{"content":"x"}' },
      },
      result('call-1', `${TASK}/review.md`),
    ]
    expect(
      collectStepSignals({ events, boundary: -1, cwd: ROOT }, null, 'main', TASK).map(
        (signal) => signal.id,
      ),
    ).toContain('1.1')
    expect(
      collectStepSignals({ events: withId, boundary: -1, cwd: ROOT }, null, 'main', TASK).map(
        (signal) => signal.id,
      ),
    ).toEqual(['1.1', '2.2'])
  })

  it('bash 重定向写文件：cat heredoc / tee / echo / printf 都算，cat 读不算（R1-1）', () => {
    const signals = collectStepSignals(
      {
        events: [
          bash(`cat > ${TASK}/prd.md <<'EOF'\n# 任务\nEOF`),
          bash(`cat ${TASK}/review.md`),
          bash(`echo x > /dev/null`),
          bash(`tee ${TASK}/implement.jsonl`),
          bash(`printf '{"a":1}' > ${TASK}/check.jsonl`),
          bash(`cat > ${ROOT}/.specrune/spec/core/x.md <<EOF\nbody\nEOF`),
        ],
        boundary: -1,
      },
      null,
      'main',
      TASK,
    )
    expect(signals.map((signal) => signal.id)).toEqual(['1.1', '1.3', '3.2'])
  })

  it('子代理的文件写入标 subagent', () => {
    const signals = collectStepSignals(
      { events: [call('write', { file_path: `${TASK}/review.md` })], boundary: -1 },
      null,
      'subagent',
      TASK,
    )
    expect(signals).toEqual([{ id: '2.2', via: 'subagent', signal: true }])
  })

  it('task create 之前的写入不算（边界过滤）', () => {
    const events = [
      call('write', { file_path: `${TASK}/prd.md` }, 1000),
      bash('specrune task create "演示任务" --slug demo', 2000),
      call('write', { file_path: `${TASK}/review.md` }, 3000),
    ]
    const signals = collectStepSignals({ events, boundary: 1 }, null, 'main', TASK)
    expect(signals.map((signal) => signal.id)).toEqual(['2.2'])
  })

  it('since 之前的事件不算（子代理没有自己的边界，按主会话边界过滤）', () => {
    const events = [
      call('write', { file_path: `${TASK}/prd.md` }, 1000),
      call('write', { file_path: `${TASK}/review.md` }, 3000),
    ]
    // 子会话 boundary = -1：只有 since（主会话 task create 的时间）能证明归属。
    expect(
      collectStepSignals({ events, boundary: -1 }, 2000, 'subagent', TASK).map((s) => s.id),
    ).toEqual(['2.2'])
  })

  it('2.4：implement 之后 git reset --hard → 2.4（inferred）；缺前置活动不算', () => {
    const rollback = (prefix: unknown[]) =>
      collectStepSignals(
        {
          events: [
            bash('specrune task create "演示任务" --slug demo'),
            bash('specrune task start 12-01-demo'),
            ...prefix,
            bash('git reset --hard HEAD~1'),
          ],
          boundary: -1,
        },
        null,
        'main',
        TASK,
      )
    expect(
      rollback([call('specrune_implement', {})]).find((signal) => signal.id === '2.4'),
    ).toEqual({ id: '2.4', via: 'main', signal: true, inferred: true })
    expect(rollback([call('write', { file_path: `${ROOT}/src/a.ts` })])).toContainEqual({
      id: '2.4',
      via: 'main',
      signal: true,
      inferred: true,
    })
    // 只有任务文件写入（不是源码）：不算「做过实现」。
    expect(rollback([call('write', { file_path: `${TASK}/prd.md` })])).not.toContainEqual(
      expect.objectContaining({ id: '2.4' }),
    )
    // task finish 之后的回滚不算。
    expect(
      collectStepSignals(
        {
          events: [
            bash('specrune task create "演示任务" --slug demo'),
            call('specrune_implement', {}),
            bash('specrune task finish'),
            bash('git revert abc123'),
          ],
          boundary: -1,
        },
        null,
        'main',
        TASK,
      ),
    ).not.toContainEqual(expect.objectContaining({ id: '2.4' }))
  })

  it('2.4：子代理会话的回滚也命中（主会话已开始、子代理执行）', () => {
    const signals = collectStepSignals(
      {
        events: [bash('git reset --hard HEAD~1', 2000)],
        boundary: -1,
      },
      1000,
      'subagent',
      TASK,
    )
    expect(signals).toContainEqual({
      id: '2.4',
      via: 'subagent',
      signal: true,
      inferred: true,
      at: 2000,
    })
  })

  it('2.4：排除 git checkout -b / stash pop；git stash 无 pop 才算', () => {
    const base = [
      bash('specrune task create "演示任务" --slug demo'),
      call('specrune_implement', {}),
    ]
    const run = (commands: string[]) =>
      collectStepSignals(
        { events: [...base, ...commands.map((cmd) => bash(cmd))], boundary: -1 },
        null,
        'main',
        TASK,
      ).filter((signal) => signal.id === '2.4')
    expect(run(['git checkout -b feature/x'])).toEqual([])
    expect(run(['git stash pop'])).toEqual([])
    expect(run(['git stash'])).toEqual([{ id: '2.4', via: 'main', signal: true, inferred: true }])
    expect(run(['git stash', 'git stash pop'])).toEqual([])
    // 同一条命令里的 stash + pop：恢复现场，不算回滚（R1-7）。
    expect(run(['git stash && git stash pop'])).toEqual([])
  })

  it('3.1：skill specrune-break-loop 调用才出现；没调用不出现', () => {
    const withSkill = collectStepSignals(
      { events: [call('skill', { name: 'specrune-break-loop' })], boundary: -1 },
      null,
      'main',
      TASK,
    )
    expect(withSkill).toContainEqual({ id: '3.1', via: 'main', signal: true })
    const without = collectStepSignals(
      { events: [call('skill', { name: 'ego-browser' })], boundary: -1 },
      null,
      'main',
      TASK,
    )
    expect(without.map((signal) => signal.id)).not.toContain('3.1')
  })
})

describe('inferCompletionCriteria', () => {
  let dirs: string[] = []
  afterEach(async () => {
    for (const dir of dirs) await rm(dir, { recursive: true, force: true })
    dirs = []
  })

  const make = async (
    prd: string,
    manifests: { implement?: boolean; check?: boolean },
  ): Promise<string> => {
    const dir = await mkdtemp(join(tmpdir(), 'wl-step-signals-'))
    dirs.push(dir)
    await writeFile(join(dir, 'prd.md'), prd)
    if (manifests.implement === true)
      await writeFile(join(dir, 'implement.jsonl'), '{"file":"x"}\n')
    if (manifests.check === true) await writeFile(join(dir, 'check.jsonl'), '{"file":"y"}\n')
    return dir
  }

  const prd = (checkbox: string): string => `# 任务\n\n## 验收标准\n\n- [ ] ${checkbox}\n`

  it('验收标准 + 非 TBD checkbox + 两份 manifest 非空 → true', async () => {
    expect(
      await inferCompletionCriteria(await make(prd('能跑通'), { implement: true, check: true })),
    ).toBe(true)
    expect(
      await inferCompletionCriteria(
        await make('# 任务\n\n## Acceptance Criteria\n\n- [ ] works\n', {
          implement: true,
          check: true,
        }),
      ),
    ).toBe(true)
  })

  it('TBD / 缺 manifest / 没有验收小节 / 目录不存在 → false', async () => {
    expect(
      await inferCompletionCriteria(await make(prd('TBD'), { implement: true, check: true })),
    ).toBe(false)
    expect(await inferCompletionCriteria(await make(prd('能跑通'), { implement: true }))).toBe(
      false,
    )
    expect(
      await inferCompletionCriteria(
        await make('# 任务\n\n- [ ] 能跑通\n', { implement: true, check: true }),
      ),
    ).toBe(false)
    expect(await inferCompletionCriteria(join(tmpdir(), 'wl-no-such-task'))).toBe(false)
  })
})

describe('源码写入 → 2.1 / 2.3（用户反馈）', () => {
  it('主会话 write 源码 → 2.1；.specrune 下非任务文件不算', () => {
    const signals = collectStepSignals(
      {
        events: [
          bash('specrune task create "演示任务" --slug demo'),
          bash('specrune task start 12-01-demo'),
          call('write', { file_path: `${ROOT}/src/a.ts` }),
          call('write', { file_path: `${ROOT}/.specrune/tasks/12-01-demo/implement.jsonl` }),
          call('write', { file_path: `${ROOT}/.specrune/.state/foo.json` }),
        ],
        boundary: -1,
      },
      null,
      'main',
      TASK,
    )
    expect(signals.map((x) => x.id)).toContain('2.1')
    expect(signals.map((x) => x.id)).not.toContain('2.3')
    expect(signals.filter((x) => x.id === '2.1')).toHaveLength(1)
  })

  it('跨仓库源码写入也算 2.1（SR-3：实现常改相邻仓库）', () => {
    const signals = collectStepSignals(
      {
        events: [
          bash('specrune task create "演示任务" --slug demo'),
          bash('specrune task start 12-01-demo'),
          call('write', { file_path: '/Users/x/codes/dsh-workflow-lite/src/host/stepSignals.ts' }),
        ],
        boundary: -1,
      },
      null,
      'main',
      TASK,
    )
    expect(signals.some((signal) => signal.id === '2.1' && signal.via === 'main')).toBe(true)
  })

  it('review.md 写入后再次 write 源码 → 2.3', () => {
    const signals = collectStepSignals(
      {
        events: [
          bash('specrune task create "演示任务" --slug demo'),
          bash('specrune task start 12-01-demo'),
          call('write', { file_path: `${ROOT}/src/a.ts` }),
          call('write', { file_path: `${TASK}/review.md` }),
          call('write', { file_path: `${ROOT}/src/b.ts` }),
        ],
        boundary: -1,
      },
      null,
      'main',
      TASK,
    )
    const ids = signals.map((x) => x.id)
    expect(ids).toContain('2.1')
    expect(ids).toContain('2.2')
    expect(ids).toContain('2.3')
  })
})

describe('用户斜杠 skill 与 python 脚本写文件（用户反馈）', () => {
  it('slashStepOf：/specrune-break-loop → 3.1、/specrune-brainstorm → 1.1', () => {
    expect(slashStepOf('/specrune-break-loop')).toBe('3.1')
    expect(slashStepOf('/specrune-brainstorm 需求')).toBe('1.1')
    expect(slashStepOf('普通消息')).toBeNull()
  })

  it("redirectTargets：python3 脚本 open(path,'w') 写文件", () => {
    const text = "python3 - <<'PY'\np = '.specrune/spec/plugins/x.md'\nopen(p, 'w').write('x')\nPY"
    expect(redirectTargets(text)).toContain('.specrune/spec/plugins/x.md')
  })

  it('python 读文件不算、heredoc 正文里的 open 不算（SR-4）', () => {
    // 默认模式 open(...) 是读：不算写。
    expect(redirectTargets(`python3 -c "print(open('src/a.ts').read())"`)).not.toContain('src/a.ts')
    // `cat > prd.md <<EOF` 的正文是文档：里面的 open(...) 不产生额外目标。
    const text = `cat > ${TASK}/prd.md <<'EOF'\n# 文档\nopen('src/a.ts','w')\nEOF`
    const targets = redirectTargets(text)
    expect(targets).toContain(`${TASK}/prd.md`)
    expect(targets).not.toContain('src/a.ts')
  })

  it('write_text / writeFileSync 写文件（SR-5）', () => {
    // 不含 open：单独钉住 write_text（否则 open 写模式会掩盖它）。
    expect(
      redirectTargets(`python3 -c "from pathlib import Path; Path('/repo/a.md').write_text('x')"`),
    ).toContain('/repo/a.md')
    expect(redirectTargets(`node -e "require('fs').writeFileSync('/repo/a.ts','x')"`)).toContain(
      '/repo/a.ts',
    )
  })

  it('collectStepSignals：user/message 的 /specrune-break-loop → 3.1', () => {
    const signals = collectStepSignals(
      {
        events: [
          bash('specrune task create "演示任务" --slug demo'),
          {
            type: 'user/message',
            data: { content: [{ type: 'text', text: '/specrune-break-loop' }] },
          },
        ],
        boundary: -1,
      },
      null,
      'main',
      TASK,
    )
    expect(signals.map((x) => x.id)).toContain('3.1')
  })
})

describe('SpecRune 技能 → 步骤映射表（全量排查）', () => {
  it('skill 工具：brainstorm/before-dev/review/break-loop/update-spec/finish-work', () => {
    expect(skillStepOf('specrune-brainstorm')).toBe('1.1')
    expect(skillStepOf('specrune-before-dev')).toBe('2.1')
    expect(skillStepOf('specrune-review')).toBe('2.2')
    expect(skillStepOf('specrune-break-loop')).toBe('3.1')
    expect(skillStepOf('specrune-update-spec')).toBe('3.2')
    expect(skillStepOf('specrune-finish-work')).toBe('3.4')
    // 路由/管理类不是工作流步骤。
    for (const name of [
      'specrune-next',
      'specrune-start',
      'specrune-spec-health',
      'specrune-board',
      'specrune-meta',
      'specrune-setup',
      'specrune-goal',
    ]) {
      expect(skillStepOf(name)).toBeNull()
    }
  })

  it('斜杠命令：与 skill 工具同义；next/start 是引导不映射', () => {
    expect(slashStepOf('/specrune-brainstorm 需求')).toBe('1.1')
    expect(slashStepOf('/specrune-before-dev')).toBe('2.1')
    expect(slashStepOf('/specrune-review')).toBe('2.2')
    expect(slashStepOf('/specrune-update-spec')).toBe('3.2')
    expect(slashStepOf('/specrune-finish-work')).toBe('3.4')
    expect(slashStepOf('/specrune-next')).toBeNull()
    expect(slashStepOf('/specrune-start')).toBeNull()
  })
})

describe('shell 循环前缀（finish-work/3.4 漏检）', () => {
  it('for 循环里的 do specrune task finish 也能识别', () => {
    expect(
      runsCommand(
        'for t in a b; do specrune task finish; specrune task archive "$t"; done',
        /^specrune\s+task\s+(?:finish|archive)\b/u,
      ),
    ).toBe(true)
  })
})
