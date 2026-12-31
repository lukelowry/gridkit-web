<script lang="ts">
  import type { Notice } from './notices.svelte.js';
  import { getNotices } from './notices.svelte.js';
  let { message, action }: { message: string; action?: Notice['action'] } = $props();
  getNotices().watch(() => message, () => ({ action }));
</script>
