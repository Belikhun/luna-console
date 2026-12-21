// Copyright (c) 2026 Belikhun. All rights reserved.
// Proprietary software: use, copying, modification and distribution are
// prohibited without written permission. See LICENSE at the repository root.

/**
 * The plan windows of the agent's account, read off the API's answers.
 *
 * A token from `claude setup-token` may only call the model, so Claude Code's
 * `/usage` read refuses it, and the SDK's `rate_limit_event` names only the
 * window closest to its limit. Every Messages answer to a subscription token
 * still carries all of them as `anthropic-ratelimit-unified-*` headers (5h,
 * 7d, and Fable's weekly `7d_oi`), so the subprocess is pointed at a loopback
 * relay that forwards each request untouched and keeps those headers.
 *
 * The headers are undocumented; every value is optional and parsed
 * defensively. Mapping checked against claude.ai's usage panel on 2026-12-14
 * (loomi-gateway's docs/upstream-metrics.md): utilization is a fraction,
 * resets are Unix seconds, and `7d_oi` comes only on answers to Fable
 * requests. On other models the same window shows only inside `usage-scopes`
 * under an opaque scope id, which a Fable answer names as its `claimed` one.
 */

import { randomBytes } from 'node:crypto';
import type { AgentUsageWindow } from '$shared/agent';

const PREFIX = 'anthropic-ratelimit-unified-';

/** Header name → window id, in the order the settings screen lists them. */
const WINDOWS: Array<[string, string]> = [
	['5h', 'five_hour'],
	['7d', 'seven_day'],
	['7d_oi', 'seven_day_fable']
];

const FABLE_ID = 'seven_day_fable';

/** Request headers never forwarded: the relay's own host, and hop-by-hop ones. */
const DROPPED_REQUEST = new Set(['host', 'connection', 'keep-alive', 'transfer-encoding', 'upgrade', 'proxy-connection']);

/** Response headers never passed back: Bun recomputes framing for the body it streams. */
const DROPPED_RESPONSE = new Set(['connection', 'keep-alive', 'transfer-encoding', 'content-length']);

interface RelayState {
	/** What the answers said, newest per window; held in memory, so a console restart forgets it */
	windows: Map<string, AgentUsageWindow>;

	/** The opaque `usage-scopes` id that is Fable's weekly window, once a Fable answer named it */
	fableScope: string | null;

	relay: { base: string; upstream: string } | null;
	relayFailed: boolean;
}

// kept on globalThis so a dev server's module reload neither forgets the windows nor binds a second relay
const STATE_KEY = Symbol.for('luna.agent.rateLimits');
const holder = globalThis as unknown as Record<symbol, RelayState | undefined>;
const state: RelayState = holder[STATE_KEY] ??= {
	windows: new Map(),
	fableScope: null,
	relay: null,
	relayFailed: false
};
const windows = state.windows;

interface Scope {
	usage_scope?: string;
	utilization?: number;
	resets_at?: number;
	at_limit?: boolean;
}

function readScopes(headers: Headers): { claimed: Scope | null; others: Record<string, Scope> } {
	try {
		const parsed = JSON.parse(headers.get(`${PREFIX}usage-scopes`) ?? '{}') as { claimed?: Scope; others?: Record<string, Scope> };

		return {
			claimed: parsed.claimed ?? null,
			others: parsed.others ?? {}
		};
	} catch {
		return { claimed: null, others: {} };
	}
}

function isoFromSeconds(value: number): string | null {
	if (!Number.isFinite(value) || value <= 0) {
		return null;
	}

	return new Date(value < 1e12 ? value * 1000 : value).toISOString();
}

function toStatus(value: string | null): AgentUsageWindow['status'] {
	if (value === 'allowed' || value === 'allowed_warning' || value === 'rejected') {
		return value;
	}

	return undefined;
}

/**
 * Fold one answer's headers into the windows. A refusal may name only the
 * window it hit, so a window missing from an answer keeps its last figure.
 */
