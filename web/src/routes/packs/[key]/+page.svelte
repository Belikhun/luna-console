<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t } from '$lib/i18n.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { instanceTabPath } from '$lib/components/instancetabs';
	import { api, post, fileToBase64 } from '$lib/api';
	import { fmtBytes, fmtDateTime, fmtDuration } from '@belikhun/luna-ui-kit/format';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import ResourceMeta from '$lib/components/ResourceMeta.svelte';
	import OwnerCell from '$lib/components/OwnerCell.svelte';
	import { loadOneResourceMeta } from '$lib/resourcemeta.svelte';
	import type { ResourceView } from '$core/resources';
	import Tabs from '@belikhun/luna-ui-kit/components/Tabs.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import Modal from '@belikhun/luna-ui-kit/components/Modal.svelte';
	import Select from '@belikhun/luna-ui-kit/components/Select.svelte';
	import Flash from '@belikhun/luna-ui-kit/components/Flash.svelte';
	import FileDrop from '$lib/components/FileDrop.svelte';
	import Dropdown from '@belikhun/luna-ui-kit/components/Dropdown.svelte';
	import StatusBadge from '@belikhun/luna-ui-kit/components/StatusBadge.svelte';
	import InfoGrid from '@belikhun/luna-ui-kit/components/InfoGrid.svelte';
	import ResourceIdValue from '@belikhun/luna-ui-kit/components/ResourceIdValue.svelte';
	import type { InfoCell } from '@belikhun/luna-ui-kit/components/grid';
	import OverviewBar from '@belikhun/luna-ui-kit/components/OverviewBar.svelte';
	import OverviewCell from '@belikhun/luna-ui-kit/components/OverviewCell.svelte';
	import DataTable from '@belikhun/luna-ui-kit/components/DataTable.svelte';
	import DateTime from '@belikhun/luna-ui-kit/components/DateTime.svelte';
	import type { Column } from '@belikhun/luna-ui-kit/components/table';
	import { menuGroups } from '@belikhun/luna-ui-kit/components/contextmenu';
	import type { ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import ChartPanel from '@belikhun/luna-ui-kit/components/ChartPanel.svelte';
	import TimeSeriesChart from '@belikhun/luna-ui-kit/components/TimeSeriesChart.svelte';
	import type { Series } from '@belikhun/luna-ui-kit/components/chart';
	import Icon from '@belikhun/luna-ui-kit/components/Icon.svelte';
	import BrandLink from '$lib/components/BrandLink.svelte';
	import { ADDON_PROVIDERS } from '$lib/components/addons';
	import RefreshControl from '@belikhun/luna-ui-kit/components/RefreshControl.svelte';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';
	import { resourceId } from '$shared/iam/resources';

	/**
	 * One resource pack in full. The four sections answer the four questions an
	 * operator actually has when a pack misbehaves: is the file right (contents),
	 * can a client fetch it (delivery), who is supposed to get it (backends), and
	 * who actually has it (players + traffic).
	 *
	 * Each section comes from a different place and any of them can be
	 * unavailable; a stopped proxy, an unreadable access log, an older
	 * LunaPackLoader. Unavailable is rendered as unavailable, never as zero.
	 */

	/** How many characters of a digest identify it on screen. */
	const HASH_CHARS = 16;

	/** ms; under this, "3 seconds ago" is noise and the clocks may disagree anyway */
	const JUST_NOW_MS = 5_000;

	const key = $derived(page.params.key);

	let detail: any = $state(null);
	let tab = $state('overview');

	// who added the pack, for the summary; the Tags tab loads its own copy
	let ownerMeta = $state<ResourceView | null>(null);

	$effect(() => {
		const target = `luna:pack/${key}`;

		ownerMeta = null;
		void loadOneResourceMeta(target).then((view) => {
			if (target === `luna:pack/${key}`) {
				ownerMeta = view;
			}
		});
	});
	let loading = $state(true);
	let lastUpdated: number | null = $state(null);
	let busy = $state('');

	/**
	 * Reachability is the daemon's stored answer on every load; measuring it is
	 * an outbound request to the public pack host, which is not something a page
	 * tick should trigger. `retest` asks for a fresh measurement; the daemon also
	 * re-measures on its own when the proxy logs a failed load.
	 */
	async function load(retest = false): Promise<void> {
		loading = true;

		try {
			const res = await api(
				`/respacks/${encodeURIComponent(key ?? '')}/detail${retest ? '?retest=1' : ''}`
			);

			detail = res.detail;
			lastUpdated = Date.now();
		} catch (err) {
			Notify.error(t('web.common.loadFailedNamed', { name: key ?? '' }), { detail: (err as Error).message });
		}

		loading = false;
	}

	onMount(() => {
		void load();
	});

	/** Re-measure the pack URL now, on the operator's say-so. */
	const retest = () =>
		run('retest', t('web.packDetail.testing', { url: detail?.url ?? key }), async () => {
			await load(true);

			const reach = detail.reachability;

			if (!reach.checked) {
				return reach.problem ?? 'there is nothing to test';
			}

			return reach.ok
				? `HTTP ${reach.status} in ${reach.elapsedMs}ms` +
						(reach.sizeMatches === false ? '; but the served size differs from the zip on disk' : '')
				: (reach.problem ?? `HTTP ${reach.status}`);
		});

	const pack = $derived(detail?.pack);

	/** The pack's headline state, as the header badge. */
	const stateBadge = $derived.by(() => {
		if (!pack) {
			return { state: 'unknown', label: t('web.packDetail.loading'), detail: undefined };
		}

		// a plugin's runtime registration is a registration: the pack is served,
		// there is simply no file of luna's behind it
		if (pack.registration === 'dynamic') {
			return {
				state: pack.enabled ? 'ok' : 'stopped',
				label: pack.enabled ? 'Enabled' : 'Disabled',
				detail:
					"registered by a plugin at runtime; its priority, rules and enablement are the plugin's"
			};
		}

		if (pack.registration === 'unknown') {
			return {
				state: 'unknown',
				label: t('web.packDetail.registrationUnknown'),
				detail:
					'no definition on disk, and the proxy is not answering; a plugin may register it at runtime'
			};
		}

		if (!pack.defFile) {
			return {
				state: 'warning',
				label: t('web.packDetail.unregistered'),
				detail: t('web.packDetail.theZipExistsButNo')
			};
		}

		if (!pack.present) {
			return {
				state: 'failed',
				label: t('web.packDetail.fileMissing'),
				detail: t('web.packDetail.missingFileDetail', { file: pack.filename })
			};
		}

		return pack.enabled
			? { state: 'ok', label: t('web.packDetail.enabled'), detail: undefined }
			: { state: 'stopped', label: t('web.packDetail.disabled'), detail: t('web.packDetail.theProxyDoesNotOffer') };
	});

	/** Run one pack operation behind a loading flash, then reload the view. */
	async function run(label: string, pending: string, fn: () => Promise<string>): Promise<void> {
		busy = label;

		const note = Notify.loading(pending);

		try {
			const message = await fn();

			note.set({ level: 'success', message, closeable: true });

			await load();
		} catch (err) {
			note.set({
				level: 'error',
				message: t('web.catalog.opFailed', { operation: pending.replace(/…$/, '') }),
				detail: (err as Error).message,
				closeable: true
			});
		}

		busy = '';
	}

	/** Send the proxy a reload; the returned text feeds the notification. */
	async function sendReload(): Promise<string> {
		const res = await post('/respacks/reload');

		return res.sent
			? 'Reload sent to the proxy; the change is live.'
			: 'The proxy is not running; the change applies on its next boot.';
	}

	const doReload = () => run('reload', t('web.packs.reloading'), sendReload);

	/**
	 * Ask Modrinth whether this pack has a newer version. A named pack is checked
	 * even with auto-update off, so this works as a deliberate one-off look, and
	 * the answer carries the apply button rather than leaving it on screen.
	 */
	async function checkUpdate(): Promise<void> {
		busy = 'update';

		const note = Notify.loading(t('web.packDetail.checkingUpdates', { key: key ?? '' }));

		try {
			const res = await post('/respacks/update', { names: [key] });
			const update = res.updates[0];

			if (!update) {
				const skip = res.skipped?.find((entry: any) => entry.key === key);

				note.set({
					level: 'success',
					message: skip ? `${key}: ${skip.reason}` : `${key} is up to date`,
					closeable: true
				});
			} else {
				note.set({
					level: 'info',
					message: t('web.packDetail.updateAvailable', { key: key ?? '', from: update.from ?? '?', to: update.to }),
					detail: t('web.packDetail.published', { date: fmtDateTime(Date.parse(update.publishedAt)) }),
					closeable: true,
					actions: [{ label: t('web.packDetail.downloadIt'), run: () => void applyUpdate(update) }]
				});
			}
		} catch (err) {
			note.set({
				level: 'error',
				message: `Could not check ${key}`,
				detail: (err as Error).message,
				closeable: true
			});
		}

		busy = '';

		await load();
	}

	/** Download the offered update over the pack's zip, then reload the proxy. */
	const applyUpdate = (update: any) =>
		run('update', `Updating ${key} to ${update.to}…`, async () => {
			const res = await post('/respacks/update', { names: [key], apply: true });

			// the zip changed under the same URL, so the stored reachability answer
			// describes a file that is no longer there; measure the new one
			await load(true);

			return `${key} updated (${res.applied.length} file(s)). ${await sendReload()}`;
		});

	/** Serve, or stop serving, this pack on one backend. */
	const setInstance = (instance: string, on: boolean) =>
		run(instance, `${on ? 'Serving' : 'Withholding'} ${key} on ${instance}…`, async () => {
			const res = await post(`/respacks/${encodeURIComponent(key ?? '')}/instances`, {
				instance,
				on
			});

			const conflict = res.groupConflict
				? ` An addon group grants ${instance}; the exclusion overrides it.`
				: '';

			return (
				`${key} ${on ? 'now served on' : 'withheld from'} ${instance} ` +
				`(rules ${res.pack.servers.join(', ')}).${conflict}`
			);
		});

	// -- replacing the zip ----------------------------------------------------------

	let replaceOpen = $state(false);
	let replaceFile: File | null = $state(null);

	$effect(() => {
		if (replaceOpen) {
			replaceFile = null;
		}
	});

	/**
	 * Upload a new zip over this pack's file. The registration is untouched, so
	 * the pack keeps its name, priority, rules and enablement; only the bytes
	 * clients fetch change, and the proxy is reloaded so it hands out the new
	 * hash instead of the one it read at boot.
	 */
	const replacePack = () =>
		run('replace', t('web.packDetail.replacingFile', { file: replaceFile?.name ?? '' }), async () => {
			const res = await post(`/respacks/${encodeURIComponent(key ?? '')}/file`, {
				data: await fileToBase64(replaceFile!)
			});

			replaceOpen = false;

			// the zip changed under the same URL, so the stored reachability answer
			// describes a file that is no longer there
			await load(true);

			if (res.unchanged) {
				return t('web.packDetail.replacedSameBytes', { file: res.file });
			}

			return (
				t('web.packDetail.replacedFile', {
					file: res.file,
					from: fmtBytes(res.sizeBefore),
					to: fmtBytes(res.sizeAfter)
				}) +
				(res.wasProvider
					? ` ${t('web.packDetail.replacedNowManual', { provider: res.wasProvider })}`
					: '') +
				(res.reloaded ? '' : ` ${t('web.packDetail.replacedProxyDown')}`)
			);
		});

	// -- re-offering the pack to players --------------------------------------------

	const holderPlayers = $derived(detail?.holders.players ?? []);

	/** Online players whose last pack load failed and who still do not have it. */
	const failedPlayers = $derived(
		holderPlayers.filter((player: any) => player.lastFailure && !player.loaded)
	);

	/** Online players who neither hold the pack nor have been offered it. */
	const missingPlayers = $derived(
		holderPlayers.filter((player: any) => !player.loaded && !player.pending)
	);

	// -- switching to another published build ---------------------------------------

	/** One row of the version picker, as `/respacks/<key>/versions` returns it. */
	interface PackVersion {
		id: string;
		versionNumber: string;
		channel: string;
		gameVersions: string[];
		publishedAt: string;
		sizeBytes: number;
		installed: boolean;
		older: boolean;
	}

	let versionsOpen = $state(false);
	let versions: PackVersion[] = $state([]);
	let versionsLoading = $state(false);
	let versionsError = $state('');
	let versionPick = $state('');

	// the provider is asked when the dialog opens rather than on every page load:
	// nobody switching build is doing it by accident, and the call is a network
	// round trip the overview has no use for
	$effect(() => {
		if (!versionsOpen) {
			return;
		}

		let cancelled = false;

		versionsLoading = true;
		versionsError = '';
		versions = [];
		versionPick = '';

		void (async () => {
			try {
				const res = await api(`/respacks/${encodeURIComponent(key ?? '')}/versions`);

				if (cancelled) {
					return;
				}

				versions = res.versions ?? [];

				// start on what is installed, so the dialog opens saying where the
				// pack actually is rather than proposing a move nobody asked for
				versionPick = versions.find((row) => row.installed)?.id ?? versions[0]?.id ?? '';
			} catch (err) {
				if (!cancelled) {
					versionsError = (err as Error).message;
				}
			} finally {
				if (!cancelled) {
					versionsLoading = false;
				}
			}
		})();

		return () => {
			cancelled = true;
		};
	});

	const pickedVersion = $derived(versions.find((row) => row.id === versionPick));

	/** Put the pack on the picked build, then reload the proxy. */
	const applyVersion = () =>
		run(
			'setversion',
			t('web.packDetail.switchingVersion', { version: pickedVersion?.versionNumber ?? '' }),
			async () => {
				const res = await post(`/respacks/${encodeURIComponent(key ?? '')}/versions`, {
					version: versionPick
				});

				versionsOpen = false;

				// the zip changed under the same URL, so the stored reachability
				// answer describes a file that is no longer there
				await load(true);

				const notes = [
					res.unchanged
						? t('web.packDetail.versionUnchanged')
						: t('web.packDetail.versionSet', {
								key: key ?? '',
								from: res.from ?? '?',
								to: res.to
							}),
					res.downgrade ? t('web.packDetail.versionDowngraded') : '',
					res.autoUpdateOff ? t('web.packDetail.versionAutoOff') : '',
					res.channelWidened
						? t('web.packDetail.versionChannelWidened', { channel: res.channelWidened })
						: '',
					await sendReload()
				];

				return notes.filter(Boolean).join(' ');
			}
		);

	/**
	 * Ask the proxy to re-offer packs. `lunapack resend` sends a player their
	 * whole applicable set rather than one pack, so the scope only decides who
	 * is picked; the copy around it says as much.
	 */
	function resend(
		pending: string,
		body: { scope?: string; players?: string[] }
	): Promise<void> {
		return run('resend', pending, async () => {
			const res = await post(`/respacks/${encodeURIComponent(key ?? '')}/resend`, body);

			if (!res.available) {
				throw new Error(res.problem ?? t('web.packDetail.resendUnavailable'));
			}

			if (!res.targets.length) {
				return t('web.packDetail.resendNobody');
			}

			const missed = res.targets.filter((target: any) => !target.sent);

			const detailText = missed
				.map((target: any) => `${target.username}: ${target.problem}`)
				.join(', ');

			return (
				t('web.packDetail.resendSent', { count: res.sent }) +
				(missed.length ? ` ${t('web.packDetail.resendMissed', { detail: detailText })}` : '')
			);
		});
	}

	/** The resend verbs, as one submenu; every one of them names its count. */
	const resendActions: ContextMenuItem[] = $derived.by(() => {
		const unavailable = detail?.holders.available
			? undefined
			: (detail?.holders.problem ?? t('web.packDetail.resendUnavailable'));

		return [
			{
				label: t('web.packDetail.resendToEveryone', { count: detail?.holders.online ?? 0 }),
				icon: 'users',
				disabled: !!unavailable || !!busy || !detail?.holders.online,
				hint:
					unavailable ??
					(detail?.holders.online ? undefined : t('web.packDetail.resendNobodyOnline')),
				action: () => resend(t('web.packDetail.resendingEveryone'), { scope: 'all' })
			},
			{
				label: t('web.packDetail.resendToFailed', { count: failedPlayers.length }),
				icon: 'triangleExclamation',
				disabled: !!unavailable || !!busy || !failedPlayers.length,
				hint:
					unavailable ??
					(failedPlayers.length ? undefined : t('web.packDetail.resendNoFailures')),
				action: () => resend(t('web.packDetail.resendingFailed'), { scope: 'failed' })
			},
			{
				label: t('web.packDetail.resendToMissing', { count: missingPlayers.length }),
				icon: 'download',
				disabled: !!unavailable || !!busy || !missingPlayers.length,
				hint:
					unavailable ??
					(missingPlayers.length ? undefined : t('web.packDetail.resendNoneMissing')),
				action: () => resend(t('web.packDetail.resendingMissing'), { scope: 'missing' })
			}
		];
	});

	const packActions: ContextMenuItem[] = $derived.by(() => {
		if (!pack) {
			return [];
		}

		return menuGroups(
			[
				{
					label: pack.remote ? `Open on ${pack.remote.provider}` : 'Open on provider',
					icon: 'externalLink',
					disabled: !pack.providerUrl,
					hint: !pack.providerUrl ? 'not identified with a provider' : undefined,
					action: () => {
						window.open(pack.providerUrl, '_blank', 'noreferrer');
					}
				},
				{
					label: t('web.packDetail.manageAddonGroups'),
					icon: 'layerGroup',
					action: () => goto('/addons/groups')
				},
				{
					label: t('web.packDetail.allResourcePacks'),
					icon: 'image',
					action: () => goto('/packs')
				}
			],
			[
				{
					label: t('web.packDetail.checkForUpdate'),
					icon: 'download',
					disabled: !pack.remote || !!busy,
					hint: !pack.remote ? 'not identified with a provider' : undefined,
					action: checkUpdate
				},
				{
					label: t('web.packDetail.resendPacks'),
					icon: 'paperPlane',
					// a folded menu with nothing it can do says why, rather than opening empty-handed
					disabled: resendActions.every((entry) => entry.disabled),
					hint: resendActions.every((entry) => entry.disabled)
						? resendActions[0]?.hint
						: undefined,
					submenu: resendActions
				},
				{
					label: t('web.packDetail.reloadOnProxy'),
					icon: 'rotate',
					action: doReload
				},
				{
					label: t('web.packDetail.testReachability'),
					icon: 'rotate',
					disabled: !detail.url || !pack.present || !!busy,
					hint: !detail.url || !pack.present ? 'there is no URL to test' : undefined,
					action: retest
				}
			],
			[
				{
					label: t('web.packDetail.configurePack'),
					icon: 'pen',
					action: () => goto(`/packs/${encodeURIComponent(pack.key)}/configure`)
				},
				{
					label: t('web.packDetail.changeVersion'),
					icon: 'clockRotateLeft',
					disabled: !pack.remote || pack.registration === 'dynamic' || !!busy,
					hint: !pack.remote
						? t('web.packDetail.changeVersionNoProvider')
						: pack.registration === 'dynamic'
							? t('web.packDetail.replaceDynamicHint')
							: undefined,
					action: () => {
						versionsOpen = true;
					}
				},
				{
					label: t('web.packDetail.replaceFile'),
					icon: 'upload',
					disabled: pack.registration === 'dynamic' || !!busy,
					hint:
						pack.registration === 'dynamic'
							? t('web.packDetail.replaceDynamicHint')
							: undefined,
					action: () => {
						replaceOpen = true;
					}
				}
			]
		);
	});

	// -- overview cells -------------------------------------------------------------

	const metaCells: InfoCell[] = $derived.by(() => {
		if (!detail) {
			return [];
		}

		const manifest = detail.manifest;

		return [
			{ label: t('web.packDetail.displayName'), value: pack.name },
			{ label: t('web.packDetail.registryKey'), value: pack.key, style: 'mono' },
			{ id: 'resourceId', label: t('web.resourceId.label') },
			{ label: t('web.packDetail.zipFile'), value: pack.filename, copyable: true, style: 'mono' },
			{ label: t('web.packDetail.sizeOnDisk'), value: pack.present ? fmtBytes(pack.sizeBytes) : null },
			{
				label: t('web.packDetail.unpacked'),
				value: manifest.readable
					? `${fmtBytes(manifest.uncompressedBytes)} in ${manifest.entries} file(s)`
					: null
			},
			{ label: t('web.packDetail.packFormat'), value: manifest.packFormat ?? null },
			{ label: t('web.packDetail.supportedFormats'), value: manifest.supportedFormats ?? null },
			{
				label: t('web.packDetail.formatBounds'),
				value:
					manifest.minFormat !== undefined || manifest.maxFormat !== undefined
						? `${manifest.minFormat ?? '?'} – ${manifest.maxFormat ?? '?'}`
						: null
			},
			{ label: t('web.packDetail.namespaces'), value: manifest.namespaces.join(', ') || null },
			{ label: t('web.packDetail.modified'), value: detail.modifiedAt ? fmtDateTime(detail.modifiedAt) : null, time: detail.modifiedAt || null },
			{ id: 'source', label: t('web.packDetail.source') },
			{ label: t('web.packDetail.version'), value: pack.versionNumber ?? null, style: 'mono' },
			{
				label: t('web.packDetail.autoUpdate'),
				value: pack.remote ? `${pack.autoUpdate ? 'on' : 'off'} (${pack.channel ?? 'release'})` : null
			},
			{ id: 'groups', label: t('web.packDetail.addonGroups') },
			{
				label: t('web.packDetail.sha512'),
				value: detail.sha512 ? `${detail.sha512.slice(0, HASH_CHARS)}…` : null,
				style: 'mono',
				help: detail.modifiedSinceInstall
					? 'differs from the version recorded in packs.lock.json; the file was replaced by hand'
					: undefined
			},
			{ id: 'createdBy', label: t('web.resourceMeta.createdBy') },
			{
				label: t('web.resourceMeta.createdAt'),
				value: ownerMeta?.createdAt ? fmtDateTime(ownerMeta.createdAt) : null,
				time: ownerMeta?.createdAt || null
			},
			{
				label: t('web.packDetail.description'),
				value: manifest.description ?? null,
				colSpan: 2
			}
		];
	});

	const deliveryCells: InfoCell[] = $derived.by(() => {
		if (!detail) {
			return [];
		}

		const serve = detail.serve;
		const resolved = detail.resolution.resolved;

		return [
			{
				label: t('web.packDetail.baseUrl'),
				value: serve.builtIn ? 'built-in (proxy-local HTTP server)' : serve.baseUrl || null,
				style: 'mono'
			},
			{ id: 'url', label: t('web.packDetail.packUrl') },
			{ id: 'reach', label: t('web.packDetail.reachable'), colSpan: 2 },
			{ id: 'failures', label: t('web.packDetail.failedLoads') },
			{
				label: t('web.packDetail.servedFrom'),
				value: serve.packPath || null,
				style: 'mono',
				help: serve.managedPath
					? undefined
					: 'the proxy reads packs from somewhere other than the directory luna manages'
			},
			{ id: 'resolved', label: t('web.packDetail.onTheProxy'), colSpan: 2 },
			{ label:
				'Proxy sha1',
				value: resolved?.sha1 ? `${resolved.sha1.slice(0, HASH_CHARS)}…` : null,
				style: 'mono',
				colSpan: 2
			},
			{
				label: t('web.packDetail.proxySize'),
				value: resolved?.sizeBytes ? fmtBytes(resolved.sizeBytes) : null
			},
			{
				label: t('web.packDetail.effectiveFormats'),
				value: resolved?.formats
					? resolved.formats.min === resolved.formats.max
						? resolved.formats.min
						: `${resolved.formats.min} – ${resolved.formats.max}`
					: null,
				help: resolved?.formats?.clamped
					? t('web.packDetail.formatsClamped')
					: undefined
			}
		];
	});

	/**
	 * The provider's own name, as the providers list spells it; "Modrinth", not
	 * the `modrinth` key the lockfile stores. A pack that came from nowhere in
	 * particular says so in the same voice.
	 */
	const sourceLabel = $derived.by(() => {
		if (!pack) {
			return '';
		}

		const provider = ADDON_PROVIDERS.find((entry) => entry.id === pack.source);

		return provider?.label ?? (pack.source === 'manual' ? 'Uploaded by hand' : pack.source);
	});

	/** How the current reachability answer came about, in words. */
	const measured = $derived.by(() => {
		const reach = detail?.reachability;

		if (!reach?.at) {
			return '';
		}

		const elapsed = Math.max(0, Date.now() - reach.at);

		if (elapsed < JUST_NOW_MS) {
			return 'measured just now';
		}

		const age = fmtDuration(elapsed);
		const why =
			reach.trigger === 'failure'
				? ', after a failed load'
				: reach.trigger === 'moved'
					? ', after the URL changed'
					: '';

		return `measured ${age} ago${why}`;
	});

	// -- backends --------------------------------------------------------------------

	const instanceCols: Column[] = $derived([
		{ id: 'name', label: t('web.packDetail.backend'), sortable: true },
		{ id: 'served', label: t('web.packDetail.getsThePack'), width: 170 },
		{ id: 'why', label: t('web.packDetail.why') },
		{ id: 'state', label: t('web.packDetail.instance'), width: 120 }
	]);

	const servedCount = $derived(detail?.instances.filter((row: any) => row.served).length ?? 0);

	/** One backend's verbs, seen from this pack. */
	function instanceActions(row: any): ContextMenuItem[] {
		const locked = row.granted && row.matched;

		return menuGroups(
			[
				{
					label: t('web.packDetail.openInstance'),
					icon: 'server',
					action: () => goto(instanceTabPath(row.name, 'respacks'))
				}
			],
			[
				{
					label: row.matched ? `Stop serving on ${row.name}` : `Serve on ${row.name}`,
					icon: row.matched ? 'toggleOff' : 'toggleOn',
					disabled: !!busy || locked,
					hint: locked ? 'an addon group grants this backend; edit the group instead' : undefined,
					action: () => setInstance(row.name, !row.matched)
				}
			]
		);
	}

	// -- players ----------------------------------------------------------------------

	const holderCols: Column[] = $derived([
		{ id: 'username', label: t('web.packDetail.player'), sortable: true },
		{ id: 'server', label: t('web.packDetail.onBackend'), sortable: true },
		{ id: 'state', label: t('web.packDetail.thisPack'), width: 150 },
		{ id: 'failure', label: t('web.packDetail.lastFailure') }
	]);

	/** One player's verbs, seen from this pack. */
	function holderActions(row: any): ContextMenuItem[] {
		return menuGroups(
			[
				{
					label: t('web.packDetail.openPlayer'),
					icon: 'user',
					action: () => goto(`/players?q=${encodeURIComponent(row.username)}`)
				}
			],
			[
				{
					label: t('web.packDetail.resendToPlayer', { player: row.username }),
					icon: 'paperPlane',
					disabled: !!busy,
					hint: t('web.packDetail.resendSendsEverything'),
					action: () =>
						resend(t('web.packDetail.resendingPlayer', { player: row.username }), {
							players: [row.username]
						})
				}
			]
		);
	}

	/** Holders first; the answer to "who has it" should not need scrolling. */
	const holderRows = $derived.by(() => {
		const players = detail?.holders.players ?? [];

		return [...players].sort((left: any, right: any) => {
			const rank = (player: any) => (player.loaded ? 0 : player.pending ? 1 : 2);

			return rank(left) - rank(right) || left.username.localeCompare(right.username);
		});
	});

	// -- traffic ------------------------------------------------------------------------

	const trafficCols: Column[] = $derived([
		{ id: 'at', label: t('web.packDetail.when'), width: 190 },
		{ id: 'ip', label: t('web.packDetail.client'), width: 150 },
		{ id: 'status', label: t('web.packDetail.status'), width: 90 },
		{ id: 'bytes', label: t('web.packDetail.sent'), width: 110, align: 'right' },
		{ id: 'ua', label: t('web.packDetail.userAgent') }
	]);

	/**
	 * Newest first: the recent list is read from the top. The rows carry an
	 * index-derived id because two requests can share a second and a client, and
	 * a duplicate row key is a render error.
	 */
	const trafficRows = $derived(
		(detail?.traffic.recent ?? [])
			.map((row: any, index: number) => ({ ...row, id: `${index}` }))
			.reverse()
	);

	/** Daily download counts as a plot, one point per day in the log window. */
	// the log only lists days that saw a download, so the quiet ones between are
	// filled in as zero; otherwise the chart would draw a slope across them
	const dailyPoints = $derived.by((): [number, number][] => {
		const days: Array<{ day: string; requests: number }> = detail?.traffic.daily ?? [];
		const counts = new Map(days.map((day) => [day.day, day.requests]));
		const first = days[0];
		const last = days.at(-1);

		if (!first || !last) {
			return [];
		}

		const points: [number, number][] = [];
		const end = Date.parse(`${last.day}T12:00:00`);

		for (let at = Date.parse(`${first.day}T12:00:00`); at <= end; at += 86_400_000) {
			const stamp = new Date(at);
			const key = `${stamp.getFullYear()}-${String(stamp.getMonth() + 1).padStart(2, '0')}-${String(stamp.getDate()).padStart(2, '0')}`;

			points.push([at, counts.get(key) ?? 0]);
		}

		return points;
	});

	const dailySeries: Series[] = $derived([
		{
			key: 'requests',
			unit: 'count',
			points: dailyPoints
		}
	]);

	const tabs = $derived([
		{ id: 'overview', label: t('web.packDetail.overview') },
		{ id: 'backends', label: `Backends (${detail?.instances.length ?? 0})` },
		{
			id: 'players',
			label: detail?.holders.available ? `Players (${detail.holders.loaded})` : 'Players'
		},
		{
			id: 'traffic',
			label: detail?.traffic.available ? `Traffic (${detail.traffic.requests})` : 'Traffic'
		},
		{ id: 'tags', label: t('web.resourceMeta.tags') }
	]);
</script>

<svelte:head><title>{key} | Luna Console</title></svelte:head>

{#if detail}
	<PageHeader title={pack.key} info={t('web.guide.respack')}>
		{#snippet extra()}
			<span class="crumb dim">{t('web.packDetail.resourcePackOn')} <a href="/packs">{t('web.packDetail.theProxy')}</a></span>
			<StatusBadge state={stateBadge.state} label={stateBadge.label} detail={stateBadge.detail} />
			{#if pack.required}
				<StatusBadge state="warning" label={t('web.packDetail.required')} detail="players cannot decline this pack" />
			{/if}
		{/snippet}
		{#snippet actions()}
			<RefreshControl
				onrefresh={() => load()}
				{lastUpdated}
				{loading}
				storageKey="respack-detail"
			/>
			<Dropdown label={t('web.packDetail.actions')} menu={packActions} />
			<Btn icon="rotate" loading={busy === 'reload'} disabled={!!busy} onclick={doReload}>
				{t('web.packDetail.reloadOnProxy')}
			</Btn>
			<Btn
				variant="primary"
				icon="pen"
				onclick={() => goto(`/packs/${encodeURIComponent(pack.key)}/configure`)}
			>
				Configure
			</Btn>
		{/snippet}
	</PageHeader>

	<OverviewBar>
		<OverviewCell label={t('web.packDetail.backendsServed')}>
			{servedCount} of {detail.instances.length}
			<span class="dim">· priority {pack.priority}</span>
		</OverviewCell>
		<OverviewCell label={t('web.packDetail.size')}>
			{pack.present ? fmtBytes(pack.sizeBytes) : '—'}
			{#if detail.manifest.readable}
				<span class="dim">· {detail.manifest.entries} files</span>
			{/if}
		</OverviewCell>
		<OverviewCell label={t('web.packDetail.reachable')}>
			{#if detail.reachability.ok}
				<StatusBadge
					state="ok"
					label="HTTP {detail.reachability.status}"
					detail="{detail.reachability.elapsedMs}ms · {detail.reachability.sizeMatches === false
						? 'the served size differs from the zip on disk'
						: 'the served size matches the zip on disk'}"
				/>
			{:else if detail.reachability.checked}
				<StatusBadge
					state="failed"
					label={detail.reachability.status ? `HTTP ${detail.reachability.status}` : 'Unreachable'}
					detail={detail.reachability.problem}
				/>
			{:else}
				<StatusBadge state="unknown" label={t('web.packDetail.notChecked')} detail={detail.reachability.problem} />
			{/if}
		</OverviewCell>
		<OverviewCell label={t('web.packDetail.holdingItNow')}>
			{#if detail.holders.available}
				{detail.holders.loaded} of {detail.holders.online}
				<span class="dim">{t('web.packDetail.online')}</span>
			{:else}
				<StatusBadge state="unknown" label={t('web.packDetail.unavailable')} detail={detail.holders.problem} />
			{/if}
		</OverviewCell>
		<OverviewCell label={t('web.packDetail.downloads')}>
			{#if detail.traffic.available}
				{detail.traffic.requests}
				<span class="dim">· {fmtBytes(detail.traffic.bytes)}</span>
			{:else}
				<StatusBadge state="unknown" label={t('web.packDetail.unavailable')} detail={detail.traffic.problem} />
			{/if}
		</OverviewCell>
	</OverviewBar>

	<Tabs {tabs} bind:active={tab} />

	<div class="tabbody">
		{#if tab === 'overview'}
			<div class="stack">
				<Panel title={t('web.packDetail.pack')} description={t('web.packDetail.whatTheZipIsAnd')}>
					<div class="withicon">
						{#if detail.manifest.icon}
							<img class="icon" src={detail.manifest.icon} alt="{pack.key} pack icon" />
						{/if}
						<div class="iconside">
							<InfoGrid cells={metaCells}>
								{#snippet custom(cell)}
									{#if cell.id === 'source'}
										<BrandLink
											source={pack.source}
											href={pack.providerUrl}
											label={sourceLabel}
										/>
									{:else if cell.id === 'createdBy'}
										<OwnerCell name={ownerMeta?.createdBy} />
									{:else if cell.id === 'resourceId'}
										<ResourceIdValue value={resourceId('pack', pack.key)} label={cell.label} />
									{:else if cell.id === 'groups'}
										{#if pack.groups.length}
											{#each pack.groups as group, index (group)}
												{#if index > 0}<span class="dim">, </span>{/if}
												<a href="/addons/groups/{group}">{group}</a>
											{/each}
										{:else}
											<span class="dim">—</span>
										{/if}
									{/if}
								{/snippet}
							</InfoGrid>
						</div>
					</div>
					{#if detail.manifest.problem}
						<p class="warnnote">
							<Icon name="triangleExclamation" size="0.875rem" />
							{detail.manifest.problem}
						</p>
					{/if}
				</Panel>

				<Panel title={t('web.packDetail.delivery')} description={t('web.packDetail.whereClientsFetchThePack')}>
					<InfoGrid cells={deliveryCells}>
						{#snippet custom(cell)}
							{#if cell.id === 'url'}
								{#if detail.url}
									<a class="mono" href={detail.url} target="_blank" rel="noreferrer">
										{detail.url}
									</a>
									<Icon name="externalLink" size="0.625rem" />
								{:else}
									<span class="dim">{detail.serve.problem ?? '—'}</span>
								{/if}
							{:else if cell.id === 'reach'}
								<span class="reach">
									{#if detail.reachability.ok}
										<StatusBadge
											state="ok"
											label="HTTP {detail.reachability.status} in {detail.reachability.elapsedMs}ms"
										/>
										{#if detail.reachability.sizeMatches === false}
											<StatusBadge
												state="warning"
												label={t('web.packDetail.sizeDiffers')}
												detail="the URL serves {fmtBytes(
													detail.reachability.contentLength ?? 0
												)}, the zip on disk is {fmtBytes(
													pack.sizeBytes
												)}; the published copy is stale"
											/>
										{/if}
									{:else if detail.reachability.checked}
										<StatusBadge
											state="failed"
											label={detail.reachability.status
												? `HTTP ${detail.reachability.status}`
												: 'Unreachable'}
											detail={detail.reachability.problem}
										/>
									{:else}
										<StatusBadge
											state="unknown"
											label={t('web.packDetail.notTestable')}
											detail={detail.reachability.problem}
										/>
									{/if}
									{#if measured}
										<span class="dim when"><DateTime at={detail.reachability?.at} text={measured} /></span>
									{/if}
									<Btn
										icon="rotate"
										loading={busy === 'retest'}
										disabled={!!busy || !detail.url || !pack.present}
										title={!detail.url || !pack.present
											? 'there is no URL to test'
											: 'Measure the pack URL again now'}
										onclick={retest}
									>
										Test
									</Btn>
								</span>
							{:else if cell.id === 'failures'}
								{#if !detail.failures.available}
									<span class="dim">{detail.failures.problem}</span>
								{:else if !detail.failures.failures.length}
									<span class="dim">{t('web.packDetail.noneInTheLive')}</span>
								{:else}
									{@const last = detail.failures.failures.at(-1)}
									<StatusBadge
										state="warning"
										label="{detail.failures.failures.length} recent"
										detail={detail.failures.failures
											.slice()
											.reverse()
											.map(
												(entry: any) =>
													`${fmtDateTime(entry.at)}; ${entry.player}: ${entry.status}`
											)}
									/>
									<span class="dim">last {last.player}: {last.status}</span>
								{/if}
							{:else if cell.id === 'resolved'}
								{#if !detail.resolution.available}
									<StatusBadge
										state="unknown"
										label={t('web.packDetail.unavailable')}
										detail={detail.resolution.problem}
									/>
								{:else if !detail.resolution.resolved}
									<StatusBadge
										state="warning"
										label={t('web.packDetail.notInTheRunningCatalog')}
										detail="the proxy has not loaded this definition; reload it"
									/>
								{:else if detail.resolution.resolved.available}
									<StatusBadge state="ok" label={t('web.packDetail.resolvedAndServing')} />
								{:else}
									<StatusBadge
										state="failed"
										label={t('web.packDetail.resolvedUnavailable')}
										detail={detail.resolution.resolved.unavailableReason}
									/>
								{/if}
							{/if}
						{/snippet}
					</InfoGrid>
					<p class="dim note">
						{t('web.packDetail.reachabilityIsMeasuredOnce')}
					</p>
					{#if detail.resolution.report}
						<p class="dim note">
							The proxy's catalog: {detail.resolution.report.resolvedAvailable} available of
							{detail.resolution.report.validDefinitions} valid definition(s)
							{#if detail.resolution.report.invalidDefinitions}
								· {detail.resolution.report.invalidDefinitions} invalid
							{/if}
							{#if detail.resolution.report.resolvedMissingFiles}
								· {detail.resolution.report.resolvedMissingFiles} missing file(s)
							{/if}
						</p>
					{/if}
				</Panel>
			</div>
		{:else if tab === 'backends'}
			<Panel
				title={t('web.packDetail.backends')}
				count={detail.instances.length}
				description={t('web.packDetail.whoTheServerRulesReach')}
				flush
			>
				<DataTable
					columns={instanceCols}
					rows={detail.instances}
					getId={(row) => row.name}
					rowActions={instanceActions}
					rowLabel={(row) => row.name}
					resourceId={(row) => resourceId('instance', row.name)}
					rowDim={(row) => !row.served}
				>
					{#snippet cell(row, col)}
						{#if col === 'name'}
							<a href={instanceTabPath(row.name, 'respacks')}>{row.name}</a>
						{:else if col === 'served'}
							{#if row.served}
								<StatusBadge state="ok" label={t('web.packDetail.yes')} />
							{:else if row.matched}
								<StatusBadge
									state="stopped"
									label={t('web.packDetail.wouldIfEnabled')}
									detail="the rules match this backend, but the pack itself is disabled"
								/>
							{:else}
								<span class="dim">{t('web.packDetail.no')}</span>
							{/if}
						{:else if col === 'why'}
							{#if row.granted}
								<span class="dim">{t('web.packDetail.grantedByAnAddon')}</span>
							{:else if row.matched}
								<span class="mono">{pack.servers.join(', ')}</span>
							{:else}
								<span class="dim">{t('web.packDetail.noRuleMatches')}</span>
							{/if}
						{:else if col === 'state'}
							<StatusBadge
								state={row.running ? 'running' : 'stopped'}
								label={row.running ? 'Running' : 'Stopped'}
							/>
						{/if}
					{/snippet}
				</DataTable>
			</Panel>
			<p class="dim note">
				{t('web.packDetail.aRuleChangeReaches')}
			</p>
		{:else if tab === 'players'}
			{#if !detail.holders.available}
				<Panel title={t('web.packDetail.players')}>
					<p class="dim empty">{detail.holders.problem}</p>
				</Panel>
			{:else}
				<Panel
					title={t('web.packDetail.playersOnline')}
					count={detail.holders.online}
					description={t('web.packDetail.whatEachConnectedPlayerS')}
					flush
				>
					<DataTable
						columns={holderCols}
						rows={holderRows}
						getId={(row) => row.uuid}
						rowActions={holderActions}
						rowLabel={(row) => row.username}
						rowDim={(row) => !row.loaded && !row.pending}
					>
						{#snippet cell(row, col)}
							{#if col === 'username'}
								<a href="/players?q={encodeURIComponent(row.username)}">{row.username}</a>
							{:else if col === 'server'}
								{#if row.server}
									<a href="/instances/{row.server}">{row.server}</a>
								{:else}
									<span class="dim">—</span>
								{/if}
							{:else if col === 'state'}
								{#if row.loaded}
									<StatusBadge state="ok" label={t('web.packDetail.loaded')} />
								{:else if row.pending}
									<StatusBadge
										state="pending"
										label={t('web.packDetail.sent')}
										detail="the client was offered the pack and has not answered yet"
									/>
								{:else}
									<span class="dim">{t('web.packDetail.notLoaded')}</span>
								{/if}
							{:else if col === 'failure'}
								{#if row.lastFailure}
									<span class="fail">{row.lastFailure}</span>
								{:else}
									<span class="dim">—</span>
								{/if}
							{/if}
						{/snippet}
					</DataTable>
				</Panel>
				<p class="dim note">
					{t('web.packDetail.resendNote')}
				</p>
			{/if}
		{:else if tab === 'traffic'}
			{#if !detail.traffic.available}
				<Panel title={t('web.packDetail.traffic')}>
					<p class="dim empty">{detail.traffic.problem}</p>
				</Panel>
			{:else}
				<Panel
					title={t('web.packDetail.downloads')}
					description={t('web.packDetail.getRequestsForThisPack')}
				>
					<div class="stats">
						<div class="stat">
							<span class="sv">{detail.traffic.requests}</span>
							<span class="sl dim">{t('web.packDetail.downloads')}</span>
						</div>
						<div class="stat">
							<span class="sv">{fmtBytes(detail.traffic.bytes)}</span>
							<span class="sl dim">{t('web.packDetail.served')}</span>
						</div>
						<div class="stat">
							<span class="sv">{detail.traffic.uniqueClients}</span>
							<span class="sl dim">{t('web.packDetail.distinctClients')}</span>
						</div>
						<div class="stat">
							<span class="sv">{detail.traffic.completed}</span>
							<span class="sl dim">{t('web.packDetail.completed')}</span>
						</div>
						{#if detail.traffic.missing}
							<div class="stat">
								<span class="sv bad">{detail.traffic.missing}</span>
								<span class="sl dim">404s</span>
							</div>
						{/if}
						<div class="stat">
							<span class="sv">
								<DateTime at={detail.traffic.lastAt || null} text={detail.traffic.lastAt ? fmtDateTime(detail.traffic.lastAt) : undefined} empty="—" />
							</span>
							<span class="sl dim">{t('web.packDetail.lastDownload')}</span>
						</div>
					</div>

					<p class="dim note">
						Read from {detail.traffic.sources.length} log file(s){#if detail.traffic.windowFrom}, covering
							<DateTime at={detail.traffic.windowFrom} text={fmtDateTime(detail.traffic.windowFrom)} /> to <DateTime
								at={detail.traffic.windowTo}
								text={fmtDateTime(detail.traffic.windowTo)}
							/>{/if}. Clients cache packs by hash, so a quiet log means players already have
						{t('web.packDetail.thisOneNotThat')}
					</p>
				</Panel>

				{#if (dailySeries[0]?.points.length ?? 0) > 1}
					<div class="gap"></div>

					<ChartPanel title={t('web.packDetail.downloadsPerDay')}>
						<TimeSeriesChart
							series={dailySeries}
							label={t('web.packDetail.downloadsPerDay')}
							styles={{ requests: { label: t('web.packDetail.downloads') } }}
							mode="area"
							legend={false}
						/>
					</ChartPanel>
				{/if}

				<div class="gap"></div>

				<Panel title={t('web.packDetail.recentRequests')} count={trafficRows.length} flush>
					<DataTable columns={trafficCols} rows={trafficRows} getId={(row) => row.id}>
						{#snippet cell(row, col)}
							{#if col === 'at'}
								<DateTime at={row.at} text={fmtDateTime(row.at)} />
							{:else if col === 'ip'}
								<span class="mono">{row.ip}</span>
							{:else if col === 'status'}
								<span class:bad={row.status >= 400}>{row.status}</span>
							{:else if col === 'bytes'}
								{fmtBytes(row.bytes)}
							{:else if col === 'ua'}
								<span class="ua dim">{row.userAgent || '—'}</span>
							{/if}
						{/snippet}
					</DataTable>
				</Panel>
			{/if}
		{:else if tab === 'tags'}
			<ResourceMeta id="luna:pack/{pack.key}" />
		{/if}
	</div>
{/if}

<!-- move the pack onto another build its provider published, up or down -->
<Modal title={t('web.packDetail.changeVersionTitle', { key: key ?? '' })} bind:open={versionsOpen}>
	{#if versionsLoading}
		<p class="dim modalnote">{t('web.packDetail.versionsLoading')}</p>
	{:else if versionsError}
		<Flash kind="error">{versionsError}</Flash>
	{:else if !versions.length}
		<p class="dim modalnote">{t('web.packDetail.versionsEmpty')}</p>
	{:else}
		<Select
			value={versionPick}
			width="100%"
			disabled={!!busy}
			options={versions.map((row) => ({
				value: row.id,
				// the date disambiguates: a pack publishing one build per MC line
				// carries the same number several times over
				label:
					`${row.versionNumber} · ${row.channel} · ${row.publishedAt.slice(0, 10)} · ` +
					fmtBytes(row.sizeBytes) +
					(row.installed ? ` · ${t('web.packDetail.versionInstalled')}` : '') +
					(row.older ? ` · ${t('web.packDetail.versionOlder')}` : '')
			}))}
			onchange={(value) => (versionPick = value)}
		/>

		{#if pickedVersion?.gameVersions.length}
			<p class="dim modalnote">
				{t('web.packDetail.versionSupports', { mc: pickedVersion.gameVersions.join(', ') })}
			</p>
		{/if}

		{#if pickedVersion?.older}
			<Flash kind="warning">{t('web.packDetail.versionDowngradeWarn')}</Flash>
		{/if}

		{#if pickedVersion?.installed}
			<p class="dim modalnote">{t('web.packDetail.versionIsCurrent')}</p>
		{/if}
	{/if}
	{#snippet footer()}
		<Btn onclick={() => (versionsOpen = false)}>{t('web.packDetail.cancel')}</Btn>
		<Btn
			variant="primary"
			icon="download"
			disabled={!versionPick}
			loading={busy === 'setversion'}
			onclick={applyVersion}
		>
			{t('web.packDetail.useThisVersion')}
		</Btn>
	{/snippet}
</Modal>

<!-- replace this pack's zip with one from this computer -->
<Modal title={t('web.packDetail.replaceFileTitle', { key: key ?? '' })} bind:open={replaceOpen}>
	<FileDrop bind:file={replaceFile} accept=".zip" hint={t('web.packDetail.dropTheNewZip')} />
	<p class="dim modalnote">
		{t('web.packDetail.replaceExplains', { file: pack?.filename ?? '' })}
	</p>
	{#if pack?.remote}
		<p class="dim modalnote">
			{t('web.packDetail.replaceDropsProvider', { provider: pack.source })}
		</p>
	{/if}
	{#snippet footer()}
		<Btn onclick={() => (replaceOpen = false)}>{t('web.packDetail.cancel')}</Btn>
		<Btn
			variant="primary"
			icon="upload"
			disabled={!replaceFile}
			loading={busy === 'replace'}
			onclick={replacePack}
		>
			{t('web.packDetail.replace')}
		</Btn>
	{/snippet}
</Modal>

<style lang="scss">
	.crumb {
		font-size: 0.875rem;
		font-weight: 400;
	}

	// the provider mark, its name and the external-link cue read as one link
	// badge + when it was measured + the Test button, on one baseline
	.reach {
		display: flex;
		flex-wrap: wrap;
		align-items: center;
		gap: 0.5rem;
	}

	.when {
		font-size: 0.75rem;
	}

	.tabbody {
		margin-top: 1rem;
	}

	.gap {
		height: 1rem;
	}

	.modalnote {
		margin: 0.75rem 0 0;
		font-size: 0.8125rem;
		line-height: 1.5;
	}

	// the two overview panels sit side by side where there is room, and stack
	// before either one has to squeeze its info grid into one column
	// one panel per row: side by side, each one's info grid had to fold its
	// columns to fit, which is what made "Namespaces" wrap into a stack
	.stack {
		display: flex;
		flex-direction: column;
		gap: 1rem;
	}

	.withicon {
		display: flex;
		gap: 1rem;
		align-items: flex-start;
	}

	// pack.png is 128px art; rendering it larger than its own resolution only
	// blurs it, and image-rendering keeps the pixel edges where it is scaled
	.icon {
		width: 4rem;
		height: 4rem;
		flex: none;
		border-radius: var(--radius-input);
		image-rendering: pixelated;
		background: var(--bg-terminal);
	}

	.iconside {
		flex: 1;
		min-width: 0;
	}

	.warnnote {
		display: flex;
		align-items: center;
		gap: 0.5rem;
		margin: 0.75rem 0 0;
		font-size: 0.8125rem;
		color: var(--warning);
	}

	.note {
		margin: 0.75rem 0 0;
		font-size: 0.8125rem;
	}

	.empty {
		margin: 0;
	}

	.stats {
		display: flex;
		flex-wrap: wrap;
		gap: 0.75rem 2rem;
		margin-bottom: 1rem;
	}

	.stat {
		display: flex;
		flex-direction: column;
	}

	.sv {
		font-size: 1.25rem;
		font-weight: 700;
		color: var(--text-heading);
		font-variant-numeric: tabular-nums;

		&.bad {
			color: var(--error);
		}
	}

	.sl {
		font-size: 0.75rem;
	}

	.bad {
		color: var(--error);
	}

	.fail {
		color: var(--warning);
	}

	.ua {
		font-size: 0.75rem;
		@include ellipsis;
	}
</style>
