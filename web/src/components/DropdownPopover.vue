<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { closeDropdown, dd, type DdItem } from '../ui/dropdown'

const pop = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const list = ref<HTMLElement>()
const query = ref('')
const active = ref(-1)
const style = ref<Record<string, string>>({})

const cfg = computed(() => dd.config)
const q = computed(() => query.value.trim().toLowerCase())

// Filtered items in their groups, each with its index in the flat (keyboard) order.
const view = computed(() => {
  const c = cfg.value
  if (!c) return { groups: [] as { name: string; items: { item: DdItem; index: number }[] }[], flat: [] as DdItem[] }
  const groups = new Map<string, DdItem[]>()
  for (const item of c.items()) {
    if (q.value && !(item.search ?? item.label).toLowerCase().includes(q.value)) continue
    const g = item.group ?? ''
    if (!groups.has(g)) groups.set(g, [])
    groups.get(g)!.push(item)
  }
  const flat: DdItem[] = []
  const out = [...groups].map(([name, items]) => ({
    name, items: items.map(item => { flat.push(item); return { item, index: flat.length - 1 } }),
  }))
  return { groups: out, flat }
})
const value = computed(() => cfg.value?.value() ?? '')

function firstEnabled() { return view.value.flat.findIndex(x => !x.disabled) }
function resetActive() {
  const selected = view.value.flat.findIndex(x => x.value === value.value && !x.disabled)
  active.value = q.value ? firstEnabled() : selected >= 0 ? selected : firstEnabled()
}
function scrollActive() {
  nextTick(() => list.value?.querySelector('.dd-opt.active')?.scrollIntoView({ block: 'nearest' }))
}

function place() {
  const c = cfg.value, a = dd.anchor
  if (!c || !a) return
  const r = a.getBoundingClientRect()
  const width = Math.min(Math.max(r.width, c.minWidth || 240), innerWidth - 16)
  const left = Math.max(8, Math.min(r.left, innerWidth - width - 8))
  const below = innerHeight - r.bottom - 12, above = r.top - 12
  const up = below < 220 && above > below
  style.value = {
    width: width + 'px', left: left + 'px',
    maxHeight: Math.max(0, Math.min(c.maxHeight || 420, up ? above : below)) + 'px',
    top: up ? '' : r.bottom + 4 + 'px',
    bottom: up ? innerHeight - r.top + 4 + 'px' : '',
  }
}

watch(() => dd.seq, async () => {
  query.value = ''
  resetActive()
  place()
  await nextTick()
  ;(cfg.value?.searchable ? search.value : list.value)?.focus()
  scrollActive()
})
watch(q, () => resetActive())
// The list changed underneath (e.g. branches arrived): keep the highlight on a real row.
watch(() => view.value.flat.length, () => { if (!view.value.flat[active.value]) resetActive() })
watch(() => dd.anchor, () => place())

function move(step: number) {
  const items = view.value.flat
  if (!items.length) return
  let i = active.value
  for (let n = 0; n < items.length; n++) {
    i = (i + step + items.length) % items.length
    if (!items[i].disabled) { active.value = i; scrollActive(); return }
  }
}
function choose(index: number) {
  const c = cfg.value, item = view.value.flat[index]
  if (!c || !item || item.disabled) return
  const anchor = dd.anchor
  closeDropdown()
  anchor?.focus()
  if (item.value !== c.value() || c.reselect) c.onSelect(item)
}
function onKey(e: KeyboardEvent) {
  if (e.isComposing) return
  if (e.key === 'ArrowDown') { e.preventDefault(); move(1) }
  else if (e.key === 'ArrowUp') { e.preventDefault(); move(-1) }
  else if (e.key === 'Home' && e.target === list.value) { e.preventDefault(); active.value = firstEnabled(); scrollActive() }
  else if (e.key === 'End' && e.target === list.value) { e.preventDefault(); active.value = view.value.flat.findLastIndex(x => !x.disabled); scrollActive() }
  else if (e.key === 'Enter') { e.preventDefault(); choose(active.value) }
  else if (e.key === 'Escape') { e.preventDefault(); const a = dd.anchor; closeDropdown(); a?.focus() }
  else if (e.key === 'Tab') { const anchor = dd.anchor; closeDropdown(); anchor?.focus() }
}

