<script>
  import { untrack } from 'svelte'
  import { createAuthStore, setAuthContext } from '#lib/stores/auth.svelte.js'

  let { page: Page, data, permissions = { stories: ['read', 'write'] } } = $props()
  setAuthContext(createAuthStore({ permissions: untrack(() => permissions) }))
</script>

<Page {data} />
