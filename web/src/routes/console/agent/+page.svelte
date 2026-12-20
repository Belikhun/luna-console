<!-- Copyright (c) 2026 Belikhun. All rights reserved.
     Proprietary software: use, copying, modification and distribution are
     prohibited without written permission. See LICENSE at the repository root. -->

<script lang="ts">
	import { t, tSplit } from '$lib/i18n.svelte';
	import { onMount } from 'svelte';
	import { api, del, patch, post, put } from '$lib/api';
	import { Agent, type AgentState, type HelperDefinition, type HelperSummary } from '$lib/agent.svelte';
	import type { AgentUsage, AgentUsageWindow } from '$shared/agent';
	import { fmtDateTime } from '@belikhun/luna-ui-kit/format';
	import PageHeader from '@belikhun/luna-ui-kit/components/PageHeader.svelte';
	import RefreshControl from '@belikhun/luna-ui-kit/components/RefreshControl.svelte';
	import Panel from '@belikhun/luna-ui-kit/components/Panel.svelte';
	import InfoGrid from '@belikhun/luna-ui-kit/components/InfoGrid.svelte';
	import DateTime from '@belikhun/luna-ui-kit/components/DateTime.svelte';
	import type { InfoCell } from '@belikhun/luna-ui-kit/components/grid';
	import FormGrid from '@belikhun/luna-ui-kit/components/FormGrid.svelte';
	import Select from '@belikhun/luna-ui-kit/components/Select.svelte';
	import Toggle from '@belikhun/luna-ui-kit/components/Toggle.svelte';
	import Tabs from '@belikhun/luna-ui-kit/components/Tabs.svelte';
	import Btn from '@belikhun/luna-ui-kit/components/Btn.svelte';
	import Flash from '@belikhun/luna-ui-kit/components/Flash.svelte';
	import Modal from '@belikhun/luna-ui-kit/components/Modal.svelte';
	import ConfirmModal from '@belikhun/luna-ui-kit/components/ConfirmModal.svelte';
	import CodeEditor from '$lib/components/CodeEditor.svelte';
	import DataTable from '@belikhun/luna-ui-kit/components/DataTable.svelte';
	import ProgressBar from '@belikhun/luna-ui-kit/components/ProgressBar.svelte';
	import ProgressTree from '@belikhun/luna-ui-kit/components/ProgressTree.svelte';
	import { followJob, type JobView } from '$lib/jobs';
	import type { ClaudeCodeCheck } from '$core/claudecode';
	import type { Column } from '@belikhun/luna-ui-kit/components/table';
	import type { ContextMenuItem } from '@belikhun/luna-ui-kit/components/contextmenu';
	import { MCP_TOOL_GROUPS } from '$shared/mcptools';
	import { Notify } from '@belikhun/luna-ui-kit/notifications.svelte';

	/**
	 * Mèo Béo's settings: the Claude credential it runs on, how it behaves, and
	 * the MCP token whose scope is everything it may touch, and the helpers it
	 * may hand a self-contained job to.
	 *
	 * The credential is pasted, never shown back. A Claude subscription connects
	 * through `claude setup-token`, Claude Code's own command for minting a
	 * long-lived token, so nothing here imitates Anthropic's sign-in page; an API
	 * key from the Anthropic Console works the same way.
	 */

	let agent = $state<AgentState | null>(null);
	let loading = $state(true);
	let lastUpdated: number | null = $state(null);
	let saving = $state(false);
	let testing = $state(false);
	let test = $state<{ ok: boolean; reply?: string; error?: string; executable: string } | null>(null);

	let enabled = $state(true);
	let model = $state('');
	let effort = $state('medium');
	let maxTurns = $state('30');
	let autoCompactTokens = $state('400000');
	let scratchAttachmentMb = $state('1024');
	let executable = $state('');
	let instructions = $state('');
	let bypassAllowed = $state(true);
	let suggestions = $state(true);
	let reviewModel = $state('');

	let connectOpen = $state(false);
	let connectKind = $state('oauth');
	let secret = $state('');
	let connecting = $state(false);
	let disconnectOpen = $state(false);

	let refreshingModels = $state(false);
	let usage = $state<AgentUsage | null>(null);
	let usageLoading = $state(false);
	let usageError = $state<string | null>(null);

	interface ClaudeState {
		sdk: { version: string; claude: string };
		check: ClaudeCodeCheck;
		executable: { path?: string; source: string };
	}

	let claude = $state<ClaudeState | null>(null);
	let claudeLoading = $state(false);
	let claudeError = $state<string | null>(null);
	let installOpen = $state(false);
	let installTarget = $state('paired');
	let installCustom = $state('');
	let installJob = $state<JobView | null>(null);
	let installing = $state(false);

	async function load(): Promise<void> {
		loading = true;

		try {
			agent = await api<AgentState>('/agent');
			enabled = agent.settings.enabled;
			model = agent.settings.model;
			effort = agent.settings.effort;
			maxTurns = String(agent.settings.maxTurns);
			autoCompactTokens = String(agent.settings.autoCompactTokens);
			scratchAttachmentMb = String(agent.settings.scratchAttachmentMb);
			executable = agent.settings.executable;
			instructions = agent.settings.instructions;
			bypassAllowed = agent.settings.bypassAllowed;
			suggestions = agent.settings.suggestions;
			reviewModel = agent.settings.reviewModel;
			lastUpdated = Date.now();
		} catch (err) {
			Notify.error(t('web.agentSettings.loadFailed'), { detail: (err as Error).message });
		} finally {
			loading = false;
		}
	}

	onMount(async () => {
		await load();

		void loadClaude();

		if (agent?.credential) {
			await loadUsage(false);
		}
	});

	/** Ask the daemon what Claude Code build is installed and what Anthropic and npm offer. */
	async function loadClaude(): Promise<void> {
		claudeLoading = true;
		claudeError = null;

		try {
			claude = await api<ClaudeState>('/agent/claude');
		} catch (err) {
			claudeError = (err as Error).message;
		} finally {
			claudeLoading = false;
		}
	}

	const installOptions = $derived.by(() => {
		const check = claude?.check;
		const paired = claude?.sdk.claude;

		return [
			{ value: 'paired', label: t('web.agentClaude.targetPaired', { version: paired || '?' }) },
			{ value: 'latest', label: t('web.agentClaude.targetLatest', { version: check?.latest ?? '?' }) },
			{ value: 'stable', label: t('web.agentClaude.targetStable', { version: check?.stable ?? '?' }) },
			{ value: 'custom', label: t('web.agentClaude.targetCustom') }
		];
	});

	const installVersion = $derived(
		installTarget === 'paired'
			? (claude?.sdk.claude ?? '')
			: installTarget === 'custom'
				? installCustom.trim()
				: installTarget
	);

	function openInstall(): void {
		installTarget = 'paired';
		installCustom = '';
		installJob = null;
		installOpen = true;
	}

	async function install(): Promise<void> {
		installing = true;

		try {
			const { job } = await post<{ job: JobView }>('/agent/claude', { version: installVersion });

			installJob = job;

			const done = await followJob(job.id, (view) => (installJob = view));
			const result = done.result as { from: string | null; to: string };

			Notify.success(t('web.agentClaude.installed', { from: result.from ?? '–', to: result.to }));
			await loadClaude();
		} catch (err) {
			Notify.error(t('web.agentClaude.installFailed'), { detail: (err as Error).message });
		} finally {
			installing = false;
		}
	}

	const claudeCells: InfoCell[] = $derived.by(() => {
		if (!claude) {
			return [];
		}

		const { sdk, check, executable } = claude;
		const sdkNewer = check.sdkLatest && check.sdkLatest !== sdk.version
			? t('web.agentClaude.sdkNewer', { version: check.sdkLatest })
			: t('web.agentClaude.sdkCurrent');
		const installed = check.installed ?? t('web.agentClaude.notInstalled');
		const pairing = !check.installed
			? t('web.agentClaude.pairMissing', { version: sdk.claude })
			: check.installed === sdk.claude
				? t('web.agentClaude.pairOk')
				: t('web.agentClaude.pairOff', { version: sdk.claude });
		const managed = executable.source === 'cluster';

		return [
			{ label: t('web.agentClaude.sdk'), value: sdk.version || '–', style: 'mono', help: sdkNewer },
			{ label: t('web.agentClaude.sdkLatest'), value: check.sdkLatest ?? '–', style: 'mono', help: sdkNewer },
			{ label: t('web.agentClaude.installedVersion'), value: installed, style: 'mono', help: pairing },
			{ label: t('web.agentClaude.paired'), value: sdk.claude || '–', style: 'mono', help: pairing },
			{ label: t('web.agentClaude.latest'), value: check.latest ?? '–', style: 'mono' },
			{ label: t('web.agentClaude.stable'), value: check.stable ?? '–', style: 'mono' },
			{
				label: t('web.agentClaude.inUse'),
				value: executable.path ?? t(`web.agentSettings.exeSource_${executable.source}`),
				style: 'mono',
				colSpan: 2,
				help: managed
					? t('web.agentClaude.inUseManaged')
					: t('web.agentClaude.inUseOther', { path: check.path })
			}
		];
	});

	/** The account's plan usage; each read starts a Claude Code subprocess, so the server keeps it a minute. */
	async function loadUsage(fresh: boolean): Promise<void> {
		usageLoading = true;
		usageError = null;

		try {
			usage = await api<AgentUsage>(fresh ? '/agent/usage?fresh=1' : '/agent/usage');
		} catch (err) {
			usageError = (err as Error).message;
		} finally {
			usageLoading = false;
		}
	}

	async function refreshModelList(): Promise<void> {
		refreshingModels = true;

		try {
			const result = await post<{ source: 'api' | 'sdk'; count: number; apiError?: string }>('/agent/models');

			Notify.success(t('web.agentSettings.modelsRefreshed', { count: result.count }), {
				detail: result.source === 'sdk'
					? t('web.agentSettings.modelsFromCli', { error: result.apiError ?? '' })
					: undefined
			});

			const picked = model;
			const pickedReview = reviewModel;

			await load();

			// a pick not yet saved survives the reload
			model = picked;
			reviewModel = pickedReview;
			void Agent.reloadState().catch(() => {});
		} catch (err) {
			Notify.error(t('web.agentSettings.modelsRefreshFailed'), { detail: (err as Error).message });
		} finally {
			refreshingModels = false;
		}
	}

	function windowLabel(window: AgentUsageWindow): string {
		return window.label
			? t('web.agentSettings.usage_model', { name: window.label })
			: t(`web.agentSettings.usage_${window.id}`);
	}

	function windowCaption(window: AgentUsageWindow): string {
		const used = window.utilization === null
			? '–'
			: `${Math.round(window.utilization)}%`;

		if (!window.resetsAt) {
			return used;
		}

		return t('web.agentSettings.usageResets', { used, at: fmtDateTime(Date.parse(window.resetsAt)) });
	}

	function usageKey(source: string): string {
		return source === 'observed'
			? 'web.agentSettings.usageObservedAt'
			: 'web.agentSettings.usageAt';
	}

	const dirty = $derived(
		!!agent &&
			(enabled !== agent.settings.enabled ||
				model !== agent.settings.model ||
				effort !== agent.settings.effort ||
				maxTurns !== String(agent.settings.maxTurns) ||
				autoCompactTokens !== String(agent.settings.autoCompactTokens) ||
				scratchAttachmentMb !== String(agent.settings.scratchAttachmentMb) ||
				executable !== agent.settings.executable ||
				instructions !== agent.settings.instructions ||
				bypassAllowed !== agent.settings.bypassAllowed ||
				suggestions !== agent.settings.suggestions ||
				reviewModel !== agent.settings.reviewModel)
	);

	/** The models the account can use, with `current` kept pickable when the list does not know it. */
	function modelChoices(current: string): Array<{ value: string; label: string }> {
		const options = (agent?.models ?? []).map((choice) => ({
			value: choice.value,
			label: choice.description ? `${choice.label} · ${choice.description}` : choice.label
		}));

		// a model typed in before the list knew it must stay pickable
		if (current && !options.some((option) => option.value === current)) {
			options.unshift({ value: current, label: current });
		}

		return options;
	}

	const modelOptions = $derived(modelChoices(model));
	const reviewModelOptions = $derived(modelChoices(reviewModel));

	const effortOptions = $derived(
		(agent?.efforts ?? []).map((value) => ({ value, label: t(`web.agentSettings.effort_${value}`) }))
	);

	const connectTabs = $derived([
		{ id: 'oauth', label: t('web.agentSettings.kindOauth') },
		{ id: 'apikey', label: t('web.agentSettings.kindApikey') }
	]);

	const statusCells: InfoCell[] = $derived.by(() => {
		if (!agent) {
			return [];
		}

		const credential = agent.credential;

		return [
			{
				label: t('web.agentSettings.status'),
				value: agent.ready ? t('web.agentSettings.ready') : (agent.reason ?? '')
			},
			{
				label: t('web.agentSettings.credential'),
				value: credential
					? `${credential.kind === 'oauth' ? t('web.agentSettings.kindOauth') : t('web.agentSettings.kindApikey')} · ${credential.hint}`
					: t('web.agentSettings.none'),
				style: credential ? 'mono' : 'default'
			},
			{
				id: credential
					? 'connectedBy'
					: undefined,
				label: t('web.agentSettings.connectedBy'),
				value: null
			},
			{
				label: t('web.agentSettings.executable'),
				value: agent.executable.path ?? t(`web.agentSettings.exeSource_${agent.executable.source}`),
				style: agent.executable.path ? 'mono' : 'default',
				help: t(`web.agentSettings.exeSource_${agent.executable.source}`)
			}
		];
	});

	const tokenCells: InfoCell[] = $derived.by(() => {
		const token = agent?.token;

		if (!token) {
			return [{ label: t('web.agentSettings.token'), value: t('web.agentSettings.tokenPending'), colSpan: 'all' }];
		}

		return [
			{ label: t('web.agentSettings.token'), value: token.name, href: `/console/mcp/${token.id}` },
			{
				label: t('web.agentSettings.tokenState'),
				value: token.enabled ? t('web.agentSettings.tokenOn') : t('web.agentSettings.tokenOff')
			},
			{ label: t('web.agentSettings.tokenTools'), value: String(token.tools.length) },
			{
				label: t('web.agentSettings.memories'),
				value: t('web.agentSettings.memoriesLink'),
				href: `/console/knowledge?kind=memory&q=${encodeURIComponent(token.name)}`
			}
		];
	});

	async function save(): Promise<void> {
		saving = true;

		try {
			await patch('/agent', {
				enabled,
				model,
				effort,
				maxTurns: Number(maxTurns),
				autoCompactTokens: Number(autoCompactTokens),
				scratchAttachmentMb: Number(scratchAttachmentMb),
				executable,
				instructions,
				bypassAllowed,
				suggestions,
				reviewModel
			});
			Notify.success(t('web.agentSettings.saved'));
			await load();
			void Agent.reloadState().catch(() => {});
		} catch (err) {
			Notify.error(t('web.agentSettings.saveFailed'), { detail: (err as Error).message });
		} finally {
			saving = false;
		}
	}

	// -- helpers -------------------------------------------------------------

	/** One row of the helpers table: a built-in, or one defined here */
	interface HelperRow extends HelperSummary {
		definition: HelperDefinition | null;
	}

	const helperRows: HelperRow[] = $derived.by(() => {
		const summaries = agent?.helpers ?? [];
		const custom = agent?.settings.subagents ?? [];

		return [
			...summaries
				.filter((helper) => helper.builtin)
				.map((helper) => ({ ...helper, definition: null })),
			...custom.map((definition) => ({
				name: definition.name,
				description: definition.description,
				builtin: false,
				tools: summaries.find((helper) => helper.name === definition.name)?.tools ?? 0,
				definition
			}))
		];
	});

	const helperColumns: Column[] = $derived([
		{ id: 'name', label: t('web.agentHelpers.name'), width: 200 },
		{ id: 'kind', label: t('web.agentHelpers.kind'), width: 140 },
		{ id: 'tools', label: t('web.agentHelpers.tools'), width: 110, align: 'right' },
		{ id: 'description', label: t('web.agentHelpers.description'), width: 420 }
	]);

	const MODEL_CHOICES = ['', 'haiku', 'sonnet', 'opus', 'fable'];

	const helperModelOptions = $derived(
		MODEL_CHOICES.map((value) => ({ value, label: value ? value : t('web.agentHelpers.modelInherit') }))
	);

	let helperOpen = $state(false);
	let helperOriginal: string | null = $state(null);
	let helperDraft: HelperDefinition = $state({ name: '', description: '', prompt: '', tools: [], model: '', enabled: true });
	let helperTools = $state('');
	let helperSaving = $state(false);
	let helperDeleting: string | null = $state(null);
	let helperDeleteOpen = $state(false);

	function editHelper(definition: HelperDefinition | null): void {
		helperOriginal = definition?.name ?? null;
		helperDraft = definition
			? { ...definition, tools: [...definition.tools] }
			: { name: '', description: '', prompt: '', tools: ['group:observe'], model: '', enabled: true };
		helperTools = helperDraft.tools.join('\n');
		helperOpen = true;
	}

	async function saveHelpers(list: HelperDefinition[]): Promise<boolean> {
		helperSaving = true;

		try {
			await patch('/agent', { subagents: list });
			await load();
			void Agent.reloadState().catch(() => {});

			return true;
		} catch (err) {
			Notify.error(t('web.agentSettings.saveFailed'), { detail: (err as Error).message });

			return false;
		} finally {
			helperSaving = false;
		}
	}

	async function submitHelper(): Promise<void> {
		const current = agent?.settings.subagents ?? [];
		const draft: HelperDefinition = {
			...helperDraft,
			name: helperDraft.name.trim(),
			tools: helperTools.split(/[\s,]+/).map((tool) => tool.trim()).filter(Boolean)
		};
		const list = helperOriginal === null
			? [...current, draft]
			: current.map((entry) => (entry.name === helperOriginal ? draft : entry));

		if (await saveHelpers(list)) {
			helperOpen = false;
		}
	}

	function helperActions(row: HelperRow): ContextMenuItem[] {
		const definition = row.definition;
		const builtinHint = t('web.agentHelpers.builtinHint');

		return [
			{
				label: t('web.agentHelpers.edit'),
				icon: 'pen',
				disabled: !definition,
				hint: definition ? undefined : builtinHint,
				action: () => editHelper(definition)
			},
			{
				label: definition?.enabled === false ? t('web.agentHelpers.enable') : t('web.agentHelpers.disable'),
				icon: definition?.enabled === false ? 'play' : 'pause',
				disabled: !definition,
				hint: definition ? undefined : builtinHint,
				action: async () => {
					if (!definition) {
						return;
					}

					await saveHelpers((agent?.settings.subagents ?? []).map((entry) =>
						entry.name === definition.name ? { ...entry, enabled: !entry.enabled } : entry
					));
				}
			},
			{ separator: true },
			{
				label: t('web.agentHelpers.remove'),
				icon: 'trash',
				color: 'danger',
				disabled: !definition,
				hint: definition ? undefined : builtinHint,
				action: () => {
					helperDeleting = row.name;
					helperDeleteOpen = true;
				}
			}
		];
	}

	async function connect(): Promise<void> {
		connecting = true;

		try {
			await put('/agent/credential', { value: secret });
			secret = '';
			connectOpen = false;
			Notify.success(t('web.agentSettings.connected'));
			await load();
			await runTest();
			await loadUsage(true);
		} catch (err) {
			Notify.error(t('web.agentSettings.connectFailed'), { detail: (err as Error).message });
		} finally {
			connecting = false;
		}
	}

	async function disconnect(): Promise<void> {
		try {
			await del('/agent/credential');
			test = null;
			usage = null;
			usageError = null;
			Notify.success(t('web.agentSettings.disconnected'));
			await load();
			void Agent.reloadState().catch(() => {});
		} catch (err) {
			Notify.error(t('web.agentSettings.saveFailed'), { detail: (err as Error).message });
		}
	}

	async function runTest(): Promise<void> {
		testing = true;
		test = null;

		try {
			test = await post('/agent/test');
			await load();
			void Agent.reloadState().catch(() => {});
		} catch (err) {
			test = { ok: false, error: (err as Error).message, executable: '' };
		} finally {
			testing = false;
		}
	}
