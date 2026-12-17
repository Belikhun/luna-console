<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t, tSplit } from '$lib/i18n.svelte';
	import { onMount } from 'svelte';
	import { page } from '$app/state';
	import { goto } from '$app/navigation';
	import { api, del, patch } from '$lib/api';
	import { fmtDateTime } from '@belikhun/luna-ui-kit/format';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import { Authz } from '$lib/authz.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import Flash from '@belikhun/luna-ui-kit/components/Flash.svelte';
	import ConfirmModal from '@belikhun/luna-ui-kit/components/ConfirmModal.svelte';
	import StatusBadge from '@belikhun/luna-ui-kit/components/StatusBadge.svelte';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import InfoGrid from '@belikhun/luna-ui-kit/components/InfoGrid.svelte';
	import OwnerCell from '$lib/components/OwnerCell.svelte';
	import ResourceIdValue from '@belikhun/luna-ui-kit/components/ResourceIdValue.svelte';
	import DateTime from '@belikhun/luna-ui-kit/components/DateTime.svelte';
	import type { InfoCell } from '@belikhun/luna-ui-kit/components/grid';
	import { resourceId } from '$shared/iam/resources';
	import { clearCrumbLabel, setCrumbLabel } from '@belikhun/luna-ui-kit/crumbs.svelte';
	import type { KnowledgeItem } from '$core/mcp';
	import KnowledgeForm from '../KnowledgeForm.svelte';
	import { draftBody, draftOf, type KnowledgeDraft } from '../knowledge';

	/** Edit one knowledge item in place. */

	const id = $derived(page.params.id ?? '');

	let item = $state<KnowledgeItem | null>(null);
	let draft = $state<KnowledgeDraft | null>(null);
	let tokens: Array<{ id: string; name: string }> = $state([]);
	let missing = $state(false);
	let saving = $state(false);
	let deleteOpen = $state(false);

	const summaryCells: InfoCell[] = $derived(
		!item
			? []
			: [
					{ id: 'resourceId', label: t('web.resourceId.label'), colSpan: 2 },
					{ id: 'createdBy', label: t('web.resourceMeta.createdBy') },
					{ label: t('web.resourceMeta.createdAt'), value: fmtDateTime(item.createdAt), time: item.createdAt }
				]
	);

	async function load(): Promise<void> {
		try {
			const data = await api(`/knowledge/${encodeURIComponent(id)}`);

			item = data.item;
			tokens = data.tokens;
			draft = draftOf(data.item);
		} catch (err) {
			if ((err as { status?: number }).status === 404) {
				missing = true;
			} else {
				Notify.error(t('web.knowledge.loadFailed'), { detail: (err as Error).message });
			}
		}
	}

	onMount(() => {
		void load();
	});

	$effect(() => {
		if (!item) {
			return;
		}

		const path = `/console/knowledge/${id}`;

		setCrumbLabel(path, item.title);

		return () => clearCrumbLabel(path);
	});

	const dirty = $derived(!!item && !!draft && JSON.stringify(draftBody(draft)) !== JSON.stringify(draftBody(draftOf(item))));

	async function save(): Promise<void> {
		if (!draft || !item) {
			return;
		}

		saving = true;

		try {
			const result = await patch(`/knowledge/${item.id}`, draftBody(draft));

			item = result.item;
			draft = draftOf(result.item);
			Notify.success(t('web.knowledge.saved', { title: result.item.title }));
		} catch (err) {
			Notify.error(t('web.knowledge.saveFailed'), { detail: (err as Error).message });
		} finally {
			saving = false;
		}
	}

	async function removeConfirmed(): Promise<void> {
		if (!item) {
			return;
		}

		try {
			await del(`/knowledge/${item.id}`);
			Notify.success(t('web.knowledge.removed', { title: item.title }));
			await goto(`/console/knowledge?kind=${item.kind}`);
		} catch (err) {
			Notify.error(t('web.knowledge.saveFailed'), { detail: (err as Error).message });
		}
	}
</script>

<svelte:head><title>{item?.title ?? id} | Luna Console</title></svelte:head>

{#if missing}
	<PageHeader title={id} description={t('web.nav.knowledge')} />
	<Flash kind="error">
		{t('web.knowledge.notFound', { id })}
		<a href="/console/knowledge">{t('web.knowledge.back')}</a>
	</Flash>
{:else if item && draft}
	{#snippet editedLine()}
		{#if item}
			{@const edited = tSplit('web.knowledge.lastEdited', 'time', { actor: item.updatedBy ?? '–' })}
			{t(`web.knowledge.kind.${item.kind}`)} · {edited.before}<DateTime at={item.updatedAt} text={fmtDateTime(item.updatedAt)} />{edited.after}
		{/if}
	{/snippet}
	<PageHeader
		title={item.title}
		description={editedLine}
	>
		{#snippet extra()}
			{#if !item!.enabled}
				<StatusBadge state="stopped" label={t('web.knowledge.disabled')} />
			{:else if item!.pinned}
				<StatusBadge state="info" label={t('web.knowledge.pinned')} />
			{/if}
		{/snippet}
		{#snippet actions()}
			<Btn icon="trash" onclick={() => (deleteOpen = true)}>{t('web.common.delete')}</Btn>
			<Btn disabled={!dirty} onclick={() => (draft = draftOf(item!))}>{t('web.common.discard')}</Btn>
			<Btn
				variant="primary"
				icon="floppyDisk"
				disabled={!Authz.can('knowledge:Publish') || !dirty || !draft!.title.trim()}
				title={Authz.can('knowledge:Publish') ? undefined : t('web.common.notAllowed', { action: 'knowledge:Publish' })}
				loading={saving}
				onclick={save}
			>
				{t('web.common.save')}
			</Btn>
		{/snippet}
	</PageHeader>

	{#if item.createdBy?.startsWith('mcp:')}
		<Flash kind="info">{t('web.knowledge.writtenByMcp', { actor: item.createdBy })}</Flash>
	{/if}

	<Panel title={t('web.resourceId.summaryTitle')}>
		<InfoGrid cells={summaryCells}>
			{#snippet custom(cell)}
				{#if cell.id === 'resourceId'}
					<ResourceIdValue value={resourceId('knowledge', item!.id)} label={cell.label} />
				{:else if cell.id === 'createdBy'}
					<OwnerCell name={item!.createdBy} />
				{/if}
			{/snippet}
		</InfoGrid>
	</Panel>

	<div class="gap"></div>

	<KnowledgeForm bind:draft {tokens} />

	<ConfirmModal
		bind:open={deleteOpen}
		title={t('web.knowledge.deleteTitle', { count: 1 })}
		lead={t('web.knowledge.deleteLead', { names: item.title })}
		confirmLabel={t('web.common.delete')}
		onconfirm={() => void removeConfirmed()}
	/>
{/if}

<style lang="scss">
	.gap {
		height: 1rem;
	}
</style>
