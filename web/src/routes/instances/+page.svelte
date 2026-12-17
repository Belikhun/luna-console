<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t } from '$lib/i18n.svelte';
	import { Authz } from '$lib/authz.svelte';
	import { onMount, untrack } from 'svelte';
	import { goto } from '$app/navigation';
	import { instanceTabPath } from '$lib/components/instancetabs';
	import { api, type InstanceRow } from '$lib/api';
	import { fmtDuration } from '@belikhun/luna-ui-kit/format';
	import { cpuCeiling, fmtCpuPct } from '$lib/format';
	import { SOFTWARE_IDS, traitsOf } from '$core/software';
	import { parseMemoryMb } from '$core/memory';
	import SoftwareLabel from '$lib/components/SoftwareLabel.svelte';
	import StatusBadge from '@belikhun/luna-ui-kit/components/StatusBadge.svelte';
	import Dropdown from '@belikhun/luna-ui-kit/components/Dropdown.svelte';
	import Tabs from '@belikhun/luna-ui-kit/components/Tabs.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import SearchInput from '@belikhun/luna-ui-kit/components/SearchInput.svelte';
	import ResourceTable from '@belikhun/luna-ui-kit/components/ResourceTable.svelte';
	import type { Column, TableFilterGroup } from '@belikhun/luna-ui-kit/components/table';
	import RefreshControl from '@belikhun/luna-ui-kit/components/RefreshControl.svelte';
	import SplitBtn from '@belikhun/luna-ui-kit/components/SplitBtn.svelte';
	import DetailPanel from '@belikhun/luna-ui-kit/components/DetailPanel.svelte';
	import ContextMenu from '@belikhun/luna-ui-kit/components/ContextMenu.svelte';
	import { menuGroups, type ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import ProgressBar from '@belikhun/luna-ui-kit/components/ProgressBar.svelte';
	import ScheduleQuickModal from '$lib/components/ScheduleQuickModal.svelte';
	import DeleteInstanceModal from '$lib/components/DeleteInstanceModal.svelte';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';
	import { instanceStateJob, type StateAction } from '$lib/instancejobs';
	import { onJobFlash } from '$lib/jobflash';
	import { ResourceMetaIndex, resourceMetaColumns } from '$lib/resourcemeta.svelte';
	import ResourceMetaCell from '$lib/components/ResourceMetaCell.svelte';
	import { selectedResourceIds, withCopyResourceId } from '@belikhun/luna-ui-kit/resourceid';
	import type { UptimeDayPoint } from '$lib/components/uptime';
	import InstanceDetails from './InstanceDetails.svelte';
	import EventsTable from '$lib/components/EventsTable.svelte';
	import InstanceGlance from './InstanceGlance.svelte';
	import { MB, trendSeries, type InstanceEvent, type InstanceHistory, type RowTrends } from './details';
	import CellStack from '@belikhun/luna-ui-kit/components/CellStack.svelte';
	import MiniSpark from '@belikhun/luna-ui-kit/components/MiniSpark.svelte';
	import UptimeTimeline from '$lib/components/UptimeTimeline.svelte';
	import type { SeriesUnit } from '@belikhun/luna-ui-kit/components/chart';

	type Row = InstanceRow & { externalOnly?: boolean };

	let rows: InstanceRow[] = $state([]);

	// the softwares present in the cluster right now, in the traits table's order
	const usedSoftware = $derived(
		SOFTWARE_IDS.filter((software) => rows.some((row) => row.software === software))
	);
	/** Externals run on another machine, so LunaCore's heartbeat is all we know of them. */
	let externals: Array<{
		name: string;
		external: string;
		lunaStatus: string | null;
		players: { online: number; max: number } | null;
		tps: number | null;
		heapUsedMb: number | null;
		heapMaxMb: number | null;
		uptimeMs: number | null;
	}> = $state([]);
	let hostMemMb = $state(0);
	/** Each row's last hour and uptime record, for the table's small charts */
	let trends = $state.raw<Record<string, RowTrends>>({});
	let selected: Set<string> = $state(new Set());
	let loading = $state(true);

	/** whether the account may create instances at all; the verb says why when not */
	const canCreate = $derived(Authz.can('instance:Create'));
	let detailTab = $state('details');
	let panelLocation: 'bottom' | 'right' = $state('bottom');
	let panelSize = $state(42);
	let lastUpdated: number | null = $state(null);
	let scheduleOpen = $state(false);
	let scheduleTargets: string[] = $state([]);
	let deleteOpen = $state(false);
	let deleteTargets = $state<string[]>([]);
	/** name of the primary daemon; what "no owner" means in the registry */
	let hostName = $state('');

	/** Open the quick one-shot scheduler for the given instances. */
	function openScheduler(targets: string[]): void {
		if (!targets.length) {
			return;
		}

		scheduleTargets = targets;
		scheduleOpen = true;
	}

	/**
	 * Confirm a delete here rather than on the instance's own page; asking a
	 * question must not navigate away from the table the user is working in.
	 */
	function askDelete(targets: string[]): void {
		if (targets.length === 0) {
			return;
		}

		deleteTargets = targets;
		deleteOpen = true;
	}

	// external servers have a name and an address and nothing else; they are
	// listed for completeness and rendered dimmed
	const allRows: Row[] = $derived([
		...rows,
		...externals.map(
			(entry) =>
				({
					name: entry.name,
					external: entry.external,
					externalOnly: true,
					// heartbeat-derived metrics; everything else stays blank for externals
					players: entry.players,
					tps: entry.tps,
					heapUsedMb: entry.heapUsedMb,
					heapMaxMb: entry.heapMaxMb,
					uptimeMs: entry.uptimeMs,
					lunaStatus: entry.lunaStatus
				}) as unknown as Row
		)
	]);

	const one = $derived(
		selected.size === 1 ? rows.find((row) => selected.has(row.name)) : undefined
	);

	/**
	 * States whose instance still owns a live screen session, so stopping and
	 * restarting apply. An auto-restarting one is between JVMs, not down.
	 */
	const UP_STATES = ['running', 'starting', 'auto-restarting'];

	const selRows = $derived(rows.filter((row) => selected.has(row.name)));
	const anyStopped = $derived(selRows.some((row) => row.state === 'stopped'));
	const anyUp = $derived(
		selRows.some((row) => UP_STATES.includes(row.state ?? ''))
	);

	// who created each instance and its tags, for the owner/tag columns and the tag filter
	const meta = new ResourceMetaIndex('instance');

	// a server the proxy routes to but luna does not own is no resource of ours
	function instanceId(row: Row): string | null {
		return row.externalOnly
			? null
			: meta.idOf(row.name);
	}

	$effect(() => {
		void meta.sync(allRows.map((row) => row.name));
	});

	const filters: TableFilterGroup<Row>[] = $derived([
		{
			id: 'state',
			label: t('web.instances.filterState'),
			options: [
				{ value: 'any', label: t('web.instances.anyState') },
				{ value: 'running', label: t('web.instances.running'), match: (row) => row.state === 'running' },
				{ value: 'stopped', label: t('web.instances.stopped'), match: (row) => row.state === 'stopped' },
				{
					value: 'transitioning',
					label: t('web.instances.transitioning'),
					match: (row) =>
						row.state === 'starting' ||
						row.state === 'stopping' ||
						row.state === 'restarting' ||
						row.state === 'auto-restarting' ||
						row.state === 'provisioning' ||
						row.state === 'deleting'
				},
				{
					value: 'unhealthy',
					label: t('web.instances.failingChecks'),
					match: (row) => !!row.checks?.some((check) => check.ok === false)
				}
			]
		},
		{
			id: 'kind',
			label: t('web.instances.filterType'),
			options: [
				{ value: 'any', label: t('web.instances.anyType') },
				// one chip per software the cluster actually runs; listing all ten
				// when nine of them are unused is a filter nobody can use
				...usedSoftware.map((software) => ({
					value: software,
					label: t(traitsOf(software).label),
					match: (row: InstanceRow) => row.software === software
				})),
				{ value: 'external', label: t('web.instances.externalServers'), match: (row) => !!row.externalOnly }
			]
		},
		meta.tagFilter<Row>((row) => row.name)
	]);

	const columns: Column[] = $derived([
		{ id: 'name', label: t('web.common.name'), sortable: true, minWidth: 100 },
		{ id: 'state', label: t('web.instances.colState'), sortable: true },
		{ id: 'checks', label: t('web.instances.colChecks') },
		{ id: 'machine', label: t('web.instances.colMachine'), sortable: true },
		// who owns an instance is what an operator scans a fleet for, so it sits
		// beside the machine rather than past the scroll edge with the tags
		...resourceMetaColumns().filter((column) => column.id === 'createdBy'),
		{ id: 'software', label: t('web.instances.colSoftware'), sortable: true },
		{ id: 'version', label: t('web.groups.colVersion'), sortable: true },
		{ id: 'port', label: t('web.instances.colPort'), sortable: true },
		// the configured heap is static and the RSS column beside it shows what the
		// server really uses; hidden to make room for the owner
		{ id: 'memory', label: t('web.instances.colMemory'), hidden: true },
		{ id: 'cpu', label: 'CPU', sortable: true, width: 140, align: 'right' },
		{ id: 'rss', label: t('web.instances.colRss'), sortable: true, width: 140, align: 'right' },
		{ id: 'tps', label: 'TPS', sortable: true, width: 120, align: 'right' },
		// heap duplicates what Mem (RSS) already conveys at a glance, and thirteen
		// visible columns overflow the table; it is one gear-click away instead
		{ id: 'heap', label: t('web.instances.colHeap'), sortable: true, hidden: true },
		{ id: 'uptime', label: t('web.instances.colUptime'), sortable: true, hidden: true },
		{ id: 'uptime30', label: t('web.instances.detail.uptime30'), sortable: true },
		{ id: 'players', label: t('web.instances.colPlayers'), sortable: true, width: 110, align: 'right' },
		{ id: 'profile', label: t('web.instances.colProfile'), hidden: true },
		{ id: 'pid', label: t('web.instances.colPid'), hidden: true },
		...resourceMetaColumns().filter((column) => column.id !== 'createdBy')
	]);

	function sortValue(row: Row, col: string): string | number | null {
		switch (col) {
			case 'name':
				return row.name;

			// externals have no state, and sort last
			case 'state':
				return row.state ?? 'zz';

			case 'machine':
				return row.externalOnly ? 'zz' : (row.daemon ?? hostName);

			case 'software':
				return row.software;

			case 'version':
				return row.mcVersion ?? '';

			case 'port':
				return row.port ?? 0;

			// a missing metric sorts below zero rather than alongside it
			case 'cpu':
				return row.cpu ?? -1;

			case 'rss':
				return row.rssMb ?? -1;

			case 'tps':
				return row.tps ?? -1;

			case 'heap':
				return row.heapUsedMb ?? -1;

			case 'uptime':
				return row.uptimeMs ?? -1;

			case 'uptime30':
				return trends[row.name]?.uptime?.pct ?? -1;

			case 'players':
				return row.players?.online ?? -1;

			default:
				return meta.sortValue(row.name, col);
		}
	}

	async function refresh(): Promise<void> {
		try {
			const data = await api('/instances?trends=1');

			rows = data.instances;
			trends = data.trends ?? {};
			externals = data.externals;
			hostMemMb = data.hostMemMb ?? 0;
			lastUpdated = Date.now();
		} catch (err) {
			Notify.error(t('web.instances.refreshFailed'), { detail: (err as Error).message });
		}

		loading = false;
	}

	onMount(() => {
		void refresh();

		// the primary daemon's name is what a row with no owner belongs to
		void api('/host')
			.then((host) => (hostName = host.name ?? ''))
			.catch(() => {});

		// jobs this page did not start; a create finishing after the launch page
		// navigated here, a card's "Start now"; still change the table
		return onJobFlash(() => void refresh());
	});

	async function stateAction(action: StateAction, among: Row[] = selRows): Promise<void> {
		// only act on rows the action can actually apply to
		const targets = among.filter((row) =>
			action === 'start' ? row.state === 'stopped' : UP_STATES.includes(row.state ?? '')
		);

		if (!targets.length) {
			return;
		}

		// one flash card per instance, each following its own job live
		await Promise.all(targets.map((target) => instanceStateJob(target.name, action)));

		await refresh();
	}

	/** Heap ceiling in MB, or 0 when the configured string cannot be read. */
	function heapMb(memory: string | undefined): number {
		return parseMemoryMb(memory) ?? 0;
	}

	/** Tick-rate band: 20 is the ceiling, below 15 the server is visibly lagging. */
	function tpsClass(tps: number): string {
		if (tps >= 19) {
			return 'good';
		}

		return tps >= 15 ? 'fair' : 'poor';
	}

	/**
	 * Tone for the tick-rate bar. It cannot use `color="auto"`: that reads a full bar
	 * as danger, which is right for CPU and heap but exactly backwards for TPS, where
	 * a full bar is a healthy server.
	 */
	function tpsTone(tps: number): 'success' | 'warning' | 'danger' {
		if (tps >= 19) {
			return 'success';
		}

		return tps >= 15 ? 'warning' : 'danger';
	}

	/**
	 * The verbs for a set of instances: the toolbar's Actions menu over the
	 * selection, and a row's own menu (`rowActions`). State changes, scheduling
	 * and deletion act on every target they apply to; the verbs that open one
	 * instance's screen are disabled with the reason when several are picked.
	 */
	function instanceActions(targets: Row[]): ContextMenuItem[] {
		const single = targets.length === 1
			? targets[0]!
			: undefined;
		const many = targets.length > 1;
		const pickOne = many
			? t('web.instances.pickSingle')
			: undefined;

		// a mid-provision instance has no directory or registry entry to act on yet
		const busy = (row: Row): boolean => row.state === 'provisioning' || row.state === 'deleting';
		const singleBlocked = !single || busy(single);
		const singleHint = pickOne ?? (single && busy(single) ? `${single.name} is still ${single.state}` : undefined);

		const startable = targets.filter((row) => row.state === 'stopped');
		const running = targets.filter((row) => UP_STATES.includes(row.state ?? ''));
		const schedulable = targets.filter((row) => !busy(row) && !row.externalOnly);
		const deletable = targets.filter((row) => row.state === 'stopped' && row.name !== 'proxy' && !row.externalOnly);

		// a bulk verb names how many of the picked instances it will touch
		const counted = (label: string, applies: Row[]): string =>
			many
				? `${label} (${applies.length}/${targets.length})`
				: label;

		const deleteHint = deletable.length > 0
			? undefined
			: targets.some((row) => row.name === 'proxy') && targets.length === 1
				? t('web.instances.proxyUndeletable')
				: t('web.instances.stopFirst');

		return menuGroups(
			[
				{
					label: t('web.instances.connectConsole'),
					icon: 'code',
					disabled: singleBlocked,
					hint: singleHint,
					action: () => single && goto(`/instances/${single.name}/console`)
				},
				{
					label: t('web.instances.viewDetails'),
					icon: 'circleInfo',
					disabled: singleBlocked,
					hint: singleHint,
					action: () => single && goto(`/instances/${single.name}`)
				},
				{
					label: t('web.instances.openFiles'),
					icon: 'folder',
					disabled: singleBlocked,
					hint: singleHint,
					action: () => single && goto(`/instances/${single.name}/files`)
				}
			],
			[
				{
					label: counted(t('web.instances.startInstance'), startable),
					icon: 'play',
					disabled: startable.length === 0,
					hint: startable.length === 0
						? (single ? t('web.instances.alreadyState', { name: single.name, state: single.state ?? '' }) : t('web.instances.noneStopped'))
						: undefined,
					action: () => void stateAction('start', startable)
				},
				{
					label: counted(t('web.instances.stopInstance'), running),
					icon: 'stop',
					disabled: running.length === 0,
					hint: running.length === 0
						? (single ? `${single.name} is not running` : t('web.instances.noneRunning'))
						: undefined,
					action: () => void stateAction('stop', running)
				},
				{
					label: counted(t('web.instances.restartInstance'), running),
					icon: 'rotate',
					disabled: running.length === 0,
					hint: running.length === 0
						? (single ? `${single.name} is not running` : t('web.instances.noneRunning'))
						: undefined,
					action: () => void stateAction('restart', running)
				}
			],
			[
				{
					label: counted(t('web.instances.scheduleAction'), schedulable),
					icon: 'clock',
					disabled: schedulable.length === 0,
					hint: schedulable.length === 0 ? singleHint : undefined,
					action: () => openScheduler(schedulable.map((row) => row.name))
				},
				{
					label: t('web.instances.manage'),
					icon: 'sliders',
					disabled: singleBlocked,
					hint: singleHint,
					submenu: single
						? [
								{
									label: t('web.nav.plugins'),
									icon: 'plug',
									action: () => goto(instanceTabPath(single.name, 'plugins'))
								},
								{
									label: t('web.instances.configuration'),
									icon: 'sliders',
									action: () => goto(instanceTabPath(single.name, 'config'))
								},
								{
									label: t('web.instances.networking'),
									icon: 'sitemap',
									action: () => goto(instanceTabPath(single.name, 'network'))
								},
								{
									label: t('web.instances.logs'),
									icon: 'scroll',
									action: () => goto(instanceTabPath(single.name, 'logs'))
								}
							]
						: undefined
				}
			],
			[
				{
					id: 'copy-address',
					label: t('web.instances.copyAddress'),
					icon: 'copy',
					// the daemon resolves this to the owning machine's host; an external
					// server advertises its own, and a mid-provision row has none yet
					disabled: !single || !(single.address ?? single.external),
					hint: pickOne ?? (single && (single.address ?? single.external) ? undefined : t('web.instances.noAddressYet')),
					action: () => single && navigator.clipboard?.writeText(single.address ?? single.external ?? '')
				}
			],
			[
				{
					label: counted(t('web.instances.deleteInstance'), deletable),
					icon: 'trash',
					color: 'danger',
					disabled: deletable.length === 0,
					hint: deleteHint,
					action: () => askDelete(deletable.map((row) => row.name))
				}
			]
		);
	}

	/**
	 * A row's menu acts on the whole selection when the row is part of it, and on
	 * that row alone otherwise, so right-clicking one of five ticked rows offers
	 * the same verbs as the Actions menu.
	 */
	function rowActions(row: Row): ContextMenuItem[] {
		const targets = selected.has(row.name) && selRows.length > 0
			? selRows
			: [row];

		return instanceActions(targets);
	}

	/** The selected instance's sampled hour, events and uptime record, for the split panel. */
	let panelMetrics = $state.raw<{
		name: string;
		history: InstanceHistory;
		events: InstanceEvent[];
		uptime: UptimeDayPoint[] | null;
	} | null>(null);
	let panelMetricsFailed = $state<string | null>(null);
	let metricsTicket = 0;

	async function loadPanelMetrics(name: string): Promise<void> {
		const ticket = ++metricsTicket;

		try {
			const data = (await api(`/instances/${encodeURIComponent(name)}/metrics`)) as {
				history: InstanceHistory;
				events: InstanceEvent[];
				uptime?: { days: UptimeDayPoint[] } | null;
			};

			if (ticket !== metricsTicket) {
				return;
			}

			panelMetrics = {
				name,
				history: data.history,
				events: data.events,
				uptime: data.uptime?.days ?? null
			};
			panelMetricsFailed = null;
		} catch (err) {
			// the panel's figures keep what the list knows; the charts say why they are missing
			if (ticket === metricsTicket) {
				panelMetricsFailed = (err as Error).message;
			}
		}
	}

	// read again on every list refresh, so the panel's hour moves with the table
	$effect(() => {
		const name = one?.external
			? null
			: one?.name;

		void lastUpdated;

		if (name) {
			untrack(() => void loadPanelMetrics(name));
		}
	});
</script>

<svelte:head><title>{t('web.nav.instancesList')} | Luna Console</title></svelte:head>

<!-- a row's last hour beside its figure; nothing when the hour measured nothing -->
{#snippet trend(name: string, metric: 'cpu' | 'rssMb' | 'tps' | 'players', unit: SeriesUnit, label: string, scale: number = 1)}
	{@const series = trendSeries(trends[name], metric, unit, scale)}
	{#if series}
		<MiniSpark {series} {label} width={3} height={1.5} />
	{/if}
{/snippet}

<div class="split-view">
	<div class="main-col">
		<PageHeader
			title={t('web.nav.instancesList')}
			count="{selected.size ? `${selected.size}/` : ''}{allRows.length}"
			info={t('web.guide.instances')}
		>
			{#snippet actions()}
				<RefreshControl onrefresh={refresh} {lastUpdated} {loading} storageKey="instances" />
				<Btn disabled={!one} onclick={() => one && goto(`/instances/${one.name}/console`)}>{t('web.instances.connect')}</Btn>
				<Dropdown
					label={t('web.instances.colState')}
					disabled={selected.size === 0}
					items={[
						{
							label: t('web.instances.startInstance'), icon: 'play', disabled: !anyStopped,
							action: () => void stateAction('start')
						},
						{
							label: t('web.instances.stopInstance'), icon: 'stop', disabled: !anyUp,
							action: () => void stateAction('stop')
						},
						{
							label: t('web.instances.restartInstance'), icon: 'rotate', disabled: !anyUp,
							action: () => void stateAction('restart')
						},
						{ divider: true, label: '' },
						{
							label: t('web.instances.scheduleAction'), icon: 'clock',
							action: () => openScheduler(selRows.map((row) => row.name))
						}
					]}
				/>
				<!-- the selection's verbs are the row's verbs; one declaration, two
				     places to reach it (here and the row's context menu) -->
				<Dropdown label={t('web.common.actions')} disabled={selRows.length === 0} menu={withCopyResourceId(instanceActions(selRows), selectedResourceIds(selRows, instanceId))} />
				<SplitBtn
					primary
					label={t('web.nav.launchInstance')}
					disabled={!canCreate}
					title={canCreate ? undefined : t('web.common.notAllowed', { action: 'instance:Create' })}
					onclick={() => goto('/instances/launch')}
					menu={[
						{
							label: t('web.instances.launchWizard'), icon: 'rocket',
							action: () => goto('/instances/launch')
						},
						{
							label: t('web.instances.launchModpack'), icon: 'box',
							action: () => goto('/instances/launch?source=modpack')
						},
						{ label: t('web.instances.cloneSelected'), icon: 'copy', disabled: true }
					]}
				/>
			{/snippet}
		</PageHeader>

		<Panel flush>
			<ResourceTable
				tableId="instances"
				{columns}
				rows={allRows}
				{loading}
				getId={(row) => row.name}
				searchValue={(row) =>
					`${row.name} ${row.state ?? 'external'} ${row.software ?? ''} ${row.mcVersion ?? ''} ${row.port ?? row.external ?? ''} ${row.daemon ?? hostName} ${meta.searchText(row.name)}`}
				searchPlaceholder={t('web.instances.searchPlaceholder')}
				selectable="multi"
				bind:selected
				{rowActions}
				rowLabel={(row) => row.name}
				noun={t('web.instances.noun')}
				{sortValue}
				rowLocked={(row) => !!row.externalOnly}
				resourceId={instanceId}
				{filters}
				pageSize={25}
				emptyTitle={t('web.instances.emptyTitle')}
				emptyText={t('web.instances.emptyText')}
			>
				{#snippet cell(row, col)}
					{#if col === 'createdBy' || col === 'tags'}
						<ResourceMetaCell index={meta} names={row.name} {col} />
					{:else if row.externalOnly}
						{#if col === 'name'}
							{row.name}
						{:else if col === 'state'}
							<StatusBadge state="external" label={t('web.instances.external')} />
						{:else if col === 'checks'}
							<!-- externals run elsewhere, so LunaCore's heartbeat is the only
							     thing that can say whether they are actually up -->
							{#if !row.lunaStatus}
								<span class="dim">–</span>
							{:else if row.lunaStatus === 'ONLINE'}
								<StatusBadge
									state="passed"
									label={t('web.instances.heartbeatOk')}
									detail={[
										{
											state: 'passed', label: t('web.instances.lunaHeartbeat'),
											detail: `${(row.tps ?? 0).toFixed(2)} TPS · ${row.players?.online ?? 0}/${row.players?.max ?? 0} players`
										}
									]}
								/>
							{:else}
								<StatusBadge
									state="warning"
									label={t('web.instances.noHeartbeat')}
									detail={[
										{
											state: 'failed', label: t('web.instances.lunaHeartbeat'), detail: t('web.instances.noHeartbeatDetail')
										}
									]}
								/>
							{/if}
						{:else if col === 'port'}
							<span class="mono">{row.external}</span>
						{:else if col === 'players'}
							{row.players ? `${row.players.online}/${row.players.max}` : '–'}
						{:else if col === 'tps'}
							{#if row.tps == null}
								<span class="dim">–</span>
							{:else}
								<span class="tps {tpsClass(row.tps)}">{row.tps.toFixed(2)}</span>
							{/if}
						{:else if col === 'heap'}
							{#if row.heapUsedMb == null || row.heapMaxMb == null}
								<span class="dim">–</span>
							{:else}
								<ProgressBar
									compact
									value={row.heapUsedMb}
									max={row.heapMaxMb}
									color="auto"
									right="{(row.heapUsedMb / 1024).toFixed(1)} GB"
								/>
							{/if}
						{:else if col === 'uptime'}
							{row.uptimeMs == null ? '–' : fmtDuration(row.uptimeMs)}
						{:else}
							<span class="dim">–</span>
						{/if}
					{:else if col === 'name'}
						<!-- the row itself is clickable, so the link must not double-fire -->
						<a href="/instances/{row.name}">
							{row.name}
						</a>
					{:else if col === 'state'}
						<!-- paused refines running rather than replacing it: verbs and
						     filters still treat the instance as up -->
						<CellStack>
							{#snippet main()}
								<StatusBadge state={row.paused && row.state === 'running' ? 'paused' : row.state} />
							{/snippet}
							{#snippet sub()}
								{#if row.state === 'running' && row.uptimeMs}
									{t('web.instances.detail.upFor', { span: fmtDuration(row.uptimeMs) })}
								{/if}
							{/snippet}
						</CellStack>
					{:else if col === 'checks'}
						{#if row.state === 'stopped'}
							<span class="dim">–</span>
						{:else}
							{@const passed = row.checks.filter((check) => check.ok).length}
							<StatusBadge
								state={passed === row.checks.length ? 'passed' : 'warning'}
								label={t('web.instances.checksPassed', { passed, total: row.checks.length })}
								detail={row.checks.map((check) => ({
									state: check.ok === undefined ? 'pending' : check.ok ? 'passed' : 'failed',
									label: check.name, detail: check.detail
								}))}
							/>
						{/if}
					{:else if col === 'machine'}
						{@const machine = row.daemon ?? hostName}
						{#if machine}
							<a href="/machines/{machine}">
								{machine}
							</a>
						{:else}
							<span class="dim">–</span>
						{/if}
					{:else if col === 'software'}
						<SoftwareLabel software={row.software} short />
					{:else if col === 'version'}
						{row.mcVersion ?? '–'}
					{:else if col === 'port'}
						{#if row.port == null}
							<span class="dim">–</span>
						{:else}
							<span class="mono">:{row.port}</span>
						{/if}
					{:else if col === 'memory'}
						{row.memory}
					{:else if col === 'cpu'}
						{#if row.cpu == null}
							<span class="dim">–</span>
						{:else}
							{@const ceiling = cpuCeiling(row.cpuCores)}
							<span class="chartcell">
								<CellStack align="right">
									{#snippet main()}
										<span class="mono" class:hot={row.cpu! / ceiling >= 0.7}>{fmtCpuPct(row.cpu!)}</span>
									{/snippet}
									{#snippet sub()}
										{#if row.cpuCores}
											{t('web.instances.detail.ofCores', { cores: String(row.cpuCores) })}
										{/if}
									{/snippet}
								</CellStack>
								{@render trend(row.name, 'cpu', 'percent', t('web.instances.cpuUtilization'))}
							</span>
						{/if}
					{:else if col === 'rss'}
						{#if row.rssMb == null}
							<span class="dim">–</span>
						{:else}
							<span class="chartcell">
								<CellStack align="right">
									{#snippet main()}
										<span class="mono">{(row.rssMb! / 1024).toFixed(1)} GB</span>
									{/snippet}
									{#snippet sub()}
										{#if row.memory}
											{t('web.instances.heapSetting', { memory: row.memory })}
										{/if}
									{/snippet}
								</CellStack>
								{@render trend(row.name, 'rssMb', 'bytes', t('web.instances.residentMemory'), MB)}
							</span>
						{/if}
					{:else if col === 'tps'}
						{#if row.tps == null}
							<span class="dim">–</span>
						{:else}
							<span class="chartcell">
								<span class="tps {tpsClass(row.tps)}">{row.tps.toFixed(2)}</span>
								{@render trend(row.name, 'tps', 'count', t('web.instances.tickRate'))}
							</span>
						{/if}
					{:else if col === 'uptime30'}
						{@const record = trends[row.name]?.uptime}
						{#if !record || record.pct === null}
							<span class="dim">–</span>
						{:else}
							<span class="chartcell left">
								<span class="mono uptime-pct" class:warn={record.pct < 99}>{`${Number(record.pct.toFixed(2))}%`}</span>
								<span class="strip">
									<UptimeTimeline days={record.days} count={14} compact height="0.875rem" label={t('web.instances.detail.uptime30')} />
								</span>
							</span>
						{/if}
					{:else if col === 'heap'}
						{#if row.heapUsedMb == null || row.heapMaxMb == null}
							<span class="dim">–</span>
						{:else}
							<ProgressBar
								compact
								value={row.heapUsedMb}
								max={row.heapMaxMb}
								color="auto"
								right="{(row.heapUsedMb / 1024).toFixed(1)} GB"
							/>
						{/if}
					{:else if col === 'uptime'}
						{fmtDuration(row.uptimeMs)}
					{:else if col === 'players'}
						{#if !row.players}
							<span class="dim">–</span>
						{:else}
							<span class="chartcell">
								<span class="mono">{row.players.online}/{row.players.max}</span>
								{@render trend(row.name, 'players', 'count', t('web.instances.colPlayers'))}
							</span>
						{/if}
					{:else if col === 'profile'}
						{row.profile}
					{:else if col === 'pid'}
						{row.javaPid ?? '–'}
					{/if}
				{/snippet}
			</ResourceTable>
		</Panel>

		{#if !one}
			<div class="hint dim">{t('web.instances.selectHint')}</div>
		{/if}
	</div>

	{#if one}
		<DetailPanel
			title={one.name}
			subtitle="({one.software}{one.mcVersion ? ` ${one.mcVersion}` : ''})"
			href="/instances/{one.name}"
			bind:location={panelLocation}
			bind:size={panelSize}
			onclose={() => (selected = new Set())}
		>
			{#snippet actions()}
				<StatusBadge state={one.paused ? 'paused' : one.state} />
				{#if panelLocation === 'right'}
					<!-- the side dock has no room for a labelled button; its name moves to the tooltip -->
					<Btn variant="icon" icon="chartLine" href={instanceTabPath(one.name, 'monitoring')} title={t('web.instances.glance.open')} />
				{:else}
					<Btn icon="chartLine" href={instanceTabPath(one.name, 'monitoring')}>{t('web.instances.glance.open')}</Btn>
				{/if}
			{/snippet}
			<Tabs
				tabs={[
					{ id: 'details', label: t('web.instances.details') },
					{ id: 'monitoring', label: t('web.instances.glance.tab') },
					{ id: 'checks', label: t('web.instances.statusChecks') },
					{ id: 'events', label: t('web.instances.events.tab') }
				]}
				bind:active={detailTab}
			/>
			<div class="detailbody">
				{#if detailTab === 'details'}
					<InstanceDetails
						row={one}
						history={panelMetrics?.name === one.name ? panelMetrics.history : null}
						uptimeDays={panelMetrics?.name === one.name ? panelMetrics.uptime : null}
						{hostMemMb}
						{hostName}
						{meta}
					/>
				{:else if detailTab === 'monitoring'}
					<InstanceGlance
						row={one}
						history={panelMetrics?.name === one.name ? panelMetrics.history : null}
						failed={panelMetricsFailed}
						dock={panelLocation}
					/>
				{:else if detailTab === 'events'}
					<EventsTable
						tableId="instances-panel-events"
						events={panelMetrics?.name === one.name ? panelMetrics.events : []}
						loading={panelMetrics?.name !== one.name && !panelMetricsFailed}
						emptyTitle={panelMetricsFailed ?? undefined}
						emptyText={panelMetricsFailed ? undefined : t('web.instances.events.noneHint')}
						maxHeight="16rem"
					/>
				{:else}
					{#each one.checks as check}
						<div class="checkrow">
							<StatusBadge
								state={check.ok === undefined ? 'unknown' : check.ok ? 'passed' : 'failed'}
							/>
							<b>{check.name}</b>
							<span class="dim">{check.detail}</span>
						</div>
					{/each}
				{/if}
			</div>
		</DetailPanel>
	{/if}
</div>


<ScheduleQuickModal bind:open={scheduleOpen} instances={scheduleTargets} />

<DeleteInstanceModal
	bind:open={deleteOpen}
	names={deleteTargets}
	ondeleted={(target) => {
		// the row reads "deleting" until the job finishes and then disappears;
		// drop it from the selection so the detail panel is not left holding it
		selected = new Set([...selected].filter((id) => id !== target));

		void refresh();
	}}
/>

<style lang="scss">
	// a figure and its hour's small chart side by side, the figure's edge kept
	// where the column's other figures end
	.chartcell {
		display: inline-flex;
		align-items: center;
		justify-content: flex-end;
		gap: 0.5rem;
		max-width: 100%;

		&.left {
			justify-content: flex-start;
		}

		.strip {
			width: 4.5rem;
		}

		// widest value is "99.99%"; a fixed slot keeps every strip on one edge
		.uptime-pct {
			min-width: 6ch;
			text-align: right;
		}
	}

	.hot,
	.warn {
		color: var(--warning);
	}

	.hint {
		margin-top: 1rem;
		text-align: center;
		font-size: 0.875rem;
	}

	// TPS is only meaningful against 20; the colour carries that, the number alone doesn't
	.tps {
		font-variant-numeric: tabular-nums;

		&.good {
			color: var(--success);
		}

		&.fair {
			color: var(--warning);
		}

		&.poor {
			color: var(--error);
		}
	}

	// a min-height keeps the panel from resizing as tabs change
	.detailbody {
		padding-top: 1rem;
		min-height: 7.5rem;
	}

	.checkrow {
		display: flex;
		gap: 0.875rem;
		align-items: baseline;
		padding: 0.5rem 0;
		border-bottom: 0.1rem solid var(--border-divider);

		&:last-child {
			border-bottom: none;
		}
	}
</style>