</script>

<PageHeader title="Mèo Béo" description={t('web.agentSettings.description')}>
	{#snippet actions()}
		<RefreshControl onrefresh={load} {lastUpdated} {loading} />
		<Btn icon="plug" loading={testing} disabled={!agent?.credential} onclick={runTest}>
			{t('web.agentSettings.test')}
		</Btn>
		<Btn variant="primary" icon="cat" disabled={!agent?.ready} onclick={() => Agent.setOpen(true)}>
			{t('web.agentSettings.openChat')}
		</Btn>
	{/snippet}
</PageHeader>

{#if test}
	<div class="gap-b">
		{#if test.ok}
			<Flash kind="success" dismiss={() => (test = null)}>
				{t('web.agentSettings.testOk', { reply: test.reply ?? '' })}
			</Flash>
		{:else}
			<Flash kind="error" dismiss={() => (test = null)}>
				{t('web.agentSettings.testFailed', { error: test.error ?? '' })}
			</Flash>
		{/if}
	</div>
{/if}

<Panel title={t('web.agentSettings.connectionPanel')} description={t('web.agentSettings.connectionHint')}>
	{#snippet actions()}
		{#if agent?.credential}
			<Btn onclick={() => (disconnectOpen = true)}>{t('web.agentSettings.disconnect')}</Btn>
			<Btn icon="key" onclick={() => (connectOpen = true)}>{t('web.agentSettings.replace')}</Btn>
		{:else}
			<Btn variant="primary" icon="key" disabled={!agent} onclick={() => (connectOpen = true)}>
				{t('web.agentSettings.connect')}
			</Btn>
		{/if}
	{/snippet}
	<InfoGrid cells={statusCells} columns={[4, 2, 1]}>
		{#snippet custom(cell)}
			{#if cell.id === 'connectedBy' && agent?.credential}
				<span>{agent.credential.setBy ?? 'root'} ·</span>
				<DateTime at={agent.credential.setAt} text={fmtDateTime(agent.credential.setAt)} />
			{/if}
		{/snippet}
	</InfoGrid>
</Panel>

<div class="gap"></div>

<Panel title={t('web.agentSettings.usagePanel')} description={t('web.agentSettings.usageHint')}>
	{#snippet actions()}
		<Btn icon="rotate" loading={usageLoading} disabled={!agent?.credential} onclick={() => loadUsage(true)}>
			{t('web.agentSettings.usageRefresh')}
		</Btn>
	{/snippet}
	{#if !agent?.credential}
		<p class="dim usage-note">{t('web.agentSettings.usageNoCredential')}</p>
	{:else if usageError}
		<Flash kind="error">{t('web.agentSettings.usageFailed', { error: usageError })}</Flash>
	{:else if !usage}
		<p class="dim usage-note">{t('web.agentSettings.usageLoading')}</p>
	{:else if !usage.available}
		<p class="dim usage-note">
			{agent.credential.kind === 'oauth'
				? t('web.agentSettings.usageNotSeen')
				: t('web.agentSettings.usageUnavailable')}
		</p>
	{:else}
		<div class="usage">
			{#if usage.subscription || usage.email}
				<p class="dim usage-note">
					{[usage.subscription ? t('web.agentSettings.usagePlan', { plan: usage.subscription }) : null, usage.email, usage.organization]
						.filter(Boolean)
						.join(' · ')}
				</p>
			{/if}
			{#each usage.windows as window (window.id + (window.label ?? ''))}
				<ProgressBar
					value={window.utilization ?? 0}
					color="auto"
					left={windowLabel(window)}
					right={windowCaption(window)}
				/>
			{/each}
			{#if usage.extra?.enabled}
				<ProgressBar
					value={usage.extra.utilization ?? 0}
					color="auto"
					left={t('web.agentSettings.usage_extra')}
					right={usage.extra.used !== null && usage.extra.limit !== null
						? `${usage.extra.used} / ${usage.extra.limit} ${usage.extra.currency ?? ''}`.trim()
						: null}
				/>
			{/if}
			<p class="dim small">
				{tSplit(usageKey(usage.source), 'at').before}<DateTime at={usage.at} text={fmtDateTime(usage.at)} />{tSplit(usageKey(usage.source), 'at').after}
			</p>
		</div>
	{/if}
</Panel>

<div class="gap"></div>

<Panel title={t('web.agentClaude.panel')} description={t('web.agentClaude.hint')}>
	{#snippet actions()}
		<Btn icon="rotate" loading={claudeLoading} onclick={loadClaude}>{t('web.agentClaude.check')}</Btn>
		<Btn
			icon="download"
			disabled={!claude || !claude.check.writable}
			title={claude && !claude.check.writable ? t('web.agentClaude.notWritable', { path: claude.check.path }) : undefined}
			onclick={openInstall}
		>
			{t('web.agentClaude.install')}
		</Btn>
	{/snippet}
	{#if claudeError}
		<Flash kind="error">{t('web.agentClaude.checkFailed', { error: claudeError })}</Flash>
	{:else if !claude}
		<p class="dim usage-note">{t('web.agentClaude.checking')}</p>
	{:else}
		{#if claude.check.problems.length > 0}
			<div class="gap-b">
				<Flash kind="warning">{claude.check.problems.join(' · ')}</Flash>
			</div>
		{/if}
		<InfoGrid cells={claudeCells} columns={[4, 2, 1]} />
		<p class="dim small">{t('web.agentClaude.sdkNote')}</p>
	{/if}
</Panel>

<div class="gap"></div>

<Panel title={t('web.agentSettings.behaviourPanel')} description={t('web.agentSettings.behaviourHint')}>
	{#snippet actions()}
		<Btn variant="primary" loading={saving} disabled={!dirty} onclick={save}>{t('web.common.save')}</Btn>
	{/snippet}
	<FormGrid>
		<div class="field">
			<span class="lbl">{t('web.agentSettings.enabled')}</span>
			<span class="hint">{t('web.agentSettings.enabledHint')}</span>
			<Toggle checked={enabled} label={t('web.agentSettings.enabled')} onchange={(value) => (enabled = value)} />
		</div>

		<div class="field">
			<span class="lbl">{t('web.agentSettings.model')}</span>
			<span class="hint">
				{agent?.modelsReported ? t('web.agentSettings.modelHintReported') : t('web.agentSettings.modelHint')}
			</span>
			<div class="model-row">
				<Select options={modelOptions} bind:value={model} width="100%" searchable />
				<Btn
					variant="tool"
					icon="rotate"
					loading={refreshingModels}
					disabled={!agent?.credential}
					title={t('web.agentSettings.modelsRefresh')}
					onclick={refreshModelList}
				/>
			</div>
		</div>

		<div class="field">
			<span class="lbl">{t('web.agentSettings.effort')}</span>
			<span class="hint">{t('web.agentSettings.effortHint')}</span>
			<Select options={effortOptions} bind:value={effort} width="100%" />
		</div>

		<div class="field">
			<span class="lbl">{t('web.agentSettings.reviewModel')}</span>
			<span class="hint">{t('web.agentSettings.reviewModelHint')}</span>
			<Select options={reviewModelOptions} bind:value={reviewModel} width="100%" searchable />
		</div>

		<label class="field">
			<span class="lbl">{t('web.agentSettings.maxTurns')}</span>
			<span class="hint">{t('web.agentSettings.maxTurnsHint')}</span>
			<input class="input" type="number" min="1" max="100" bind:value={maxTurns} />
		</label>

		<label class="field">
			<span class="lbl">{t('web.agentSettings.autoCompact')}</span>
			<span class="hint">{t('web.agentSettings.autoCompactHint')}</span>
			<input class="input" type="number" min="0" max="1000000" step="10000" bind:value={autoCompactTokens} />
		</label>

		<label class="field">
			<span class="lbl">{t('web.agentSettings.scratchAttachment')}</span>
			<span class="hint">{t('web.agentSettings.scratchAttachmentHint')}</span>
			<input class="input" type="number" min="0" max="4096" step="1" bind:value={scratchAttachmentMb} />
		</label>

		<div class="field">
			<span class="lbl">{t('web.agentSettings.suggestions')}</span>
			<span class="hint">{t('web.agentSettings.suggestionsHint')}</span>
			<Toggle checked={suggestions} label={t('web.agentSettings.suggestions')} onchange={(value) => (suggestions = value)} />
		</div>

		<div class="field">
			<span class="lbl">{t('web.agentSettings.bypassAllowed')}</span>
			<span class="hint">{t('web.agentSettings.bypassAllowedHint')}</span>
			<Toggle
				checked={bypassAllowed}
				label={t('web.agentSettings.bypassAllowed')}
				onchange={(value) => (bypassAllowed = value)}
			/>
		</div>

		<label class="field">
			<span class="lbl">{t('web.agentSettings.executablePath')}</span>
			<span class="hint">{t('web.agentSettings.executablePathHint')}</span>
			<input class="input mono" type="text" spellcheck="false" placeholder={agent?.executable.path ?? ''} bind:value={executable} />
		</label>
	</FormGrid>

	<div class="instr field">
		<span class="lbl">{t('web.agentSettings.instructions')}</span>
		<span class="hint">{t('web.agentSettings.instructionsHint')}</span>
		<CodeEditor bind:value={instructions} path="agent/instructions.md" height="14rem" />
	</div>
</Panel>

<div class="gap"></div>

<Panel title={t('web.agentSettings.handsPanel')} description={t('web.agentSettings.handsHint')}>
	<InfoGrid cells={tokenCells} columns={[4, 2, 1]} />
	<p class="note dim">{t('web.agentSettings.approvalNote')}</p>
</Panel>

<div class="gap"></div>

<Panel title={t('web.agentHelpers.panel')} description={t('web.agentHelpers.hint')} count={helperRows.length} flush>
	{#snippet actions()}
		<Btn variant="primary" icon="plus" disabled={!agent} onclick={() => editHelper(null)}>{t('web.agentHelpers.add')}</Btn>
	{/snippet}
	<DataTable
		tableId="agent-helpers"
		columns={helperColumns}
		rows={helperRows}
		getId={(row) => row.name}
		rowActions={helperActions}
		rowLabel={(row) => row.name}
		rowDim={(row) => row.definition?.enabled === false || row.tools === 0}
		emptyTitle={t('web.agentHelpers.empty')}
	>
		{#snippet cell(row, column)}
			{#if column === 'name'}
				<span class="mono">{row.name}</span>
			{:else if column === 'kind'}
				{row.builtin
					? t('web.agentHelpers.builtin')
					: row.definition?.enabled === false
						? t('web.agentHelpers.disabled')
						: t('web.agentHelpers.custom')}
			{:else if column === 'tools'}
				{row.tools}
			{:else if column === 'description'}
				<span class="dim">{row.description}</span>
			{/if}
		{/snippet}
	</DataTable>
</Panel>

<Modal title={helperOriginal ? t('web.agentHelpers.editTitle', { name: helperOriginal }) : t('web.agentHelpers.addTitle')} bind:open={helperOpen} wide>
	<div class="helper-form">
		<label class="field">
			<span class="lbl">{t('web.agentHelpers.name')}</span>
			<span class="hint">{t('web.agentHelpers.nameHint')}</span>
			<input class="input mono" type="text" maxlength="40" spellcheck="false" bind:value={helperDraft.name} />
		</label>
		<label class="field">
			<span class="lbl">{t('web.agentHelpers.description')}</span>
			<span class="hint">{t('web.agentHelpers.descriptionHint')}</span>
			<input class="input" type="text" maxlength="300" bind:value={helperDraft.description} />
		</label>
		<div class="field">
			<span class="lbl">{t('web.agentHelpers.model')}</span>
			<Select options={helperModelOptions} bind:value={helperDraft.model} width="100%" />
		</div>
		<label class="field">
			<span class="lbl">{t('web.agentHelpers.tools')}</span>
			<span class="hint">{t('web.agentHelpers.toolsHint', { groups: MCP_TOOL_GROUPS.map((group) => `group:${group}`).join(', ') })}</span>
			<textarea class="input mono" rows="4" spellcheck="false" bind:value={helperTools}></textarea>
		</label>
		<div class="field prompt">
			<span class="lbl">{t('web.agentHelpers.prompt')}</span>
			<span class="hint">{t('web.agentHelpers.promptHint')}</span>
			<CodeEditor bind:value={helperDraft.prompt} path="agent/helper.md" height="12rem" />
		</div>
	</div>
	{#snippet footer()}
		<Btn onclick={() => (helperOpen = false)}>{t('web.common.cancel')}</Btn>
		<Btn
			variant="primary"
			loading={helperSaving}
			disabled={!helperDraft.name.trim() || !helperDraft.description.trim() || !helperDraft.prompt.trim()}
			onclick={submitHelper}
		>
			{t('web.common.save')}
		</Btn>
	{/snippet}
</Modal>

<ConfirmModal
	bind:open={helperDeleteOpen}
	title={t('web.agentHelpers.removeTitle')}
	lead={t('web.agentHelpers.removeLead', { name: helperDeleting ?? '' })}
	confirmLabel={t('web.agentHelpers.remove')}
	onconfirm={() => saveHelpers((agent?.settings.subagents ?? []).filter((entry) => entry.name !== helperDeleting))}
/>

<Modal title={t('web.agentClaude.installTitle')} bind:open={installOpen}>
	<div class="helper-form">
		<div class="field">
			<span class="lbl">{t('web.agentClaude.target')}</span>
			<Select options={installOptions} bind:value={installTarget} width="100%" />
		</div>
		{#if installTarget === 'custom'}
			<label class="field">
				<span class="lbl">{t('web.agentClaude.customVersion')}</span>
				<input class="input mono" placeholder="2.1.322" spellcheck="false" bind:value={installCustom} />
			</label>
		{/if}
		<p class="dim small">{t('web.agentClaude.installNote', { path: claude?.check.path ?? '' })}</p>
		{#if installJob}
			<ProgressTree root={installJob.progress} state={installJob.state} />
		{/if}
	</div>

	{#snippet footer()}
		<Btn onclick={() => (installOpen = false)}>{t('web.common.closeModal')}</Btn>
		<Btn
			variant="primary"
			loading={installing}
			disabled={!/^(\d+\.\d+\.\d+|stable|latest)$/.test(installVersion) || installJob?.state === 'done'}
			onclick={install}
		>
			{t('web.agentClaude.installAction', { version: installVersion || '?' })}
		</Btn>
	{/snippet}
</Modal>

<Modal title={t('web.agentSettings.connectTitle')} bind:open={connectOpen}>
	<Tabs tabs={connectTabs} bind:active={connectKind} />

	<div class="steps">
		{#if connectKind === 'oauth'}
			<ol>
				<li>{@html t('web.agentSettings.oauthStep1')}</li>
				<li>{t('web.agentSettings.oauthStep2')}</li>
				<li>{t('web.agentSettings.oauthStep3')}</li>
			</ol>
			<pre class="cmd mono">claude setup-token</pre>
			<Flash kind="warning">{t('web.agentSettings.oauthShared')}</Flash>
		{:else}
			<ol>
				<li>{@html t('web.agentSettings.apikeyStep1')}</li>
				<li>{t('web.agentSettings.apikeyStep2')}</li>
			</ol>
		{/if}

		<label class="field">
			<span class="lbl">
				{connectKind === 'oauth' ? t('web.agentSettings.pasteToken') : t('web.agentSettings.pasteKey')}
			</span>
			<input
				class="input mono"
				type="password"
				autocomplete="off"
				spellcheck="false"
				placeholder={connectKind === 'oauth' ? 'sk-ant-oat01-…' : 'sk-ant-api03-…'}
				bind:value={secret}
			/>
		</label>
		<p class="dim small">{t('web.agentSettings.writeOnly')}</p>
	</div>

	{#snippet footer()}
		<Btn onclick={() => (connectOpen = false)}>{t('web.common.cancel')}</Btn>
		<Btn variant="primary" loading={connecting} disabled={!secret.trim()} onclick={connect}>
			{t('web.agentSettings.connect')}
		</Btn>
	{/snippet}
</Modal>

<ConfirmModal
	bind:open={disconnectOpen}
	title={t('web.agentSettings.disconnectTitle')}
	lead={t('web.agentSettings.disconnectLead')}
	confirmLabel={t('web.agentSettings.disconnect')}
	onconfirm={disconnect}
/>

<style lang="scss">
	.gap {
		height: 1rem;
	}

	.gap-b {
		margin-bottom: 1rem;
	}

	// a grid, not a flex column: the editor flexes to fill a column and would
	// shrink to nothing in one that has no height of its own
	.instr {
		display: grid;
		gap: 0.25rem;
		margin-top: 1.25rem;
	}

	.note {
		margin: 1rem 0 0;
		font-size: 0.8125rem;
	}

	.steps {
		margin-top: 1rem;

		ol {
			margin: 0 0 0.75rem;
			padding-left: 1.25rem;
			line-height: 1.6;
		}

		.field {
			display: flex;
			flex-direction: column;
			gap: 0.25rem;
			margin-top: 1rem;
		}
	}

	.cmd {
		margin: 0 0 0.75rem;
		padding: 0.5rem 0.75rem;
		background: var(--bg-terminal);
		border: 0.1rem solid var(--border-divider);
		border-radius: var(--radius-input);
		font-size: 0.8125rem;
	}

	.small {
		margin: 0.5rem 0 0;
		font-size: 0.75rem;
	}

	.model-row {
		display: flex;
		gap: 0.5rem;
		align-items: center;

		// the select asks for the whole row; without this the button is what gives
		> :global(.btn) {
			flex: none;
		}
	}

	.usage {
		display: flex;
		flex-direction: column;
		gap: 0.75rem;
	}

	.usage-note {
		margin: 0;
		font-size: 0.8125rem;
	}

	.helper-form {
		display: flex;
		flex-direction: column;
		gap: 1rem;

		.field {
			display: flex;
			flex-direction: column;
			gap: 0.25rem;
		}

		// a grid, for the same reason as the instructions editor above
		.prompt {
			display: grid;
		}

		textarea {
			resize: vertical;
		}
	}
</style>
