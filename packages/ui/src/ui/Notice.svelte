<script lang="ts">
  import type { Notice } from '@gridkit/workspace';
  import { getWorkspace } from '../context.js';
  let { message, action }: { message: string; action?: Notice['action'] } = $props();
  getWorkspace().notices.watch(() => message, () => ({ action }));
</script>
