// Copyright (c) 2026 Belikhun. All rights reserved.
// Proprietary software: use, copying, modification and distribution are
// prohibited without written permission. See LICENSE at the repository root.

/**
 * Mèo Béo's permission modes, shared by the console's runner and its panel.
 *
 * A mode only decides **when the operator is asked**; what the agent can reach
 * at all is its MCP token's scope, in every mode, bypass included.
 *
 * - `manual`: every tool call waits for the operator, even a read.
 * - `auto`: every call runs on its own. The ones the catalog marks destructive
 *   (stop, restart, console commands, removals, shells) are first put to a
 *   reviewer model, which approves or rejects each against what the person
 *   asked for; nobody is waited on. The default.
 * - `plan`: reads run, changes are refused outright, and the agent answers with
 *   a plan instead of acting.
 * - `bypass`: every tool in scope runs without asking. It can be switched off
 *   for the whole console in the agent settings.
 */

export const AGENT_MODES = ["manual", "auto", "plan", "bypass"] as const;

export type AgentMode = typeof AGENT_MODES[number];

export const DEFAULT_AGENT_MODE: AgentMode = "auto";

/**
 * The SDK's built-in question tool, the one tool the agent has besides luna's:
 * it asks the operator to pick from a few options (or type their own) and
 * waits for the answer. It reaches nothing on the cluster. Auto has no one
 * watching by design, so there it is withheld and the agent decides itself.
 */
export const AGENT_ASK_TOOL = "AskUserQuestion";

/**
 * The agent's look at the operator's screen: the panel that owns the run renders
 * the console as it stands in that browser and posts the image back. Like the
 * question, it lives in the console's runner rather than among luna's MCP tools,
 * because only the browser can see it. It reads and changes nothing, so it runs
 * unasked everywhere but Manual.
 */
export const AGENT_SCREENSHOT_TOOL = "console_screenshot";

/**
 * The agent's hand on the operator's screen: it opens a console page in the
 * browser following the run, to show them something or take them to where a
 * fix lives. It changes nothing but what they are looking at, so like the
 * screenshot it runs unasked everywhere but Manual.
 */
export const AGENT_NAVIGATE_TOOL = "console_navigate";

/**
 * The agent handing the operator a file to download from the chat: one it wrote
 * in its scratch folder (copied, so the download stays what was shared), or a
 * file on an instance (linked, so it downloads with the reader's own
 * permissions). It changes nothing anywhere, so it runs unasked everywhere but
 * Manual.
 */
export const AGENT_SHARE_TOOL = "console_share_file";

/** The console tools that act on the operator's browser rather than the cluster. */
export const AGENT_SCREEN_TOOLS: readonly string[] = [AGENT_SCREENSHOT_TOOL, AGENT_NAVIGATE_TOOL];

/**
 * The agent's own scheduling: work handed to the background and triggers that
 * wait for something to happen, each reported back into the conversation when
 * it settles. Managing them changes nothing on the cluster (a background task
 * runs only a tool the mode would run unasked anyway), so like the screen tools
 * they run unasked everywhere but Manual.
 */
export const AGENT_TASK_TOOLS: readonly string[] = [
	"task_start",
	"task_list",
	"task_cancel",
	"trigger_create",
	"trigger_list",
	"trigger_cancel",
];

/**
 * Claude Code's own file tools, kept for the agent's scratch folder: the runner's
 * hook refuses any path outside it, so they reach nothing on the cluster and,
 * like the screen and background tools, run unasked everywhere but Manual.
 */
export const AGENT_SCRATCH_TOOLS: readonly string[] = ["Read", "Write", "Edit", "Glob", "Grep"];

/**
 * The SDK's subagent tool: the agent hands a self-contained job to a helper
 * that works in a context of its own and answers once. The helper's own tool
 * calls go through the same approval as the agent's, so launching one asks
 * nobody; only what it then does may.
 */
export const AGENT_SUBAGENT_TOOL = "Agent";

/**
 * The SDK's checklist tool: the agent keeps a short list of the steps of a
 * longer job, which the chat shows above the composer as it ticks them off.
 */
