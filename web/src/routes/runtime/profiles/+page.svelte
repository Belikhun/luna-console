<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t } from '$lib/i18n.svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { onMount } from 'svelte';
	import { api, del } from '$lib/api';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import Dropdown from '@belikhun/luna-ui-kit/components/Dropdown.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import ResourceTable from '@belikhun/luna-ui-kit/components/ResourceTable.svelte';
	import RefreshControl from '@belikhun/luna-ui-kit/components/RefreshControl.svelte';
	import ConfirmModal from '@belikhun/luna-ui-kit/components/ConfirmModal.svelte';
	import type { Column, TableFilterGroup } from '@belikhun/luna-ui-kit/components/table';
	import type { ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';
	import { resourceId } from '$shared/iam/resources';
	import { withCopyResourceId } from '@belikhun/luna-ui-kit/resourceid';

	/**
	 * Java profiles: the named JVM flag sets instances launch with.
	 *
	 * Single-select on purpose. Every verb here takes one target (edit one flag
	 * set, rename one profile), so the table draws radios and says so, rather
	 * than promising a multi-select the actions could not honour.
	 */

	interface ProfileRow {
		name: string;
		java: string | null;
		runtime: string | null;
		flags: string[];
		jarArgs: string[];
		usedBy: string[];
	}

	let rows: ProfileRow[] = $state([]);
	let loading = $state(false);
	let loaded = $state(false);
	let lastUpdated: number | null = $state(null);
	let selected: Set<string> = $state(new Set());

	let removeOpen = $state(false);
	/** the profile the delete dialog is about; set by the delete verb, read on confirm */
	let removeRow = $state<ProfileRow | null>(null);

	async function refresh(): Promise<void> {
		loading = true;

		try {
			const data = await api('/profiles');

			rows = (data.profiles as Array<any>).map((profile) => ({
				name: profile.name,
				java: profile.java ?? null,
				runtime: profile.runtime ?? null,
				flags: profile.flags ?? [],
				jarArgs: profile.jarArgs ?? [],
				usedBy: profile.usedBy ?? []
			}));

			lastUpdated = Date.now();
		} catch (err) {
			Notify.error(t('web.profiles.loadFailed'), { detail: (err as Error).message });
		} finally {
			loading = false;
			loaded = true;
		}
	}

	onMount(() => {
		void refresh();
	});

	/** The wizard, creating, duplicating or editing. */
	function wizardHref(opts: { name?: string; copy?: string } = {}): string {
		const params = new URLSearchParams();

		if (opts.name) {
			params.set('name', opts.name);
		}

		if (opts.copy) {
			params.set('copy', opts.copy);
		}

		const query = params.toString();

		return query ? `/runtime/profiles/new?${query}` : '/runtime/profiles/new';
	}

	function remove(row: ProfileRow): void {
		removeRow = row;
		removeOpen = true;
	}

	async function removeConfirmed(): Promise<void> {
		const row = removeRow;

		if (!row) {
			return;
		}

		try {
			await del(`/profiles/${encodeURIComponent(row.name)}`);
			Notify.success(t('web.profiles.removed', { name: row.name }));
			selected = new Set();
			await refresh();
		} catch (err) {
			Notify.error(t('web.profiles.removeFailed', { name: row.name }), {
				detail: (err as Error).message
			});
		}
	}

	const columns: Column[] = $derived([
		{ id: 'name', label: t('web.common.name'), sortable: true, width: 180 },
		{ id: 'runtime', label: t('web.profiles.colRuntime'), sortable: true, width: 200 },
		{ id: 'java', label: t('web.profiles.colJava'), width: 220 },
		{ id: 'flags', label: t('web.profiles.colFlags'), width: 100, align: 'right' },
		{ id: 'jarArgs', label: t('web.profiles.colJarArgs'), width: 150 },
		{ id: 'usedBy', label: t('web.profiles.colUsedBy') }
	]);

	const filters: TableFilterGroup<ProfileRow>[] = $derived([
		{
			id: 'usage',
			label: t('web.profiles.filterUsage'),
			options: [
				{ value: 'any', label: t('web.profiles.anyUsage') },
				{ value: 'used', label: t('web.profiles.inUse'), match: (row) => row.usedBy.length > 0 },
				{ value: 'idle', label: t('web.profiles.unused'), match: (row) => row.usedBy.length === 0 }
			]
		},
		{
			id: 'java',
			label: t('web.profiles.filterJava'),
			options: [
				{ value: 'any', label: t('web.profiles.anyJava') },
				{ value: 'runtime', label: t('web.profiles.pinsRuntime'), match: (row) => !!row.runtime },
				{ value: 'path', label: t('web.profiles.pinsPath'), match: (row) => !!row.java },
				{
					value: 'default',
					label: t('web.profiles.machineDefault'),
					match: (row) => !row.runtime && !row.java
				}
			]
		}
	]);

	function profileActions(row: ProfileRow | undefined): ContextMenuItem[] {
		if (!row) {
			return [];
		}

		const last = rows.length <= 1;

		return [
			{ label: t('web.profiles.edit'), icon: 'pen', action: () => goto(wizardHref({ name: row.name })) },
			{
				label: t('web.profiles.duplicate'),
				icon: 'copy',
				action: () => goto(wizardHref({ copy: row.name }))
			},
			{ separator: true },
			{
				label: t('web.profiles.remove'),
				icon: 'trash',
				color: 'danger',
				disabled: row.usedBy.length > 0 || last,
				// the reason is what tells an operator what to do next: move the
				// instances off it, or keep the one profile the cluster needs
				hint: row.usedBy.length
					? t('web.profiles.inUseBy', { instances: row.usedBy.join(', ') })
					: last
						? t('web.profiles.lastOne')
						: undefined,
				action: () => remove(row)
			}
		];
	}

	const one = $derived(rows.find((row) => selected.has(row.name)));
</script>

<svelte:head><title>{t('web.nav.javaProfiles')} | Luna Console</title></svelte:head>

<PageHeader
	title={t('web.nav.javaProfiles')}
	count={rows.length}
	description={t('web.profiles.pageDescription')}
	info={t('web.guide.javaProfiles')}
>
	{#snippet actions()}
		<RefreshControl onrefresh={refresh} {lastUpdated} {loading} storageKey="profiles" />
		<Dropdown label={t('web.common.actions')} disabled={!one} menu={one ? withCopyResourceId(profileActions(one), [resourceId('profile', one.name)]) : []} />
		<Btn variant="primary" icon="sliders" href={wizardHref()}>
			{t('web.profiles.newProfile')}
		</Btn>
	{/snippet}
</PageHeader>

<Panel flush>
	<ResourceTable
		tableId="runtime-profiles"
		loading={!loaded}
		initialSearch={page.url.searchParams.get('q') ?? ''}
		{columns}
		{filters}
		{rows}
		getId={(row) => row.name}
		searchValue={(row) =>
			`${row.name} ${row.runtime ?? ''} ${row.java ?? ''} ${row.usedBy.join(' ')} ${row.flags.join(' ')}`}
		searchPlaceholder={t('web.profiles.searchPlaceholder')}
		selectable="single"
		bind:selected
		rowActions={(row) => profileActions(row)}
		rowLabel={(row) => row.name}
		resourceId={(row) => resourceId('profile', row.name)}
		noun={t('web.profiles.noun')}
		onRowClick={(row) => goto(wizardHref({ name: row.name }))}
		emptyTitle={t('web.profiles.emptyTitle')}
		emptyText={t('web.profiles.emptyText')}
	>
		{#snippet cell(row, col)}
			{#if col === 'name'}
				<b>{row.name}</b>
			{:else if col === 'runtime'}
				{#if row.runtime}
					<a class="mono" href="/runtime/java?q={encodeURIComponent(row.runtime)}">{row.runtime}</a>
				{:else}
					<span class="dim">–</span>
				{/if}
			{:else if col === 'java'}
				<span class="mono dim">{row.java ?? '–'}</span>
			{:else if col === 'flags'}
				{row.flags.length}
			{:else if col === 'jarArgs'}
				<span class="mono dim">{row.jarArgs.join(' ') || '–'}</span>
			{:else if col === 'usedBy'}
				{#if row.usedBy.length}
					{#each row.usedBy as instance, i (instance)}{i > 0 ? ', ' : ''}<a
							href="/instances/{instance}">{instance}</a
						>{/each}
				{:else}
					<span class="dim">{t('web.profiles.nobody')}</span>
				{/if}
			{/if}
		{/snippet}
	</ResourceTable>
</Panel>

<ConfirmModal
	bind:open={removeOpen}
	title={t('web.profiles.removeTitle', { name: removeRow?.name ?? '' })}
	lead={t('web.profiles.removeLead', { name: removeRow?.name ?? '' })}
	confirmLabel={t('web.common.delete')}
	onconfirm={() => void removeConfirmed()}
/>

<style lang="scss">
	// the table's own cells carry every style this screen needs; the form that
	// used to live here is the wizard at /runtime/profiles/new
	.dim {
		color: var(--text-dim);
	}
</style>
