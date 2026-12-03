/**
 * One benchmark run: a plain Claude tool-use loop. The same loop drives all
 * three setups; only the tools differ.
 */
import Anthropic from "@anthropic-ai/sdk";
import type { UsageTotals } from "./lib.js";


export type Effort = "low" | "medium" | "high" | "xhigh" | "max";

/** What a setup gives the loop: tool definitions and a way to run each call. */
export interface Toolbox {
  tools: Anthropic.Beta.BetaToolUnion[];
  /** Extra line for the system prompt (e.g. "a browser is open"). */
  systemNote?: string;
  call(block: Anthropic.Beta.BetaToolUseBlock): Promise<Anthropic.Beta.BetaToolResultBlockParam>;
  close(): Promise<void>;
}

export interface RunResult {
  answer: string;
  seconds: number;
  usage: UsageTotals;
  turns: number;
  toolCalls: number;
  stopReason: string;
  /** The model that produced the final answer (differs from the request after a fallback). */
  modelServed: string;
}

const SYSTEM = [
  "You are an integration operations assistant for a MuleSoft Anypoint Platform org.",
  "Answer the question using the tools you have. Check the facts with the tools; do not guess.",
  "This is read-only work: never change, deploy, restart, stop or delete anything.",
  "Finish with a short, direct answer that names the apps, causes, versions or numbers asked for.",
].join(" ");

export async function runTask(opts: {
  client: Anthropic;
  model: string;
  effort: Effort;
  prompt: string;
  toolbox: Toolbox;
  maxTurns: number;
}): Promise<RunResult> {
  const { client, model, effort, prompt, toolbox, maxTurns } = opts;
  const messages: Anthropic.Beta.BetaMessageParam[] = [{ role: "user", content: prompt }];
  const usage: UsageTotals = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
  const started = Date.now();
  let turns = 0;
  let toolCalls = 0;
  let stopReason = "max_turns";
  let answer = "";
  let modelServed = model;

  while (turns < maxTurns) {
    turns++;
    const response = await client.beta.messages.create({
      model,
      max_tokens: 16000,
      // Thinking is adaptive by default on current models; effort is the one dial.
      output_config: { effort },
      // If a safety classifier declines a benign ops question, retry on the
      // recommended fallback model instead of failing the run. model_served
      // in the CSV shows when that happened.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      // Cache the growing conversation so each turn re-reads it cheaply.
      cache_control: { type: "ephemeral" },
      system: toolbox.systemNote ? `${SYSTEM} ${toolbox.systemNote}` : SYSTEM,
      tools: toolbox.tools,
      messages,
    });

    usage.input += response.usage.input_tokens;
    usage.output += response.usage.output_tokens;
    usage.cacheRead += response.usage.cache_read_input_tokens ?? 0;
    usage.cacheWrite += response.usage.cache_creation_input_tokens ?? 0;
    modelServed = response.model;
    stopReason = response.stop_reason ?? "unknown";

    // Keep the full content (thinking blocks included) exactly as returned.
    messages.push({ role: "assistant", content: response.content });

    const text = response.content
      .filter((b): b is Anthropic.Beta.BetaTextBlock => b.type === "text")
      .map((b) => b.text)
      .join("\n")
      .trim();
    if (text) answer = text;

    if (response.stop_reason === "pause_turn") continue;
    if (response.stop_reason !== "tool_use") break;

    const calls = response.content.filter((b): b is Anthropic.Beta.BetaToolUseBlock => b.type === "tool_use");
    toolCalls += calls.length;
    // One result per call, all in a single user message.
    const results = await Promise.all(
      calls.map(async (block): Promise<Anthropic.Beta.BetaToolResultBlockParam> => {
        try {
          return await toolbox.call(block);
        } catch (e) {
          return {
            type: "tool_result",
            tool_use_id: block.id,
            is_error: true,
            content: `Tool failed: ${e instanceof Error ? e.message : String(e)}`,
            ...("toolset_name" in block && block.toolset_name ? { toolset_name: block.toolset_name as string } : {}),
          };
        }
      }),
    );
    messages.push({ role: "user", content: results });
    if (turns >= maxTurns) stopReason = "max_turns";
  }

  return { answer, seconds: (Date.now() - started) / 1000, usage, turns, toolCalls, stopReason, modelServed };
}
