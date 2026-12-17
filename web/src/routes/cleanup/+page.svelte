<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t } from '$lib/i18n.svelte';
	import { onMount } from 'svelte';
	import { goto } from '$app/navigation';
	import { api, post } from '$lib/api';
	import { fmtBytes } from '@belikhun/luna-ui-kit/format';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import Dropdown from '@belikhun/luna-ui-kit/components/Dropdown.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import Modal from '@belikhun/luna-ui-kit/components/Modal.svelte';
	import ResourceTable from '@belikhun/luna-ui-kit/components/ResourceTable.svelte';
	import type { Column, TableFilterGroup } from '@belikhun/luna-ui-kit/components/table';
	import { menuGroups, type ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import ProgressBar from '@belikhun/luna-ui-kit/components/ProgressBar.svelte';
	import RefreshControl from '@belikhun/luna-ui-kit/components/RefreshControl.svelte';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';

	let plan: any = $state(null);
	let busy = $state(false);
	let loading = $state(true);
	let loaded = $state(false);
	let scanError = $state('');
	let lastUpdated: number | null = $state(null);
	let confirmOpen = $state(false);

	const columns: Column[] = $derived([
		{ id: 'instance', label: t('web.env.instance'), sortable: true, width: 140 },
		{ id: 'kind', label: t('web.cleanup.colKind'), sortable: true, width: 140 },
		{ id: 'path', label: t('web.cleanup.colPath') },
		{ id: 'size', label: t('web.cleanup.colSize'), sortable: true, width: 180 }
	]);

	/** The junk kinds actually present, so the filter never offers an empty one. */
	const junkFilters: TableFilterGroup<any>[] = $derived([
		{
			id: 'kind',
			label: t('web.env.filterKind'),
			options: [
				{ value: 'any', label: t('web.env.anyKind') },
				...[...new Set(((plan?.junk ?? []) as any[]).map((item) => item.kind as string))]
					.sort()
					.map((kind) => ({
						value: kind,
						label: kind,
						match: (item: any) => item.kind === kind
					}))
			]
		}
	]);

	function junkActions(item: any): ContextMenuItem[] {
		return menuGroups(
			[
				{
					label: t('web.cleanup.openInstance', { name: item.instance }),
					icon: 'server',
					disabled: !item.instance || item.instance === '—',
					action: () => goto(`/instances/${item.instance}`)
				}
			],
			[
				{
					id: 'copy-path',
					label: t('web.cleanup.copyPath'),
					icon: 'copy',
					action: () => navigator.clipboard?.writeText(item.path)
				}
			]
		);
	}

	async function refresh(): Promise<void> {
		loading = true;

		try {
			plan = (await api('/cleanup')).plan;
			scanError = '';
			lastUpdated = Date.now();
		} catch (err) {
			scanError = (err as Error).message;
			Notify.error(t('web.cleanup.loadFailed'), { detail: scanError });
		} finally {
			loading = false;
			loaded = true;
		}
	}

	onMount(refresh);

	const byKind = $derived.by(() => {
		if (!plan) {
			return [];
		}

		const totals = new Map<string, { count: number; bytes: number }>();

		for (const item of plan.junk) {
			const cur = totals.get(item.kind) ?? { count: 0, bytes: 0 };

			totals.set(item.kind, { count: cur.count + 1, bytes: cur.bytes + item.bytes });
		}

		return [...totals.entries()];
	});

	const logBytes = $derived(
		plan ? plan.logs.reduce((total: number, log: any) => total + log.bytes, 0) : 0
	);

	const largestJunk = $derived(
		plan ? Math.max(1, ...plan.junk.map((item: any) => item.bytes)) : 1
	);

	/** junk + logs; plan.totalBytes only counts deletions, logs are archived */
	const planTotal = $derived(Math.max(1, (plan?.totalBytes ?? 0) + logBytes));

	const share = (bytes: number): string => t('web.cleanup.ofPlan', { percent: Math.round((bytes / planTotal) * 100) });

	async function execute(): Promise<void> {
		confirmOpen = false;
		busy = true;

		const note = Notify.loading(t('web.cleanup.working'));

		try {
			const res = await post('/cleanup');

			note.set({
				level: 'success',
				message: t('web.cleanup.freed', { size: fmtBytes(res.freedBytes), count: res.deleted }),
				detail: t('web.cleanup.archived', { count: res.archivedLogs, archives: res.archives.length }),
				closeable: true
			});

			await refresh();
		} catch (err) {
			note.set({
				level: 'error',
				message: t('web.cleanup.failed'),
				detail: (err as Error).message,
				closeable: true
			});
		}

		busy = false;
	}

	let selected: Set<string> = $state(new Set());

	/** The row the header's Actions dropdown acts on. */
	const one = $derived((plan?.junk ?? []).find((row: any) => selected.has(row.path)));
</script>

<svelte:head><title>{t('web.nav.cleanup')} | Luna Console</title></svelte:head>

<PageHeader
	title={t('web.nav.cleanup')}
	description={t('web.cleanup.pageDescription')}
>
	{#snippet actions()}
		<RefreshControl onrefresh={refresh} {lastUpdated} {loading} storageKey="cleanup" />
		<Dropdown label={t('web.common.actions')} disabled={!one} menu={one ? junkActions(one) : []} />
		<Btn
			variant="primary"
			icon="broom"
			loading={busy}
			disabled={!plan || (plan.junk.length === 0 && plan.logs.length === 0)}
			onclick={() => (confirmOpen = true)}
		>
			{t('web.cleanup.run')}
		</Btn>
	{/snippet}
</PageHeader>

{#if plan}
	<div class="cards">
		{#each byKind as [kind, totals]}
			<div class="card">
				<div class="num">{fmtBytes(totals.bytes)}</div>
				<div class="dim">{kind} · {t('web.cleanup.itemCount', { count: totals.count })}</div>
				<ProgressBar value={totals.bytes} max={planTotal} right={share(totals.bytes)} />
			</div>
		{/each}
		<div class="card">
			<div class="num">{plan.logs.length}</div>
			<div class="dim">{t('web.cleanup.rotatedLogs', { size: fmtBytes(logBytes) })}</div>
			<ProgressBar value={logBytes} max={planTotal} color="success" right={share(logBytes)} />
		</div>
		<div class="card">
			<div class="num total">{fmtBytes(plan.totalBytes)}</div>
			<div class="dim">{t('web.cleanup.totalToFree')}</div>
		</div>
	</div>

	{#each plan.notes as note}
		<p class="dim note">{t('web.cleanup.note')} {note}</p>
	{/each}
{/if}

<Panel title={t('web.cleanup.plannedDeletions')} count={plan ? plan.junk.length : undefined} flush>
	<ResourceTable
		tableId="cleanup-junk"
		{columns}
		rows={plan?.junk ?? []}
		loading={!loaded}
		getId={(item) => item.path}
		searchValue={(item) => `${item.instance} ${item.kind} ${item.path}`}
		searchPlaceholder={t('web.cleanup.findPath')}
		filters={junkFilters}
		selectable="single"
		bind:selected
		rowActions={junkActions}
		rowLabel={(item) => item.path}
		noun={t('web.cleanup.noun')}
		sortValue={(item, col) => (col === 'size' ? item.bytes : (item as any)[col])}
		maxHeight="46vh"
		emptyTitle={scanError ? t('web.cleanup.loadFailed') : t('web.cleanup.nothingToDelete')}
		emptyText={scanError}
	>
		{#snippet cell(item, col)}
			{#if col === 'instance'}
				{item.instance}
			{:else if col === 'kind'}
				{item.kind}
			{:else if col === 'path'}
				<span class="mono dim">{item.path}</span>
			{:else}
				<ProgressBar
					compact
					value={item.bytes}
					max={largestJunk}
					right={fmtBytes(item.bytes)}
				/>
			{/if}
		{/snippet}
	</ResourceTable>
</Panel>

<Modal title={t('web.cleanup.run')} bind:open={confirmOpen}>
	<p>
		{t('web.cleanup.confirmBody', { size: plan ? fmtBytes(plan.totalBytes) : '' })}
		<code class="inline">logs/&lt;instance&gt;/&lt;YYYY-MM&gt;.log.gz</code>.
	</p>
	{#snippet footer()}
		<Btn onclick={() => (confirmOpen = false)}>{t('web.common.cancel')}</Btn>
		<Btn variant="primary" onclick={execute}>{t('web.cleanup.confirmAction')}</Btn>
	{/snippet}
</Modal>

<style lang="scss">
	.cards {
		display: grid;
		grid-template-columns: repeat(auto-fit, minmax(11.25rem, 1fr));
		gap: 0.75rem;
		margin-bottom: 0.75rem;
	}

	.card {
		background: var(--bg-panel);
		border: 0.1rem solid var(--border-divider);
		border-radius: var(--radius-container);
		padding: 0.875rem 1rem;

		// the bar is a ProgressBar instance, hence :global
		:global(.pb) {
			margin-top: 0.625rem;
		}
	}

	.num {
		font-size: 1.5rem;
		font-weight: 700;
		color: var(--text-heading);

		&.total {
			color: var(--success);
		}
	}

	.note {
		margin: 0.25rem 0 0.75rem;
	}
</style>
