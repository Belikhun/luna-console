// Copyright (c) 2026 Belikhun. All rights reserved.
// Proprietary software: use, copying, modification and distribution are
// prohibited without written permission. See LICENSE at the repository root.

import adapter from '@sveltejs/adapter-node';
import { sveltekit } from '@sveltejs/kit/vite';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';
import { defineConfig } from 'vite';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { lunaUiKit } from '@belikhun/luna-ui-kit/vite';

/** every `<style lang="scss">` block gets the shared partial for free */
const STYLE_ROOT = resolve(import.meta.dirname, 'src/lib/styles');

/**
 * The dev server keeps its generated route manifest in its own directory.
 * `vite build` and `svelte-check` both regenerate SvelteKit's `outDir`, and
 * doing that underneath a running dev server leaves its client node table
 * pointing at the wrong `+page.svelte` — pages then load as unrelated routes
 * until it is restarted. Separate directories make the two safe to run at once.
 */
/**
 * The agent SDK this console is built with, and the Claude Code build its
 * manifest pairs with. Neither file is in the package's exports, so they are
 * read here and baked in, which is what lets the settings screen say which
 * binary an upgrade should install.
 */
function agentSdkFacts(): { version: string; claude: string } {
	const dir = resolve(import.meta.dirname, 'node_modules/@anthropic-ai/claude-agent-sdk');

	try {
		const pkg = JSON.parse(readFileSync(resolve(dir, 'package.json'), 'utf8')) as { version?: string };
		const manifest = JSON.parse(readFileSync(resolve(dir, 'manifest.json'), 'utf8')) as { version?: string };

		return { version: pkg.version ?? '', claude: manifest.version ?? '' };
	} catch {
		return { version: '', claude: '' };
	}
}

const AGENT_SDK = agentSdkFacts();

export default defineConfig(({ command }) => ({
	define: {
		__AGENT_SDK_VERSION__: JSON.stringify(AGENT_SDK.version),
		__AGENT_SDK_CLAUDE__: JSON.stringify(AGENT_SDK.claude)
	},

	plugins: [
		// the kit's fonts, copied into `static/` so `/AlbulaPro/` and `/FontAwesome/`
		// keep their URLs; LUNA_UI_KIT_DEV=<checkout> serves an unreleased kit
		lunaUiKit(),
		sveltekit({
			outDir: command === 'serve' ? '.svelte-kit-dev' : '.svelte-kit',
			compilerOptions: {
				// Force runes mode for the project, except for libraries. Can be removed in svelte 6.
				runes: ({ filename }) =>
					filename.split(/[/\\]/).includes('node_modules') ? undefined : true
			},
			adapter: adapter(),
			preprocess: vitePreprocess(),
			alias: {
				// routes talk to the daemon: $core is the client bridge mirroring
				// the core modules over the daemon socket (DESIGN.md §4.3)
				$core: resolve(import.meta.dirname, '../src/client/core'),
				$client: resolve(import.meta.dirname, '../src/client'),
				// pure logic both sides need — safe to import from a component, unlike
				// $core, which reaches the daemon over a unix socket
				$shared: resolve(import.meta.dirname, '../src/shared')
			}
		})
	],

	build: {
		// Vite leaves SSR output unminified by default, which is wrong for us: the
		// server bundle is what ships inside the container image, and unminified it
		// carries every JSDoc block, every `//` comment and a `//#region src/…`
		// marker per module — the source tree's layout and intent, published.
		minify: true
	},

	css: {
		preprocessorOptions: {
			scss: {
				loadPaths: [STYLE_ROOT],
				additionalData: '@use \'shared\' as *;\n'
			}
		}
	},

	server: {
		fs: {
			// allow the dev server to import ../src/core
			allow: [resolve(import.meta.dirname, '..')]
		},
		// a dev server reached through a reverse proxy on a public name needs that
		// name allowed, or Vite's host check answers 403; comma-separated
		...(process.env.LUNA_DEV_HOSTS
			? { allowedHosts: process.env.LUNA_DEV_HOSTS.split(',').map((host) => host.trim()) }
			: {})
	}
}));
