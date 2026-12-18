<script lang="ts">
  import { goto } from '$app/navigation'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { userCreateSchema, userSchema, type UserFormData } from '#lib/schemas/user.js'
  import { postUsers, putUsersId } from '#lib/api/generated/sdk.gen.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { validateForm } from '#lib/utils/validation.js'
  import { roleOptions } from '#lib/utils/labels.js'
  import { toNumberOrNull, toSelectOptions, toStringOrEmpty } from '#lib/utils/form.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { TextInput, SelectInput, FormActions, PageHeader } from '#lib/components/ui/index.js'
  import type { User, UserUpdate, Voice } from '#lib/types/index.js'

  interface Props {
    /** The user to edit; without it the form creates a new one. */
    user?: User
    /** The voices a user can read with. */
    voices: Voice[]
  }

  let { user, voices }: Props = $props()
  const auth = getAuthContext()
  // Nobody reads with an AI voice; a link made before stays visible.
  const voiceOptions = $derived(
    toSelectOptions(
      voices.filter(voice => !voice.elevenlabs_voice_id || voice.id === user?.voice_id)
    )
  )

  function initialForm(): UserFormData {
    return {
      username: user?.username ?? '',
      full_name: user?.full_name ?? '',
      email: user?.email ?? '',
      password: '',
      confirmPassword: '',
      role: user ? (user.role ?? 'viewer') : 'editor',
      voice_id: toStringOrEmpty(user?.voice_id),
    }
  }

  let form = $state<UserFormData>(initialForm())
  let errors = $state<Record<string, string>>({})
  let submitting = $state(false)
  const canWrite = $derived(auth.can('users', 'write'))

  async function createUser(): Promise<void> {
    await postUsers({
      body: {
        username: form.username,
        full_name: form.full_name,
        email: form.email || undefined,
        password: form.password!,
        role: form.role,
        voice_id: toNumberOrNull(form.voice_id) ?? undefined,
      },
    })
    toast.success('Gebruiker aangemaakt')
    await goto(resolveInternalHref('/users'))
  }

  async function updateUser(id: number): Promise<void> {
    const newVoiceId = toNumberOrNull(form.voice_id)
    // Only a changed voice is sent, which Babbel releases without user voices accept; null unlinks.
    const voiceChanged = newVoiceId !== (user?.voice_id ?? null)
    const updateData: UserUpdate = {
      username: form.username,
      full_name: form.full_name,
      email: form.email,
      role: form.role,
      ...(form.password ? { password: form.password } : {}),
      ...(voiceChanged ? { voice_id: newVoiceId } : {}),
    }
    const self = !!auth.user && id === auth.user.id
    const isSelfRoleChange = self && form.role !== auth.user?.role

    await putUsersId({ path: { id }, body: updateData })
    if (isSelfRoleChange) {
      toast.success('Je rol is bijgewerkt')
      // invalidate would keep the session of a preloaded stories page.
      await goto(resolveInternalHref('/stories'), { refreshAll: true })
      return
    }

    toast.success('Gebruiker bijgewerkt')
    // A recording session reads with your own voice, which comes with the session.
    await goto(resolveInternalHref('/users'), { refreshAll: self && voiceChanged })
  }

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault()
    if (!canWrite) return

    const result = validateForm(user ? userSchema : userCreateSchema, form)
    if (!result.success) {
      errors = result.errors
      return
    }
    errors = {}

    submitting = true
    try {
      if (user) await updateUser(user.id)
      else await createUser()
    } catch (err) {
      errors = getFieldErrors(err)
      notifyMutationError(err, user ? 'Bijwerken mislukt' : 'Aanmaken mislukt')
    } finally {
      submitting = false
    }
  }
</script>

<div class="space-y-6">
  <PageHeader
    title={user ? (canWrite ? 'Gebruiker bewerken' : 'Gebruiker bekijken') : 'Nieuwe gebruiker'}
    subtitle={user
      ? user.full_name || user.username || ''
      : 'Voeg een nieuwe gebruiker toe aan het systeem'}
  />

  <div class="card bg-base-100">
    <div class="card-body">
      <form
        onsubmit={handleSubmit}
        class="space-y-6"
      >
        <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
          <TextInput
            id="username"
            label="Gebruikersnaam"
            bind:value={form.username}
            error={errors.username}
            placeholder="bijv. jdoe"
            disabled={!canWrite}
          />

          <TextInput
            id="full_name"
            label="Volledige naam"
            bind:value={form.full_name}
            error={errors.full_name}
            placeholder="bijv. Jan de Vries"
            disabled={!canWrite}
          />
        </div>

        <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
          <TextInput
            id="email"
            label="E-mail (optioneel)"
            type="email"
            bind:value={form.email}
            error={errors.email}
            placeholder="bijv. jan@example.nl"
            disabled={!canWrite}
          />

          <SelectInput
            id="role"
            label="Rol"
            bind:value={form.role}
            options={roleOptions}
            error={errors.role}
            disabled={!canWrite}
          />
        </div>

        {#if auth.multiVoice}
          <SelectInput
            id="voice_id"
            label="Stem"
            bind:value={form.voice_id}
            options={voiceOptions}
            emptyOption="Geen stem (spreekt niet in)"
            error={errors.voice_id}
            hint="De stem waarmee deze gebruiker berichten inspreekt."
            disabled={!canWrite}
          />
        {/if}

        {#if user}
          <div class="divider">Wachtwoord wijzigen (optioneel)</div>
        {/if}

        <div class="grid grid-cols-1 gap-6 md:grid-cols-2">
          <TextInput
            id="password"
            label={user ? 'Nieuw wachtwoord' : 'Wachtwoord'}
            type="password"
            bind:value={form.password}
            error={errors.password}
            placeholder={user ? 'Laat leeg om niet te wijzigen' : undefined}
            disabled={!canWrite}
          />

          <TextInput
            id="confirmPassword"
            label={user ? 'Bevestig nieuw wachtwoord' : 'Bevestig wachtwoord'}
            type="password"
            bind:value={form.confirmPassword}
            error={errors.confirmPassword}
            disabled={!canWrite}
          />
        </div>

        <FormActions
          cancelHref="/users"
          {submitting}
          canSubmit={canWrite}
        />
      </form>
    </div>
  </div>
</div>
