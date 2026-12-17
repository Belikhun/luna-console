<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t } from '$lib/i18n.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, del, post } from '$lib/api';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import Dropdown from '@belikhun/luna-ui-kit/components/Dropdown.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import StatusBadge from '@belikhun/luna-ui-kit/components/StatusBadge.svelte';
	import ResourceTable from '@belikhun/luna-ui-kit/components/ResourceTable.svelte';
	import RefreshControl from '@belikhun/luna-ui-kit/components/RefreshControl.svelte';
	import ConfirmModal from '@belikhun/luna-ui-kit/components/ConfirmModal.svelte';
	import type { Column, TableFilterGroup } from '@belikhun/luna-ui-kit/components/table';
	import { menuGroups, type ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';
	import { ResourceMetaIndex, resourceMetaColumns } from '$lib/resourcemeta.svelte';
	import { withCopyResourceId } from '@belikhun/luna-ui-kit/resourceid';
	import { tooltip } from '@belikhun/luna-ui-kit/tooltip.svelte';
	import ResourceMetaCell from '$lib/components/ResourceMetaCell.svelte';

	/**
	 * Environment manager: the variables every instance's JVM inherits at startup
	 * and config files substitute as ${NAME}.
	 *
	 * One row per *value*, not per name; a variable with a machine override and an
	 * instance override is three rows, each carrying the source scope it comes from.
	 * That is deliberate: the question this screen answers is "what values exist and
	 * where do they apply", and hiding the narrower ones in a second table made the
	 * cluster-wide value look like the whole truth. The variable's own screen is
	 * where the layering is shown as one object.
	 */

	type Scope = 'global' | 'machine' | 'instance';

	interface ValueRow {
		/** `<scope>:<target>:<name>`; unique per value, not per variable */
		id: string;
		name: string;
		scope: Scope;
		/** Machine name or instance name; null at global scope */
		target: string | null;
		value: string;
		secret: boolean;
		description: string;
		/** The wider value this one shadows, when there is one */
		shadows: string | null;
	}

	let rows: ValueRow[] = $state([]);
	let loading = $state(false);
	let loaded = $state(false);
	let lastUpdated: number | null = $state(null);
	let selected: Set<string> = $state(new Set());

	let removeOpen = $state(false);
	/** the row the remove dialog is about; set by the remove verb, read on confirm */
	let removeRow = $state<ValueRow | null>(null);
	/** Secrets revealed this session, keyed by row id; dropped on reload */
	let revealed: Record<string, string> = $state({});

	async function refresh(): Promise<void> {
		loading = true;

		try {
			const data = await api('/env');

			const globals = new Map<string, { value: string; secret: boolean; description: string }>(
				(data.variables as Array<any>).map((entry) => [entry.name, entry])
			);

			const globalRows: ValueRow[] = (data.variables as Array<any>).map((entry) => ({
				id: `global::${entry.name}`,
				name: entry.name,
				scope: 'global',
				target: null,
				value: entry.value,
				secret: entry.secret,
				description: entry.description,
				shadows: null
			}));

			const overrideRows: ValueRow[] = (data.overrides as Array<any>).map((entry) => ({
				id: `${entry.scope}:${entry.target}:${entry.name}`,
				name: entry.name,
				scope: entry.scope,
				target: entry.target,
				value: entry.value,
				secret: entry.secret,
				description: globals.get(entry.name)?.description ?? '',
				shadows: globals.has(entry.name)
					? globals.get(entry.name)!.secret
						? '••••••••'
						: globals.get(entry.name)!.value
					: null
			}));

			rows = [...globalRows, ...overrideRows].sort(
				(a, b) => a.name.localeCompare(b.name) || SCOPE_ORDER[a.scope] - SCOPE_ORDER[b.scope]
			);

			lastUpdated = Date.now();
		} catch (err) {
			Notify.error(t('web.env.loadFailed'), { detail: (err as Error).message });
		} finally {
			loading = false;
			loaded = true;
		}
	}

	/** Weakest scope first, so a name's rows read in precedence order. */
	const SCOPE_ORDER: Record<Scope, number> = { global: 0, machine: 1, instance: 2 };

	onMount(() => {
		void refresh();
	});

	/** The variable's own screen: scopes, usage, resolution, history. */
	function detailHref(row: { name: string }): string {
		return `/environment/${encodeURIComponent(row.name)}`;
	}

	/** The wizard, prefilled to edit exactly this value. */
	function editHref(row: ValueRow): string {
		const params = new URLSearchParams({ name: row.name });

		if (row.scope === 'machine' && row.target) {
			params.set('machine', row.target);
		}

		if (row.scope === 'instance' && row.target) {
			params.set('instance', row.target);
		}

		return `/environment/new?${params}`;
	}

	/** The `?scope=` query the delete endpoint takes for this row. */
	function scopeQuery(row: ValueRow): string {
		if (row.scope === 'machine') {
			return `&machine=${encodeURIComponent(row.target ?? '')}`;
		}

		if (row.scope === 'instance') {
			return `&instance=${encodeURIComponent(row.target ?? '')}`;
		}

		return '';
	}

	/** Where this row's value applies, for the dialog and the outcome toast. */
	function whereOf(row: ValueRow): string {
		return row.scope === 'global'
			? t('web.env.fromEverywhere')
			: t('web.env.fromScope', { scope: row.scope, target: row.target ?? '' });
	}

	function remove(row: ValueRow): void {
		removeRow = row;
		removeOpen = true;
	}

	/** The narrower values a global remove leaves behind; the dialog's warning. */
	const removeNarrower = $derived(
		removeRow && removeRow.scope === 'global'
			? rows.filter((entry) => entry.name === removeRow!.name && entry.scope !== 'global').length
			: 0
	);

	async function removeConfirmed(): Promise<void> {
		const row = removeRow;

		if (!row) {
			return;
		}

		try {
			await del(`/env?name=${encodeURIComponent(row.name)}${scopeQuery(row)}`);
			Notify.success(t('web.env.removed', { name: row.name, where: whereOf(row) }), {
				detail: t('web.env.restartNote')
			});
			await refresh();
		} catch (err) {
			Notify.error(t('web.env.removeFailed', { name: row.name }), { detail: (err as Error).message });
		}
	}

	/**
	 * Reveal one secret in place. The value stays in this component's state and is
	 * dropped on reload; the server records the read, which the variable's History
	 * tab shows.
	 */
	async function reveal(row: ValueRow): Promise<void> {
		try {
			const result = await post(`/env/${encodeURIComponent(row.name)}/reveal`, {
				machine: row.scope === 'machine' ? row.target : undefined,
				instance: row.scope === 'instance' ? row.target : undefined
			});

			revealed = { ...revealed, [row.id]: result.value };
		} catch (err) {
			Notify.error(t('web.env.revealFailed', { name: row.name }), { detail: (err as Error).message });
		}
	}

	function hide(id: string): void {
		const next = { ...revealed };

		delete next[id];
		revealed = next;
	}

	// a variable is one resource however many scoped values it has
	const meta = new ResourceMetaIndex('env');

	$effect(() => {
		void meta.sync(rows.map((row) => row.name));
	});

	function sortValue(row: ValueRow, col: string): string | number | null {
		switch (col) {
			case 'name':
				return row.name;

			case 'source':
				return row.scope;

			case 'target':
				return row.target ?? '';

			default:
				return meta.sortValue(row.name, col);
		}
	}

	const columns: Column[] = $derived([
		{ id: 'name', label: t('web.common.name'), sortable: true, width: 230 },
		{ id: 'value', label: t('web.common.value') },
		{ id: 'source', label: t('web.env.colSource'), sortable: true, width: 120 },
		{ id: 'target', label: t('web.env.colTarget'), sortable: true, width: 190 },
		{ id: 'description', label: t('web.env.colDescription') },
		...resourceMetaColumns()
	]);

	const filters: TableFilterGroup<ValueRow>[] = $derived([
		{
			id: 'source',
			label: t('web.env.filterScope'),
			options: [
				{ value: 'any', label: t('web.catalog.anySource') },
				{ value: 'global', label: t('web.env.global'), match: (row) => row.scope === 'global' },
				{ value: 'machine', label: t('web.env.machine'), match: (row) => row.scope === 'machine' },
				{ value: 'instance', label: t('web.env.instance'), match: (row) => row.scope === 'instance' },
				{
					value: 'override',
					label: t('web.env.overridesOnly'),
					match: (row) => row.scope !== 'global'
				}
			]
		},
		{
			id: 'kind',
			label: t('web.env.filterKind'),
			options: [
				{ value: 'any', label: t('web.env.anyKind') },
				{ value: 'secret', label: t('web.env.secret'), match: (row) => row.secret },
				{ value: 'plain', label: t('web.env.plain'), match: (row) => !row.secret }
			]
		},
		meta.tagFilter<ValueRow>((row) => row.name)
	]);

	function rowActions(row: ValueRow): ContextMenuItem[] {
		return menuGroups(
			[
				{ label: t('web.env.openDetails'), icon: 'circleInfo', action: () => goto(detailHref(row)) }
			],
			[
				{ label: t('web.env.editValue'), icon: 'pen', action: () => goto(editHref(row)) },
				{
					label: t('web.env.addOverride'),
					icon: 'layerGroup',
					action: () => goto(`/environment/new?name=${encodeURIComponent(row.name)}`)
				},
				{
					label: revealed[row.id] !== undefined ? t('web.env.hideValue') : t('web.env.revealValue'),
					icon: revealed[row.id] !== undefined ? 'eyeSlash' : 'eye',
					disabled: !row.secret,
					action: () => (revealed[row.id] !== undefined ? hide(row.id) : reveal(row))
				}
			],
			[
				{
					id: 'copy-name',
					label: t('web.env.copyName'),
					icon: 'copy',
					action: () => navigator.clipboard?.writeText(row.name)
				},
				{
					id: 'copy-value',
					label: t('web.env.copyValue'),
					icon: 'copy',
					// a secret's value only reaches the browser once it has been revealed
					disabled: row.secret && revealed[row.id] === undefined,
					action: () => navigator.clipboard?.writeText(revealed[row.id] ?? row.value)
				}
			],
			[
				{
					label: row.scope === 'global' ? t('web.env.removeVariable') : t('web.env.removeOverride'),
					icon: 'trash',
					color: 'danger',
					action: () => remove(row)
				}
			]
		);
	}

	/** The row the header's Actions dropdown acts on. */
	const one = $derived(rows.find((row) => selected.has(row.id)));

	/** Distinct variable names, for the header count; rows outnumber them. */
	const nameCount = $derived(new Set(rows.map((row) => row.name)).size);
</script>

<svelte:head><title>{t('web.nav.environment')} | Luna Console</title></svelte:head>

<PageHeader
	title={t('web.nav.environment')}
	count={nameCount}
	description={t('web.env.pageDescription')}
	info={t('web.guide.environment')}
>
	{#snippet actions()}
		<RefreshControl onrefresh={refresh} {lastUpdated} {loading} storageKey="environment" />
		<Dropdown label={t('web.common.actions')} disabled={!one} menu={one ? withCopyResourceId(rowActions(one), [meta.idOf(one.name)]) : []} />
		<Btn variant="primary" icon="key" href="/environment/new">{t('web.env.defineVariable')}</Btn>
	{/snippet}
</PageHeader>

<Panel flush>
	<ResourceTable
		tableId="environment"
		loading={!loaded}
		initialSearch={page.url.searchParams.get('q') ?? ''}
		{columns}
		{filters}
		{rows}
		getId={(row) => row.id}
		searchValue={(row) =>
			`${row.name} ${row.secret ? 'secret' : row.value} ${row.scope} ${row.target ?? ''} ${row.description} ${meta.searchText(row.name)}`}
		{sortValue}
		searchPlaceholder={t('web.env.searchPlaceholder')}
		selectable="single"
		bind:selected
		{rowActions}
		rowLabel={(row) => `${row.name} (${row.scope})`}
		resourceId={(row) => meta.idOf(row.name)}
		noun={t('web.env.noun')}
		onRowClick={(row) => goto(detailHref(row))}
		emptyTitle={t('web.env.emptyTitle')}
		emptyText={t('web.env.emptyText')}
	>
		{#snippet cell(row, col)}
			{#if col === 'name'}
				<a class="mono" href={detailHref(row)}><b>{row.name}</b></a>
			{:else if col === 'value'}
				{#if !row.secret}
					<span class="mono">{row.value || t('web.env.empty')}</span>
				{:else if revealed[row.id] !== undefined}
					<span class="mono">{revealed[row.id] || t('web.env.empty')}</span>
					<button type="button" class="peek" onclick={() => hide(row.id)} use:tooltip={{ content: t('web.env.hideAgain') }}>{t('web.env.hide')}</button>
				{:else}
					<StatusBadge state="warning" label={t('web.env.secretBadge')} />
					<span class="dim">••••••••</span>
					<button
						type="button"
						class="peek"
						onclick={() => reveal(row)}
						use:tooltip={{ content: t('web.env.revealTitle') }}
					>
						{t('web.env.reveal')}
					</button>
				{/if}
			{:else if col === 'source'}
				<span class="scope {row.scope}">{row.scope}</span>
			{:else if col === 'target'}
				{#if row.scope === 'instance'}
					<a href="/instances/{row.target}">{row.target}</a>
				{:else if row.scope === 'machine'}
					<a href="/machines/{row.target}">{row.target}</a>
				{:else}
					<span class="dim">{t('web.env.everyInstance')}</span>
				{/if}
			{:else if col === 'description'}
				{#if row.shadows !== null}
					<span class="dim">{t('web.env.shadows')} <span class="mono">{row.shadows || t('web.env.empty')}</span></span>
				{:else}
					<span class="dim">{row.description || '–'}</span>
				{/if}
			{:else if col === 'createdBy' || col === 'tags'}
				<ResourceMetaCell index={meta} names={row.name} {col} />
			{/if}
		{/snippet}
	</ResourceTable>
</Panel>

<ConfirmModal
	bind:open={removeOpen}
	title={t('web.env.removeTitle', { name: removeRow?.name ?? '' })}
	lead={removeRow
		? t('web.env.removeLead', { name: removeRow.name, where: whereOf(removeRow) })
		: ''}
	notes={removeNarrower ? [t('web.env.narrowerStay', { count: removeNarrower })] : []}
	confirmLabel={t('web.common.remove')}
	onconfirm={() => void removeConfirmed()}
/>

<style lang="scss">
	// the scope vocabulary keeps one colour per layer everywhere it appears
	.scope {
		font-size: 0.75rem;

		&.global {
			color: var(--link);
		}

		&.machine {
			color: var(--warning);
		}

		&.instance {
			color: var(--success);
		}
	}

	.peek {
		@include bare-button;

		margin-left: 0.5rem;
		color: var(--link);
		font-size: 0.75rem;

		&:hover {
			text-decoration: underline;
		}
	}
</style>
