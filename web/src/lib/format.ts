// Copyright (c) 2026 Belikhun. All rights reserved.
// Proprietary software: use, copying, modification and distribution are
// prohibited without written permission. See LICENSE at the repository root.

// The general formatters (durations, sizes, times) are the UI kit's
// (`@belikhun/luna-ui-kit/format`); these are the console's own.

/** A token count the way model windows are quoted: 950, 84.2k, 1.2M. */
export function fmtTokens(n: number): string {
	if (n < 1000) {
		return String(Math.round(n));
	}

	if (n < 1_000_000) {
		const thousands = n / 1000;

		return `${thousands >= 100 ? thousands.toFixed(0) : thousands.toFixed(1)}k`;
	}

	return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1)}M`;
}

/**
 * Ceiling a per-instance CPU figure is measured against, percent.
 *
 * An instance's CPU is percent of *one* core, so a threaded server reads well
 * past 100: a 366% survival backend is nearly four cores' worth of work, not a
 * fault. A bar scaled to 100 pegs from the second busy thread onwards and then
 * reports every busy server as identical, so the denominator is the machine's
 * whole capacity instead.
 *
 * @param cores cores of the machine the instance runs on; unknown counts as one,
 *   which keeps the old single-core scale rather than inventing headroom
 * @returns the maximum to give a gauge, always at least 100
 */
export function cpuCeiling(cores: number | null | undefined): number {
	return Math.max(1, Number(cores) || 1) * 100;
}

/** A CPU percentage as shown: one decimal, so a busy server is not rounded flat. */
export function fmtCpuPct(value: number): string {
	return `${Math.round(value * 10) / 10}%`;
}
