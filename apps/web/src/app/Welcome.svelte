<script lang="ts">
  import Icon from '../ui/Icon.svelte';
  import leaf from '../assets/leaf.svg';
  // Official RGB artwork from https://marcomm.tamu.edu/template/logo-downloads/
  import tamBox from '../assets/tam-box.svg';
  import tamWhite from '../assets/tam-white.svg';
  import type { Command } from 'workspace';
  import { getWorkspace } from '../context.js';
  import AppShell from '../ui/AppShell.svelte';
  import Toasts from '../ui/Toasts.svelte';
  import LibraryDialog from '../library/LibraryDialog.svelte';
  import { focusable } from '../page.js';

  const workspace = getWorkspace(), { library, preferences } = workspace;
  let picker: HTMLInputElement;
  let browsing = $state(false);
  const openFiles: Command = $derived({
    label: 'Open files…', icon: 'open', disabled: workspace.opening, run: () => picker.click(),
  });
  const action: Command = $derived(library.status === 'absent' ? openFiles : {
    label: 'Open from library…', icon: 'library', popup: 'dialog',
    disabled: workspace.opening, run: () => { browsing = true; },
  });
  let primary: HTMLButtonElement;
  focusable('welcome', () => primary.focus());
</script>

<input hidden type="file" multiple accept=".msgpack,.solver.json" aria-label="Open case files" bind:this={picker}
  onchange={event => {
    const files = [...event.currentTarget.files ?? []];
    event.currentTarget.value = '';
    void workspace.openCase({ kind: 'files', files });
  }} />

<AppShell busy={workspace.opening}>
  <div class="view-area">
    <section class="welcome c-scroll-region" aria-label="Welcome">
      <div class="welcome__start">
        <div class="welcome__identity">
          <img class="welcome__leaf" src={leaf} alt="Oak Ridge National Laboratory" width="60" height="60" />
          <img src={preferences.theme === 'dark' ? tamWhite : tamBox} alt="Texas A&amp;M University" width="72" height="72" />
        </div>
        <h1>GridKit Web</h1>
        <p>Power system simulator</p>
        <div class="welcome__commands" role="group" aria-label="Get started">
          <button type="button" class="welcome__command primary" bind:this={primary} disabled={action.disabled}
            aria-haspopup={action.popup} onclick={action.run}>
            {#if action.icon}<Icon name={action.icon} />{/if}{action.label}
          </button>
          <button type="button" class="welcome__command" disabled={workspace.opening || !workspace.cases} aria-haspopup="dialog"
            title={workspace.cases || library.status === 'connecting' ? undefined : library.error || 'Needs the library.'}
            onclick={workspace.openTutorials}><Icon name="tutorial" />Tutorials</button>
          <a class="welcome__command" href="https://gridkit.readthedocs.io/en/latest/" title="GridKit on Read the Docs"><Icon name="book" />Docs</a>
        </div>
      </div>
      <footer>
        <nav aria-label="GridKit links">
          <a href="https://gridkit.us/">Home</a>
          <a href="https://github.com/ORNL/GridKit">GitHub (GridKit)</a>
          <a href="https://github.com/lukelowry/gridkit-web">GitHub (Web)</a>
        </nav>
        <span>By <a href="https://lukelowry.github.io/">Luke Lowery</a></span>
      </footer>
    </section>
    <Toasts />
  </div>
</AppShell>
{#if browsing}
  <LibraryDialog {openFiles} onclose={() => { browsing = false; }} />
{/if}

<style>
  .welcome {
    display: flex; flex-direction: column; align-items: center; gap: var(--spacing-xl);
    height: 100%; padding: var(--spacing-xl) var(--spacing-lg); text-align: center;
    scrollbar-gutter: auto;
  }
  /* Auto margins center spare space and yield when the content needs to scroll. */
  .welcome__start { width: min(19rem, 100%); margin-block: auto; }
  .welcome__identity {
    display: grid; grid-template-columns: 72px 1px 72px; place-items: center; justify-content: center;
    gap: var(--spacing-md); margin-bottom: var(--spacing-sm);
  }
  .welcome__identity::before { content: ''; grid-area: 1 / 2; width: 1px; height: 36px; background: var(--color-border); }
  :global(:root[data-theme="dark"]) .welcome__leaf { filter: brightness(0) invert(1); }
  @media (forced-colors: active) { .welcome__identity { forced-color-adjust: none; } }
  h1 { margin: 0; font: var(--weight-emphasis) 2.25rem/1.15 var(--font-body); letter-spacing: -0.025em; }
  p { margin: var(--spacing-xs) 0 0; color: var(--color-text-3); }
  .welcome__commands { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: var(--spacing-sm); margin-top: calc(2 * var(--spacing-lg)); }
  .welcome__commands .primary { grid-column: 1 / -1; }
  .welcome__command {
    display: flex; align-items: center; justify-content: center; gap: var(--spacing-sm);
    min-height: var(--spacing-touch-h); padding: var(--spacing-sm); font: var(--type-title);
  }
  .welcome__command:not(.primary) {
    border: 1px solid var(--color-border); border-radius: var(--radius-md); color: var(--color-text-1); text-decoration: none;
  }
  .welcome__command:not(.primary, :disabled):hover { background: var(--color-row-hover); }
  .welcome__command:not(.primary, :disabled):active { background: var(--color-selected); }
  footer, nav { display: flex; align-items: center; justify-content: center; flex-wrap: wrap; column-gap: var(--spacing-xl); }
  footer { color: var(--color-text-3); font: var(--type-compact); }
  footer span { padding-left: var(--spacing-xl); border-left: 1px solid var(--color-border); }
  footer a {
    display: inline-block; padding-block: var(--spacing-sm); color: var(--color-text-2);
    text-decoration-color: var(--color-control-border); text-underline-offset: 0.25em;
  }
  footer a:is(:hover, :focus-visible) { color: var(--color-primary-text); text-decoration-color: currentColor; outline-offset: var(--spacing-2xs); }
  @media (max-width: 34rem) {
    footer { flex-direction: column; }
    footer span { padding: 0; border: 0; }
    nav { column-gap: var(--spacing-lg); }
  }
  @media (max-width: 18rem) { .welcome__commands { grid-template-columns: 1fr; } }
  @media (max-height: 480px) { .welcome { gap: var(--spacing-md); padding-block: var(--spacing-sm); } }
</style>