export function noteRateLimitHeaders(headers: Headers): void {
	const now = Date.now();

	for (const [name, id] of WINDOWS) {
		const figure = headers.get(`${PREFIX}${name}-utilization`);
		const status = toStatus(headers.get(`${PREFIX}${name}-status`));

		if (figure === null && status !== 'rejected') {
			continue;
		}

		const fraction = figure === null
			? 1
			: Number(figure);

		if (!Number.isFinite(fraction)) {
			continue;
		}

		// upstream refuses only at the limit; the figure it last sent can sit just short of it
		const utilization = status === 'rejected'
			? Math.max(fraction, 1) * 100
			: fraction * 100;

		windows.set(id, {
			id,
			label: null,
			utilization,
			resetsAt: isoFromSeconds(Number(headers.get(`${PREFIX}${name}-reset`))),
			...(status ? { status } : {}),
			at: now
		});
	}

	const scopes = readScopes(headers);

	if (headers.has(`${PREFIX}7d_oi-utilization`)) {
		state.fableScope = scopes.claimed?.usage_scope ?? state.fableScope;

		return;
	}

	// on any other model, Fable's window rides along under the scope a Fable answer claimed;
	// before one has, a lone per-model scope is taken as Fable's, the only model with a weekly
	// window of its own today (checked 2026-12-21: the agent's account lists exactly one)
	const others = Object.keys(scopes.others);
	const scope = state.fableScope ?? (others.length === 1 ? others[0] : undefined);
	const seen = scope
		? scopes.others[scope]
		: undefined;

	if (!seen || typeof seen.utilization !== 'number') {
		return;
	}

	const previous = windows.get(FABLE_ID);
	const resetsAt = typeof seen.resets_at === 'number'
		? isoFromSeconds(seen.resets_at)
		: previous?.resetsAt ?? null;
	const status: AgentUsageWindow['status'] = typeof seen.at_limit === 'boolean'
		? seen.at_limit
			? 'rejected'
			: 'allowed'
		: previous?.status;

	windows.set(FABLE_ID, {
		id: FABLE_ID,
		label: null,
		utilization: seen.utilization * 100,
		resetsAt,
		...(status ? { status } : {}),
		at: now
	});
}

/**
 * Fold in a window the SDK reported on a turn. It arrives just after the
 * same answer's headers and often without a figure, so a missing figure
 * keeps the one the headers gave.
 */
export function noteRateLimitWindow(window: AgentUsageWindow): void {
	const known = windows.get(window.id);

	if (known && (known.at ?? 0) > (window.at ?? 0)) {
		return;
	}

	windows.set(window.id, {
		...window,
		utilization: window.utilization ?? known?.utilization ?? null,
		resetsAt: window.resetsAt ?? known?.resetsAt ?? null
	});
}

/** The windows seen so far that have not reset yet, the fixed ones first. */
export function observedWindows(): AgentUsageWindow[] {
	const now = Date.now();
	const order = WINDOWS.map(([, id]) => id);
	const live = [...windows.values()].filter((window) => {
		return !window.resetsAt || Date.parse(window.resetsAt) > now;
	});

	return live.sort((a, b) => {
		const left = order.indexOf(a.id);
		const right = order.indexOf(b.id);

		return (left === -1 ? order.length : left) - (right === -1 ? order.length : right);
	});
}

async function forward(request: Request, path: string, upstream: string): Promise<Response> {
	const url = new URL(request.url);
	const headers = new Headers();

	for (const [name, value] of request.headers) {
		if (!DROPPED_REQUEST.has(name.toLowerCase())) {
			headers.set(name, value);
		}
	}

	const hasBody = request.method !== 'GET' && request.method !== 'HEAD';
	const answer = await fetch(`${upstream}${path}${url.search}`, {
		method: request.method,
		headers,
		body: hasBody
			? request.body
			: undefined,
		redirect: 'manual',
		// the body goes back byte for byte, with the encoding the client asked for
		decompress: false,
		signal: request.signal
	} as RequestInit);

	try {
		noteRateLimitHeaders(answer.headers);
	} catch {
		// a header we cannot read never costs the agent its answer
	}

	const back = new Headers();

	for (const [name, value] of answer.headers) {
		if (!DROPPED_RESPONSE.has(name.toLowerCase())) {
			back.append(name, value);
		}
	}

	return new Response(answer.body, {
		status: answer.status,
		statusText: answer.statusText,
		headers: back
	});
}

function startRelay(): { base: string; upstream: string } | null {
	// a gateway in front of the API is still where the requests go; the relay only listens in
	const upstream = (process.env.ANTHROPIC_BASE_URL || 'https://api.anthropic.com').replace(/\/+$/, '');

	// a secret path keeps another local user from borrowing the relay as a forwarder
	const secret = randomBytes(16).toString('hex');
	const mount = `/${secret}`;

	const server = Bun.serve({
		hostname: '127.0.0.1',
		port: 0,
		// an answer streams for as long as the model writes it
		idleTimeout: 0,
		async fetch(request: Request): Promise<Response> {
			const path = new URL(request.url).pathname;

			if (path !== mount && !path.startsWith(`${mount}/`)) {
				return new Response('not found', { status: 404 });
			}

			try {
				return await forward(request, path.slice(mount.length), upstream);
			} catch (err) {
				const message = err instanceof Error
					? err.message
					: String(err);

				return Response.json(
					{ type: 'error', error: { type: 'api_error', message: `luna relay: ${message}` } },
					{ status: 502 }
				);
			}
		}
	});

	return { base: `http://127.0.0.1:${server.port}${mount}`, upstream };
}

/**
 * The base URL a Claude Code subprocess should call, so its answers' plan
 * headers are seen; null when the relay could not start, in which case the
 * subprocess calls the API directly as before.
 */
export function rateLimitRelay(): string | null {
	if (state.relay) {
		return state.relay.base;
	}

	if (state.relayFailed) {
		return null;
	}

	try {
		state.relay = startRelay();
	} catch (err) {
		state.relayFailed = true;
		console.error('agent: the rate-limit relay could not start', err);
	}

	return state.relay?.base ?? null;
}
