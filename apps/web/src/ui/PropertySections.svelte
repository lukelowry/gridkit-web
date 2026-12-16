<script lang="ts">
  import type { ComponentProps, Snippet } from 'svelte';
  import SectionNav from './SectionNav.svelte';

  let { label, sections, children }: Pick<ComponentProps<typeof SectionNav>, 'label' | 'sections'> & { children: Snippet } = $props();
  let selected = $state<string>();
  const active = $derived(sections.find(section => section.id === selected)?.id ?? sections[0]?.id);
  let list: HTMLDivElement;
  const elements = () => [...list.querySelectorAll<HTMLElement>('[data-section]')];
  function go(id: string) {
    selected = id;
    const section = elements().find(section => section.dataset.section === id);
    if (section) list.scrollTop = section.offsetTop;
  }
  function follow(resized: boolean) {
    const items = elements();
    const current = items.find(section => section.dataset.section === active);
    if (current && current.offsetTop >= list.scrollTop) {
      if (current.offsetTop < list.scrollTop + list.clientHeight) return;
      // A taller viewport may have clamped the scroll position before a rotation.
      if (resized) { list.scrollTop = current.offsetTop; return; }
    }
    selected = items.findLast(section => section.offsetTop <= list.scrollTop + 1)?.dataset.section;
  }
</script>

<div class="property-layout">
  <SectionNav {label} {sections} {active} onselect={go} />
  <div class="property-list c-scroll-region" bind:this={list} bind:clientHeight={null, () => follow(true)} onscroll={() => follow(false)}>
    {@render children()}
  </div>
</div>