function mark(text: string) {
  const at = q.value ? text.toLowerCase().indexOf(q.value) : -1
  return at < 0 ? null : [text.slice(0, at), text.slice(at, at + q.value.length), text.slice(at + q.value.length)]
}

const onDocClick = (e: MouseEvent) => {
  if (!cfg.value) return
  const t = e.target as Node
  if (pop.value?.contains(t) || dd.anchor?.contains(t)) return
  closeDropdown()
}
const onScroll = (e: Event) => { if (cfg.value && !pop.value?.contains(e.target as Node)) closeDropdown() }
onMounted(() => {
  document.addEventListener('click', onDocClick)
  document.addEventListener('scroll', onScroll, true)
  addEventListener('resize', place)
})
onBeforeUnmount(() => {
  document.removeEventListener('click', onDocClick)
  document.removeEventListener('scroll', onScroll, true)
  removeEventListener('resize', place)
})
</script>

<template>
  <Teleport to="body">
  <div v-show="cfg" id="dd" ref="pop" class="dd-pop" :class="{ 'no-search': !cfg?.searchable }" :style="style"
       @keydown="onKey">
    <input ref="search" v-model="query" type="search" autocomplete="off" spellcheck="false" aria-label="搜索"
           :placeholder="cfg?.searchPlaceholder || '搜索'">
    <div v-if="dd.status" class="dd-status" :class="{ err: dd.statusErr }">{{ dd.status }}</div>
    <div id="dd-listbox" ref="list" class="dd-list" role="listbox" tabindex="-1" :aria-activedescendant="active >= 0 ? 'dd-option-' + active : undefined">
      <template v-for="g in view.groups" :key="g.name">
        <div v-if="g.name" class="dd-group">{{ g.name }}<span class="count">{{ g.items.length }}</span></div>
        <div v-for="{ item, index } in g.items" :key="item.value" :id="'dd-option-' + index" class="dd-opt" role="option"
             :class="{ active: active === index }" :aria-selected="item.value === value"
             :aria-disabled="item.disabled ? 'true' : undefined" :data-tooltip="item.title || undefined"
             @mousemove="active !== index && (active = index)" @click.stop="choose(index)">
          <span class="dd-check">{{ item.value === value ? '✓' : '' }}</span>
          <span class="dd-main">
            <span class="dd-text"><template v-if="mark(item.label)">{{ mark(item.label)![0] }}<mark>{{ mark(item.label)![1] }}</mark>{{ mark(item.label)![2] }}</template><template v-else>{{ item.label }}</template></span>
            <span v-if="item.sub" class="dd-sub">{{ item.sub }}</span>
          </span>
          <span v-for="b in item.badges || []" :key="b.text" class="dd-badge" :class="{ warn: b.warn }">{{ b.text }}</span>
          <template v-for="act in (cfg?.rowActions?.(item) ?? [cfg?.rowAction?.(item)])" :key="act?.label">
            <button v-if="act" class="mini dd-row-act" :class="act.cls" :data-tooltip="act.title" :disabled="act.disabled"
                    @click.stop="act.onClick()" @keydown.enter.stop>{{ act.label }}</button>
          </template>
        </div>
      </template>
      <div v-if="!view.flat.length" class="dd-empty">
        {{ q ? '没有匹配“' + query.trim() + '”的项' : (cfg?.empty?.() || '没有可选项') }}
      </div>
    </div>
    <div v-if="cfg?.footer" class="dd-foot">
      <template v-for="(part, i) in cfg.footer()" :key="i">
        <span v-if="typeof part === 'string'">{{ part }}</span>
        <button v-else class="mini" :disabled="part.disabled" :data-tooltip="part.title" @click.stop="part.onClick()">{{ part.label }}</button>
      </template>
    </div>
  </div>
  </Teleport>
</template>
