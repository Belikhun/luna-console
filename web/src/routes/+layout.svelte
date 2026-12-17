<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import '$lib/kit';
	import '../app.scss';
	import favicon from '$lib/assets/favicon.svg';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { browser, dev } from '$app/environment';
	import TerminalDrawer from '$lib/components/TerminalDrawer.svelte';
	import AgentPanel from '$lib/components/AgentPanel.svelte';
	import AccountAvatar from '$lib/components/AccountAvatar.svelte';
	import { Agent, startConsoleBridge } from '$lib/agent.svelte';
	import { keepSessionAlive } from '$lib/sessionkeepalive';
	import ShellGlyph from '@belikhun/luna-ui-kit/components/ShellGlyph.svelte';
	import GlobalSearch from '$lib/components/GlobalSearch.svelte';
	import TooltipHost from '@belikhun/luna-ui-kit/components/TooltipHost.svelte';
	import ConsoleShell from '@belikhun/luna-ui-kit/shell/ConsoleShell.svelte';
	import { activeItem, type NavSection } from '@belikhun/luna-ui-kit/shell/nav';
	import { buildCrumbs } from '@belikhun/luna-ui-kit/shell/crumbs';
	import ProgressBar from '@belikhun/luna-ui-kit/components/ProgressBar.svelte';
	import Icon from '@belikhun/luna-ui-kit/components/Icon.svelte';
	import LunaMark from '$lib/components/LunaMark.svelte';
	import Dropdown from '@belikhun/luna-ui-kit/components/Dropdown.svelte';
	import LanguagePicker from '@belikhun/luna-ui-kit/components/LanguagePicker.svelte';
	import type { ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import { del } from '$lib/api';
	import { INSTANCE_TAB_LABELS, isInstanceTab } from '$lib/components/instancetabs';
	import { crumbLabel } from '@belikhun/luna-ui-kit/crumbs.svelte';
	import { fmtBytes } from '@belikhun/luna-ui-kit/format';
	import { adoptAccountLanguage, t } from '$lib/i18n.svelte';
	import { tooltip } from '@belikhun/luna-ui-kit/tooltip.svelte';
	import { Authz } from '$lib/authz.svelte';
	import { actionPossible } from '$shared/iam/grammar';
	import { pageRuleFor } from '$lib/authz/pages';

	let { children, data } = $props();

	/**
	 * Screens that render on their own, without any of the chrome below.
	 *
	 * The sign-in page is reachable before there is a session, so the side nav,
	 * the global search, the terminal drawer and the host vitals all have nothing
	 * to talk to. The public page is the same case for a different reason: it is
	 * served to visitors who have no account and are not meant to learn that an
	 * operator's console exists behind it. A route group would express this too,
	 * but at the cost of moving every screen in the console into one.
	 *
	 * Matched on the route rather than on the pathname, exactly as the server's
	 * own gate is: on the public site's own domain the landing page is served at
	 * `/` by the `reroute` hook, and a pathname test would wrap it in the whole
	 * console chrome - side nav, search, terminal drawer - on the one page that
	 * must not show a stranger that any of it exists.
	 *
	 * A popped-out Mèo Béo window is bare for a third reason: the console is in
	 * the window it came from, and this one is only the chat.
	 */
	const bare = $derived(
		page.url.pathname === '/login' ||
			page.route.id === '/agent/window' ||
			page.route.id === '/public' ||
			(page.route.id ?? '').startsWith('/public/')
	);

	/** The signed-in account, resolved server-side in `+layout.server.ts`. */
	const account = $derived(data?.account ?? null);

	// the principal's policies ride with the account; the nav and the verbs read them
	$effect(() => {
		Authz.adopt(data?.principal ?? null);
	});

	/** Whether the account may open the screen a nav entry links to. */
	function canOpen(href: string): boolean {
		const rule = pageRuleFor(href);

		if (!rule) {
			return true;
		}

		// a filtered list opens for an account that could see any of its rows
		if (rule.listing) {
			return Authz.principal !== null && actionPossible(Authz.principal, rule.action);
		}

		return Authz.can(rule.action);
	}

	const canShell = $derived(Authz.principal !== null && Authz.can('shell:Execute'));

	$effect(() => {
		adoptAccountLanguage(account?.language);
	});

	/** host vitals are cheap but not free; poll them slowly */
	const HOST_POLL_MS = 60_000;

	interface HostInfo {
		/** the local daemon's name; the machine this console is attached to */
		name: string;
		root: string;
		disk: { totalBytes: number; usedBytes: number; freeBytes: number; mount: string } | null;
	}

	let host: HostInfo | null = $state(null);

	$effect(() => {
		// the sign-in screen has no session, so this poll would only ever 401
		if (bare) {
			return;
		}

		let alive = true;

		const load = async (): Promise<void> => {
			try {
				const res = await fetch('/api/host');

				if (alive && res.ok) {
					host = await res.json();
				}
			} catch {
				// chrome-only decoration; a failed poll just leaves the last value
			}
		};

		void load();

		const id = setInterval(load, HOST_POLL_MS);

		return () => {
			alive = false;
			clearInterval(id);
		};
	});

	$effect(() => {
		if (!bare) {
			Agent.boot();
		}
	});

	// every signed-in tab, bare ones included (a popped-out chat), keeps the
	// session from lapsing while it is open
	$effect(() => {
		if (!account) {
			return;
		}

		return keepSessionAlive();
	});

	// a popped-out Mèo Béo window asks the console in front of the operator to
	// take its screenshots and follow its navigation; every console window listens
	$effect(() => {
		if (bare) {
			return;
		}

		return startConsoleBridge();
	});

	let shellOpen = $state(false);
	let shellHeight = $state(320);

	const nav = $derived([
		{
			section: t('web.nav.instances'),
			items: [
				{ label: t('web.nav.instancesList'), href: '/instances', icon: 'server' },
				{ label: t('web.nav.serverSelector'), href: '/instances/selector', icon: 'grid' },
				{ label: t('web.nav.launchInstance'), href: '/instances/launch', icon: 'rocket' }
			]
		},
		{
			section: t('web.nav.observability'),
			items: [{ label: t('web.nav.monitoring'), href: '/monitoring', icon: 'chartLine' }]
		},
		{
			section: t('web.nav.players'),
			items: [
				{ label: t('web.nav.playersList'), href: '/players', icon: 'users' },
				{ label: t('web.nav.onlinePlayers'), href: '/players/online', icon: 'userPortrait' },
				{ label: t('web.nav.moderation'), href: '/players/moderation', icon: 'gavel' },
				{ label: t('web.nav.permissionGroups'), href: '/permissions', icon: 'key' }
			]
		},
		{
			section: t('web.nav.addons'),
			items: [
				{ label: t('web.nav.plugins'), href: '/plugins', icon: 'plug' },
				{ label: t('web.nav.mods'), href: '/mods', icon: 'puzzle' },
				{ label: t('web.nav.resourcePacks'), href: '/packs', icon: 'image' },
				{ label: t('web.nav.dataPacks'), href: '/datapacks', icon: 'box' },
				{ label: t('web.nav.addonGroups'), href: '/addons/groups', icon: 'layerGroup' }
			]
		},
		{
			section: t('web.nav.runtime'),
			items: [
				{ label: t('web.nav.javaRuntimes'), href: '/runtime/java', icon: 'microchip' },
				{ label: t('web.nav.javaProfiles'), href: '/runtime/profiles', icon: 'sliders' }
			]
		},
		{
			section: t('web.nav.networkProxy'),
			items: [
				{ label: t('web.nav.ports'), href: '/network', icon: 'sitemap' },
				{ label: t('web.nav.domains'), href: '/network/domains', icon: 'globe' },
				{ label: t('web.nav.firewall'), href: '/network/firewall', icon: 'shieldCheck' },
				{ label: t('web.nav.proxyRouting'), href: '/proxy', icon: 'route' }
			]
		},
		{
			section: t('web.nav.automation'),
			items: [
				{ label: t('web.nav.schedules'), href: '/schedules', icon: 'clock' },
				{ label: t('web.nav.environment'), href: '/environment', icon: 'key' }
			]
		},
		{
			section: t('web.nav.maintenance'),
			items: [{ label: t('web.nav.cleanup'), href: '/cleanup', icon: 'broom' }]
		},
		{
			section: t('web.nav.cluster'),
			items: [{ label: t('web.nav.machines'), href: '/machines', icon: 'hardDrive' }]
		},
		{
			section: t('web.nav.accessManagement'),
			items: [
				{ label: t('web.nav.iamDashboard'), href: '/console/iam', icon: 'grid2' },
				{ label: t('web.nav.iamUsers'), href: '/console/accounts', icon: 'userShield' },
				{ label: t('web.nav.iamGroups'), href: '/console/iam/groups', icon: 'users' },
				{ label: t('web.nav.iamPolicies'), href: '/console/iam/policies', icon: 'shieldCheck' },
				{ label: t('web.nav.iamSimulator'), href: '/console/iam/simulator', icon: 'flaskVial' },
				{ label: t('web.nav.resourcesTags'), href: '/console/resources', icon: 'tags' }
			]
		},
		{
			section: t('web.nav.console'),
			items: [
				{ label: t('web.nav.agent'), href: '/console/agent', icon: 'cat' },
				{ label: t('web.nav.mcp'), href: '/console/mcp', icon: 'plug' },
				{ label: t('web.nav.knowledge'), href: '/console/knowledge', icon: 'bookOpen' },
				{ label: t('web.nav.consoleLogs'), href: '/console/logs', icon: 'fileLines' }
			]
		}
	]);

	/** The nav minus every entry whose screen the account could not open; an emptied section goes too. */
	const visibleNav: NavSection[] = $derived(
		nav
			.map((group) => ({ title: group.section, items: group.items.filter((item) => canOpen(item.href)) }))
			.filter((group) => group.items.length > 0)
	);

	// the longest link that covers the path, so "Launch instance", "Online
	// players", "Domains" and each access management screen mark their own entry
	const activeNav = $derived(activeItem(visibleNav, page.url.pathname));

	/**
	 * The account menu, top right, as the console this is modelled on places it.
	 * "Your account" goes to the signed-in account's own detail screen, which is
	 * where its password, its access keys and its open sessions live; there is no
	 * separate profile screen holding a second copy of them.
	 */
	const accountMenu: ContextMenuItem[] = $derived(
		!account
			? []
			: [
					{ label: account.username, header: true },
					{
						label: t('web.layout.yourAccount'),
						icon: 'userPortrait',
						action: () => goto(`/console/accounts/${account.id}`)
					},
					...(canOpen('/console/accounts')
						? [{
								label: t('web.nav.accounts'),
								icon: 'userShield',
								action: () => goto('/console/accounts')
							}]
						: []),
					...(canOpen('/console/logs')
						? [{
								label: t('web.nav.consoleLogs'),
								icon: 'fileLines',
								action: () => goto('/console/logs')
							}]
						: []),
					{ separator: true },
					{ label: t('web.layout.signOut'), icon: 'rightFromBracket', color: 'danger', action: signOut }
				]
	);

	async function signOut(): Promise<void> {
		await del('/auth/session').catch(() => {});

		// a full load: the gate has to run again, and every layout on the far side of
		// it must be discarded rather than kept in the client's cache
		location.href = '/login';
	}

	/**
	 * Route patterns that have a page of their own.
	 *
	 * The crumb trail is derived from the URL, and **not every prefix of a URL is a
	 * page**: `/instances/<name>/plugins/<plugin>` is one, `/instances/<name>/plugins`
	 * is not - the addon list is a tab on the instance page. Linking every prefix
	 * blindly sent people to a 404, and that path was not the only one shaped like
	 * it: `/runtime` and `/addons` are both linked prefixes with no page either.
	 *
	 * Held as route ids so a dynamic segment matches structurally rather than by
	 * value. A page missing from this list only loses its crumb link, which is the
	 * safe direction to be wrong in - so add to it when you add a page, and nothing
	 * breaks if you forget.
	 */
	const PAGE_ROUTES = new Set([
		'/addons/groups',
		'/addons/groups/[name]',
		'/addons/groups/new',
		'/cleanup',
		'/console/accounts',
		'/console/accounts/[id]',
		'/console/accounts/[id]/edit',
		'/console/accounts/new',
		'/console/agent',
		'/console/iam',
		'/console/iam/activity',
		'/console/iam/groups',
		'/console/iam/groups/[name]',
		'/console/iam/groups/new',
		'/console/iam/policies',
		'/console/iam/policies/[name]',
		'/console/iam/policies/[name]/edit',
		'/console/iam/policies/new',
		'/console/iam/simulator',
		'/console/knowledge',
		'/console/knowledge/[id]',
		'/console/knowledge/new',
		'/console/logs',
		'/console/mcp',
		'/console/mcp/[id]',
		'/console/mcp/new',
		'/datapacks',
		'/environment',
		'/environment/[name]',
		'/environment/new',
		'/instances',
		'/instances/launch',
		'/instances/[name]',
		'/instances/[name]/[[tab]]',
		'/instances/[name]/plugins',
		'/instances/[name]/console',
		'/instances/[name]/files',
		'/instances/[name]/plugins/[plugin]',
		'/instances/[name]/players',
		'/instances/[name]/players/[player]',
		'/instances/selector',
		'/machines',
		'/machines/[name]',
		'/mods',
		'/network',
		'/network/domains',
		'/network/firewall',
		'/network/pools',
		'/packs',
		'/packs/[key]',
		'/packs/[key]/configure',
		'/permissions',
		'/permissions/[name]',
		'/permissions/[name]/edit',
		'/players',
		'/players/moderation',
		'/players/online',
		'/players/[player]',
		'/plugins',
		'/plugins/[name]',
		'/proxy',
		'/public',
		'/public/[instance]',
		'/runtime/java',
		'/runtime/profiles',
		'/runtime/profiles/new',
		'/schedules',
		'/schedules/new'
	]);

	/**
	 * Route literals named in the reader's language rather than by their
	 * title-cased slug, which is English and, for `iam`, not a word; AWS calls
	 * the groups screen "User groups". Keyed by route id, so a dynamic segment
	 * that happens to spell one of these is untouched.
	 */
	const ROUTE_LABELS: Record<string, string> = $derived({
		'/addons': t('web.nav.addons'),
		'/addons/groups': t('web.nav.addonGroups'),
		'/agent': t('web.nav.agent'),
		'/cleanup': t('web.nav.cleanup'),
		'/console': t('web.nav.console'),
		'/console/accounts': t('web.nav.accounts'),
		'/console/agent': t('web.nav.agent'),
		'/console/iam': t('web.nav.accessManagement'),
		'/console/iam/groups': t('web.nav.iamGroups'),
		'/console/iam/policies': t('web.nav.iamPolicies'),
		'/console/iam/simulator': t('web.nav.iamSimulator'),
		'/console/iam/activity': t('web.nav.iamActivity'),
		'/console/knowledge': t('web.nav.knowledge'),
		'/console/logs': t('web.nav.consoleLogs'),
		'/console/mcp': t('web.nav.mcp'),
		'/console/resources': t('web.nav.resourcesTags'),
		'/datapacks': t('web.nav.dataPacks'),
		'/environment': t('web.nav.environment'),
		'/instances': t('web.nav.instances'),
		'/instances/launch': t('web.nav.launchInstance'),
		'/instances/selector': t('web.nav.serverSelector'),
		'/instances/[name]/console': t('web.crumbs.console'),
		'/instances/[name]/files': t('web.crumbs.files'),
		'/instances/[name]/players': t('web.nav.players'),
		'/instances/[name]/plugins': t(INSTANCE_TAB_LABELS.plugins),
		'/machines': t('web.nav.machines'),
		'/monitoring': t('web.nav.monitoring'),
		'/mods': t('web.nav.mods'),
		'/network': t('web.crumbs.network'),
		'/network/domains': t('web.nav.domains'),
		'/network/firewall': t('web.nav.firewall'),
		'/network/pools': t('web.crumbs.pools'),
		'/packs': t('web.nav.resourcePacks'),
		'/permissions': t('web.nav.permissionGroups'),
		'/players': t('web.nav.players'),
		'/players/moderation': t('web.nav.moderation'),
		'/players/online': t('web.nav.onlinePlayers'),
		'/plugins': t('web.nav.plugins'),
		'/proxy': t('web.nav.proxyRouting'),
		'/public': t('web.crumbs.public'),
		'/runtime': t('web.nav.runtime'),
		'/runtime/java': t('web.nav.javaRuntimes'),
		'/runtime/profiles': t('web.nav.javaProfiles'),
		'/schedules': t('web.nav.schedules')
	});

	// the verbs that recur under several screens, by their literal segment
	const SEGMENT_LABELS: Record<string, string> = $derived({
		new: t('web.crumbs.new'),
		edit: t('web.crumbs.edit'),
		configure: t('web.crumbs.configure')
	});

	/**
	 * An instance tab is a path segment whose slug is not its name: `respacks` is
	 * "Resource packs". It is the one dynamic segment with a name of its own, so
	 * it is looked up rather than shown as typed.
	 */
	function instanceTabLabel(path: string): string | undefined {
		if (page.route.id !== '/instances/[name]/[[tab]]') {
			return undefined;
		}

		const tab = /^\/instances\/[^/]+\/([^/]+)$/.exec(path)?.[1];

		return tab !== undefined && isInstanceTab(tab)
			? t(INSTANCE_TAB_LABELS[tab])
			: undefined;
	}

	// A label the screen has lent wins over everything: the addon tab is called
	// "Plugins" or "Mods" depending on the instance's software, and only the
	// screen knows which.
	const crumbs = $derived(
		buildCrumbs({
			pathname: page.url.pathname,
			routeId: page.route.id,
			root: { label: 'Luna', href: '/' },
			pageRoutes: PAGE_ROUTES,
			routeLabels: ROUTE_LABELS,
			segmentLabels: SEGMENT_LABELS,
			lent: (path) => crumbLabel(path) ?? instanceTabLabel(path)
		})
	);
</script>

<svelte:head>
	<link rel="icon" href={favicon} />
	<title>Luna Console</title>
</svelte:head>

{#if bare}
	{@render children?.()}
	<TooltipHost />
{:else}
	<ConsoleShell
		nav={visibleNav}
		active={activeNav}
		{crumbs}
		navTitle={t('web.layout.navTitle')}
		homeHref="/instances"
		asideWidth={Agent.open && browser ? Agent.width : 0}
		drawerHeight={shellOpen && canShell && browser ? shellHeight : 0}
	>
		{#snippet brand()}
			<a class="brand" href="/instances">
				<LunaMark size="1.5rem" glyph="1rem" />
				<span class="dim-sep">|</span>
				<span class="logo"><Icon name="cube" size="1.125rem" style="solid" /></span>
				<!-- the name says which console this is: a dev server and the real one
				     look identical otherwise, and acting on the wrong one is the mistake
				     worth spending a word of chrome to prevent -->
				<b class:dev>{dev ? 'luna-dev' : 'luna'}</b><span class="dim-sep">|</span><span
					class="sub">Luna Cluster Console</span
				>
			</a>
			<GlobalSearch />
		{/snippet}

		{#snippet region()}
			{#if host?.disk}
				{@const disk = host.disk}
				<span
					class="disk"
					use:tooltip={{
						content: t('web.layout.diskTooltip', {
							used: fmtBytes(disk.usedBytes),
							total: fmtBytes(disk.totalBytes),
							mount: disk.mount,
							free: fmtBytes(disk.freeBytes)
						}),
						position: 'bottom'
					}}
				>
					<ProgressBar
						compact
						transition={false}
						width="12rem"
						value={disk.usedBytes}
						max={disk.totalBytes}
						color="auto"
						right={t('web.layout.diskFree', { free: fmtBytes(disk.freeBytes) })}
					/>
				</span>
				<span class="regdiv"></span>
			{/if}
			<span class="where" use:tooltip={{ content: `${host?.name ?? '–'} · ${host?.root ?? '–'}` }}>
				<Icon name="hardDrive" size="0.875rem" style="solid" />
				<span class="host">{host?.name ?? '–'}</span>
				<span class="root">· {host?.root ?? '–'}</span>
			</span>
			<span class="regdiv"></span>
			<button
				type="button"
				class="agentbtn"
				class:on={Agent.open}
				aria-label={t('web.layout.agentToggle')}
				use:tooltip={{ content: t('web.layout.agentToggle') }}
				onclick={() => Agent.toggle()}
			>
				<img class="cat" src="/agent/meo-beo.webp" alt="" />
				Mèo Béo
			</button>
			{#if account}
				<span class="regdiv"></span>
				<span class="who">
					<Dropdown label={account.username} menu={accountMenu}>
						{#snippet leading()}
							<AccountAvatar account={account} size="1.25rem" />
						{/snippet}
					</Dropdown>
				</span>
			{/if}
		{/snippet}

		{#snippet status()}
			{#if canShell}
				<button type="button" class="shellbtn" onclick={() => (shellOpen = !shellOpen)}>
					<ShellGlyph size="0.8125rem" /> {t('web.layout.terminal')}
				</button>
				<span class="statusdiv"></span>
			{/if}
		{/snippet}

		{#snippet statusEnd()}
			<LanguagePicker />
			<span class="statusdiv"></span>
			<span class="dim">{t('web.layout.footer')} <a href="https://github.com/belikhun" target="_blank">belikhun</a></span>
		{/snippet}

		{#snippet drawer()}
			{#if shellOpen && canShell && browser}
				<TerminalDrawer
					bind:height={shellHeight}
					user={account?.username ?? 'root'}
					onclose={() => (shellOpen = false)}
				/>
			{/if}
		{/snippet}

		{#snippet aside()}
			{#if Agent.open && browser}
				<AgentPanel {account} />
			{/if}
		{/snippet}

		{@render children?.()}
	</ConsoleShell>
{/if}

<style lang="scss">
	// chrome link, so it opts out of the global in-content underline
	.brand {
		color: #fff;
		font-size: 1rem;
		display: flex;
		align-items: center;
		gap: 0.5rem;
		flex: none;

		&,
		&:hover {
			text-decoration: none;
		}

		// a dev console must not be mistakeable for the production one at a glance
		b.dev {
			color: var(--warning);
		}

		.sub {
			color: var(--text);
			font-size: 0.875rem;
			font-weight: 300;
		}
	}

	.logo {
		color: var(--primary);
		display: inline-flex;
	}

	.dim-sep {
		color: #414d5c;
		margin: 0 0.125rem;
		font-weight: 300;
	}

	// the cluster root is long; it shortens to an ellipsis, then to the machine's
	// name alone
	:global(.region) .where {
		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		min-width: 0;

		.host {
			flex: none;

			@include below($bp-medium) {
				display: none;
			}
		}

		.root {
			@include ellipsis;

			min-width: 0;

			@include below(90rem) {
				display: none;
			}
		}
	}

	.disk {
		display: inline-flex;
		align-items: center;
		font-size: 0.6875rem;

		// on a narrow screen the meter and its divider make room for the account menu
		@include below($bp-medium) {
			display: none;

			+ .regdiv {
				display: none;
			}
		}
	}

	.regdiv {
		width: var(--hairline);
		height: 1rem;
		background: var(--border-nav);
	}

	// the account menu sits in chrome, not in a content panel, so its trigger is
	// pulled down to the bar's own type scale rather than the button metric
	// the account menu is a bare trigger: no outline and no fill, just the
	// account's picture, its name and the caret, tinted only on hover
	.who :global(.trigger) {
		height: 1.5rem;
		gap: 0.5rem;
		padding: 0 0.375rem 0 0.25rem;
		border: none;
		border-radius: var(--radius-input);
		background: transparent;
		color: var(--text-heading);
		font-size: 0.75rem;
		font-weight: 600;

		&:hover,
		&:global(.open) {
			background: var(--bg-hover);
		}
	}

	.who :global(.trigger .avatar) {
		height: 1.25rem;
		width: 1.25rem;
	}

	// an avatar chip: a filled pill with no outline, the avatar its round left
	// end, so it reads as "someone you can open" rather than as another button
	.agentbtn {
		@include bare-button;

		display: inline-flex;
		align-items: center;
		gap: 0.5rem;
		height: 1.5rem;
		padding: 0 0.75rem 0 0;
		border-radius: 0.75rem;
		background: var(--bg-hover);
		color: var(--text-heading);
		font-family: var(--font);
		font-size: 0.75rem;
		font-weight: 600;
		white-space: nowrap;

		.cat {
			height: 100%;
			aspect-ratio: 1;
			border-radius: 50%;
			object-fit: cover;
		}

		&:hover {
			background: color-mix(in srgb, var(--text-heading) 16%, transparent);
		}

		// open: the panel's chip takes Luna's violet, the same tint the
		// welcome screen writes the name in
		&.on {
			background: color-mix(in srgb, var(--src-luna) 24%, transparent);
			color: #fff;
		}

		&:focus-visible {
			@include focus-ring;
		}
	}

	.shellbtn {
		@include bare-button;

		color: var(--text);
		font-size: 0.6875rem;
		font-weight: 400;
		display: inline-flex;
		align-items: center;
		gap: 0.375rem;
		height: 100%;
		padding: 0 0.5rem;

		&:hover {
			color: var(--link);
		}
	}

	.statusdiv {
		width: 0.1rem;
		height: 1rem;
		background: var(--border);
	}
</style>
