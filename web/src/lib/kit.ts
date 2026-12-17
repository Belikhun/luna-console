// Copyright (c) 2026 Belikhun. All rights reserved.
// Proprietary software: use, copying, modification and distribution are
// prohibited without written permission. See LICENSE at the repository root.

import { configureKit } from "@belikhun/luna-ui-kit";
import BrandIcon from "$lib/components/BrandIcon.svelte";
import "$lib/i18n.svelte";

/**
 * The UI kit's settings for this console, imported first by the root layout.
 * The `luna` prefix keeps the keys this browser already saved: table layouts
 * (`luna.table.*`), refresh intervals (`luna.refresh.*`) and the language
 * (`luna:lang`). `$lib/i18n.svelte` is imported before `configureKit` so its
 * listener sees the saved language being restored.
 */
configureKit({
	storagePrefix: "luna",
	appTitle: "Luna Console",
	brandIcon: BrandIcon,
});
