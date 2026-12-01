<script lang="ts">
  import { api } from "../lib/api/client";
  import { errorMessage } from "../lib/api/util";
  import PasswordInput from "../lib/PasswordInput.svelte";
  import { navigate } from "../lib/router.svelte";
  import { refreshAdminSession } from "../lib/session.svelte";
  import Button from "../lib/ui/Button.svelte";
  import ErrorState from "../lib/ui/ErrorState.svelte";
  import Field from "../lib/ui/Field.svelte";
  import Input from "../lib/ui/Input.svelte";

  let username = $state("");
  let password = $state("");
  let error = $state("");
  let busy = $state(false);

  async function submit(e: SubmitEvent) {
    e.preventDefault();
    if (busy) return;
    busy = true;
    error = "";
    const { error: err, response } = await api.POST("/api/admin/login", {
      body: { username, password },
    });
    busy = false;
    if (response.ok) {
      password = "";
      navigate("/admin");
      await refreshAdminSession();
    } else {
      error =
        response.status === 429
          ? "Too many attempts. Try again later."
          : errorMessage(err, "Login failed");
    }
  }
</script>

<main
  id="main-content"
  tabindex="-1"
  class="mx-auto flex max-w-md flex-col gap-5 p-4 pt-8 sm:pt-12"
>
  <div class="rounded-xl border border-border bg-surface p-6 shadow-card">
    <div class="mb-3 flex justify-center">
      <img
        class="block h-22 w-auto dark-theme:hidden"
        src="/brand/logo-stacked.svg"
        alt="MatchMark"
        translate="no"
        width="163"
        height="88"
      />
      <img
        class="hidden h-22 w-auto dark-theme:block"
        src="/brand/logo-stacked-dark.svg"
        alt="MatchMark"
        translate="no"
        width="163"
        height="88"
      />
    </div>
    <h1 class="mb-4 text-center text-xl">Admin sign in</h1>
    <form class="flex flex-col gap-4" onsubmit={submit}>
      <Field label="Username">
        <Input
          type="text"
          name="username"
          bind:value={username}
          autocomplete="username"
          enterkeyhint="next"
          autocorrect="off"
          autocapitalize="none"
          spellcheck={false}
          required
        />
      </Field>
      <PasswordInput
        label="Password"
        name="password"
        bind:value={password}
        autocomplete="current-password"
        enterkeyhint="done"
        required
      />
      <Button type="submit" {busy}>Sign in</Button>
    </form>
    {#if error}<ErrorState class="mt-4" title="Sign in failed" message={error} />{/if}
  </div>
</main>
