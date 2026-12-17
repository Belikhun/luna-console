// Copyright (c) 2026 Belikhun. All rights reserved.
// Proprietary software: use, copying, modification and distribution are
// prohibited without written permission. See LICENSE at the repository root.

/**
 * The console's scroll rule (docs/style.md, "Scrolling"): every scrolling area
 * is the UI kit's ScrollableContainer, never a native `overflow: auto` or
 * `scroll` box. The few boxes that cannot hold a component (rendered markdown,
 * a textarea, xterm's own host) say why in a `// native scroll:` comment on the
 * line above the declaration, and only those pass.
 */

import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

const WEB_SRC = resolve(import.meta.dir, '../../web/src');

/** `overflow`, `overflow-x` or `overflow-y` set to `auto` or `scroll`, in either value of the pair */
const NATIVE_SCROLL = /overflow(?:-[xy])?\s*:[^;{}]*\b(?:auto|scroll)\b/;

/** The comment that excuses the declaration under it */
const EXCUSE = /\/\/\s*native scroll:\s*\S/;

function styledFiles(dir: string): string[] {
	return readdirSync(dir).flatMap((name) => {
		const path = join(dir, name);

		if (statSync(path).isDirectory()) {
			return styledFiles(path);
		}

		return /\.(svelte|scss|css)$/.test(name) ? [path] : [];
	});
}

describe('console scrolling', () => {
	test('nothing scrolls natively without a reason', () => {
		const native: string[] = [];

		for (const file of styledFiles(WEB_SRC)) {
			const lines = readFileSync(file, 'utf8').split(/\r?\n/);

			lines.forEach((line, index) => {
				if (!NATIVE_SCROLL.test(line) || /^\s*\/\//.test(line)) {
					return;
				}

				if (!EXCUSE.test(lines[index - 1] ?? '')) {
					native.push(`${file.slice(WEB_SRC.length + 1)}:${index + 1}: ${line.trim()}`);
				}
			});
		}

		expect(native).toEqual([]);
	});

	test('the pattern catches every spelling and leaves clipping alone', () => {
		for (const rule of ['overflow: auto;', 'overflow-y: auto;', 'overflow-x: scroll;', 'overflow: hidden auto;']) {
			expect(NATIVE_SCROLL.test(rule)).toBe(true);
		}

		for (const rule of ['overflow: hidden;', 'overflow-x: clip;', 'overflow: visible;']) {
			expect(NATIVE_SCROLL.test(rule)).toBe(false);
		}
	});
});
