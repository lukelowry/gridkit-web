<script lang="ts">
  import type { Notice } from 'workspace';
  import { getWorkspace } from '../context.js';
  let { message, action }: { message: string; action?: Notice['action'] } = $props();
  getWorkspace().notices.watch(() => message, () => ({ action }));
</script>
