/**
 * Dependency-free shim — vendored subset of eval-lib/trace-parser.ts + types.ts.
 *
 * This file has zero npm dependencies. The acceptance assertions also use
 * plugin-local helpers and the generated tooling environment and its npm lockfile.
 *
 * Keep in sync with eval-lib/trace-parser.ts in the testing repo.
 * A parity test (eval-lib/shim-parity.test.ts) validates that getAllText and
 * skillWasLoaded produce identical output to the real implementations.
 */

// ---------------------------------------------------------------------------
// Types (subset of eval-lib/types.ts)
// ---------------------------------------------------------------------------

export interface ToolExecutionStart {
  type: 'tool_execution_start'
  toolCallId: string
  toolName: string
  args: Record<string, unknown>
}

export interface ToolExecutionEnd {
  type: 'tool_execution_end'
  toolCallId: string
  toolName: string
  result: {
    content: Array<{ type: 'text'; text: string }>
  }
  isError: boolean
  /** Optional evidence from the raw CLI trace, set by the eval runner when available. */
  statusKnown?: boolean
  exitCode?: number
}

export interface ContentBlock {
  type: 'text' | 'thinking' | 'toolCall'
  text?: string
  thinking?: string
}

export interface AgentMessage {
  role: 'user' | 'assistant' | 'toolResult'
  content: string | ContentBlock[] | Array<{ type: string; text: string }>
  stopReason?: string
}

export interface AgentEnd {
  type: 'agent_end'
  messages: AgentMessage[]
}

export interface ParsedTrace {
  session: unknown
  toolCalls: ToolExecutionStart[]
  toolResults: ToolExecutionEnd[]
  agentEnd: AgentEnd | null
  finalAnswer: string
}

export interface Assertion {
  name: string
  check: (trace: ParsedTrace) => AssertionResult | Promise<AssertionResult>
}

export interface AssertionResult {
  passed: boolean
  message: string
  actual?: string
  expected?: string
}

export interface SkillLoadResult {
  loaded: boolean
  ref: string | null
}

// ---------------------------------------------------------------------------
// Helpers (ported verbatim from eval-lib/trace-parser.ts)
// ---------------------------------------------------------------------------

export function getAllAssistantText(trace: ParsedTrace): string {
  if (!trace.agentEnd) return ''
  return trace.agentEnd.messages
    .filter(
      (m): m is AgentMessage & { role: 'assistant' } => m.role === 'assistant'
    )
    .flatMap((m) => {
      const content = m.content
      if (typeof content === 'string') return [content]
      if (Array.isArray(content)) {
        return (content as ContentBlock[])
          .filter((b) => b.type === 'text' && b.text)
          .map((b) => b.text!)
      }
      return []
    })
    .join('\n')
}

function getAllToolOutputs(trace: ParsedTrace): string[] {
  return trace.toolResults.flatMap((r) =>
    r.result.content.filter((c) => c.type === 'text').map((c) => c.text)
  )
}

function getBashCommands(trace: ParsedTrace): string[] {
  return trace.toolCalls
    .filter((t) => t.toolName === 'bash' || t.toolName === 'Bash')
    .map((t) => (t.args.command as string) ?? '')
}

export function getAllText(trace: ParsedTrace): string {
  return [
    getAllAssistantText(trace),
    ...getAllToolOutputs(trace),
    trace.finalAnswer,
  ]
    .filter(Boolean)
    .join('\n')
}

export function skillWasLoaded(
  trace: ParsedTrace,
  skillName: string
): SkillLoadResult {
  const escaped = skillName.replace(/[-[\]{}()*+?.,\\^$|#\s]/g, '\\$&')
  const skillMdRe = new RegExp(escaped + '[/\\\\]SKILL\\.md')

  const skillToolCall = trace.toolCalls.find(
    (t) =>
      t.toolName.toLowerCase() === 'skill' &&
      JSON.stringify(t.args).toLowerCase().includes(skillName.toLowerCase())
  )
  if (skillToolCall) {
    const ref = String(
      skillToolCall.args['skill'] ?? skillToolCall.args['name'] ?? skillName
    )
    return { loaded: true, ref }
  }

  const readToolCall = trace.toolCalls.find(
    (t) =>
      (t.toolName === 'read' || t.toolName === 'Read') &&
      skillMdRe.test(
        String(
          t.args['path'] ??
            t.args['file_path'] ??
            t.args['filePath'] ??
            ''
        )
      )
  )
  if (readToolCall) {
    const ref = String(
      readToolCall.args['path'] ??
        readToolCall.args['file_path'] ??
        readToolCall.args['filePath'] ??
        `${skillName}/SKILL.md`
    )
    return { loaded: true, ref }
  }

  const bashCmd = getBashCommands(trace).find((cmd) => skillMdRe.test(cmd))
  if (bashCmd) {
    const match = bashCmd.match(
      new RegExp('([^\\s]*' + escaped + '[/\\\\]SKILL\\.md)')
    )
    return { loaded: true, ref: match?.[1] ?? `${skillName}/SKILL.md` }
  }

  return { loaded: false, ref: null }
}

// ---------------------------------------------------------------------------
// LLM-judge stub — replaced at runtime by the testing harness
// ---------------------------------------------------------------------------

export interface JudgeAssertionOptions {
  useAllText?: boolean
  model?: string
}

type JudgeRunner = (
  name: string,
  criteria: string,
  trace: ParsedTrace,
  options: JudgeAssertionOptions
) => Promise<AssertionResult>

let _judgeRunner: JudgeRunner | null = null

/** Called by the testing harness before assertions run to inject the real LLM judge. */
export function registerJudgeRunner(runner: JudgeRunner | null): void {
  _judgeRunner = runner
}

/**
 * Declare an LLM-judge assertion. The actual judge call is fulfilled by the
 * testing harness via registerJudgeRunner(). Throws if called without a runner.
 */
export function makeJudgeAssertion(
  name: string,
  criteria: string,
  options: JudgeAssertionOptions = {}
): Assertion {
  return {
    name,
    async check(trace: ParsedTrace): Promise<AssertionResult> {
      if (!_judgeRunner) {
        return {
          passed: false,
          message: `[llm-judge:${name}] No judge runner registered — testing harness must call registerJudgeRunner()`,
        }
      }
      try {
        const result = await _judgeRunner(name, criteria, trace, options)
        return result && typeof result.passed === 'boolean' && typeof result.message === 'string'
          ? result : { passed: false, message: 'Invalid judge result: ' + name }
      } catch (error) {
        return { passed: false, message: 'Judge failed: ' + name + ': ' + String(error) }
      }
    },
  }
}
