<script lang="ts">
  import UserForm from '../UserForm.svelte'
  import type { PageProps } from './$types'

  let { data }: PageProps = $props()
</script>

<UserForm voices={data.voices} />