export const AGENT_TODO_TOOL = "TodoWrite";

/**
 * The SDK's tool lookup: most of the catalog reaches the model as names only
 * (`MCP_UPFRONT_TOOLS` is the rest), and this fetches a tool's schema when the
 * model wants it. It reaches nothing, so it never asks and the chat never shows it.
 */
export const AGENT_LOOKUP_TOOL = "ToolSearch";

/** Claude Code's tools for organising the agent's own work; neither reaches the cluster. */
export const AGENT_WORK_TOOLS: readonly string[] = [AGENT_SUBAGENT_TOOL, AGENT_TODO_TOOL];

/** The console's own tools, which never reach the cluster themselves. */
export const AGENT_LOCAL_TOOLS: readonly string[] = [
	...AGENT_SCREEN_TOOLS,
	AGENT_SHARE_TOOL,
	...AGENT_TASK_TOOLS,
	...AGENT_SCRATCH_TOOLS,
	...AGENT_WORK_TOOLS
];

/** One step of the agent's checklist, as `TodoWrite` carries it. */
export interface AgentTodo {
	content: string;
	status: "pending" | "in_progress" | "completed";
	activeForm: string;
}

/** The checklist a `TodoWrite` call set, or null when its input is not one. */
export function readTodos(input: unknown): AgentTodo[] | null {
	const list = (input as { todos?: unknown } | null)?.todos;

	if (!Array.isArray(list)) {
		return null;
	}

	return list
		.filter((item): item is AgentTodo => typeof item === "object" && item !== null && typeof item.content === "string")
		.map((item) => ({
			content: item.content,
			status: item.status === "completed" || item.status === "in_progress"
				? item.status
				: "pending",
			activeForm: typeof item.activeForm === "string"
				? item.activeForm
				: item.content,
		}));
}

/**
 * Whether a path is a console page the agent may open: same-origin, absolute,
 * and not an API route, so it can only ever move the operator between screens.
 */
export function isConsolePath(path: string): boolean {
	return /^\/(?![\/\\])[^\s]*$/.test(path)
		&& !/^\/api(\/|$|\?)/.test(path)
		&& path.length <= 500;
}

/**
 * What Auto's reviewer made of one call: `pending` while it decides, then its
 * verdict and the reason it gave. `failed` marks a refusal the reviewer could
 * not decide (an error, a timeout, an answer it could not read).
 */
export interface AgentReview {
	decision: "pending" | "approve" | "reject";
	reason?: string;
	model?: string;
	failed?: boolean;
}

/** Whether the agent may stop and ask the operator a question in a mode. */
export function agentCanAsk(mode: AgentMode): boolean {
	return mode !== "auto";
}

/** Whether a value names a mode. */
export function isAgentMode(value: unknown): value is AgentMode {
	return typeof value === "string" && (AGENT_MODES as readonly string[]).includes(value);
}

/** One plan rate-limit window: how much of it is used and when it starts over. */
export interface AgentUsageWindow {
	/** `five_hour`, `seven_day`, `seven_day_opus`, … or `model` for a per-model weekly window */
	id: string;
	/** The server's own name for a per-model window; null for the fixed ones */
	label: string | null;
	/** Percent used, 0-100 */
	utilization: number | null;
	resetsAt: string | null;
	/** How the last answer stood against it, when the window was seen on a turn */
	status?: 'allowed' | 'allowed_warning' | 'rejected';
	/** When it was seen on a turn; absent when read from the plan */
	at?: number;
}

/** What the credential's account has left, as Claude Code's `/usage` reads it. */
export interface AgentUsage {
	/** False for an API key, which has no plan limits to read, and before anything was seen */
	available: boolean;
	/** `plan`: read as Claude Code's /usage does; `observed`: reported on the agent's own turns */
	source: 'plan' | 'observed';
	subscription: string | null;
	email: string | null;
	organization: string | null;
	windows: AgentUsageWindow[];
	extra: { enabled: boolean; limit: number | null; used: number | null; utilization: number | null; currency: string | null } | null;
	at: number;
	error?: string;
}
