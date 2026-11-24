"use client"
// Purpose: Settings → set or change your own password (any signed-in user); the server verifies the current password,
// except in a session signed in with Google, which may replace a forgotten one (owner decision D4).
import { useState } from "react"
import { useMutation, useQueryClient } from "@tanstack/react-query"
import { signOut } from "next-auth/react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useMe } from "@/components/explorer/use-explorer-data"
import { api, errorMessage } from "@/lib/api-client"
import { API } from "@/lib/api-routes"
import { MSG } from "@/lib/messages"

export function PasswordForm({ hasPassword }: { hasPassword: boolean }) {
  const qc = useQueryClient()
  const [current, setCurrent] = useState("")
  const [next, setNext] = useState("")
  // Same cached /me the page already loaded; the server makes the same check from the session.
  const { data: me } = useMe()
  const askCurrent = hasPassword && !me?.signedInWithGoogle
  const title = !hasPassword ? MSG.passwordSet : askCurrent ? MSG.passwordChange : MSG.passwordSetNew
  const save = useMutation({
    mutationFn: () => api.put<{ hasPassword: boolean; signedOut: boolean }>(API.mePassword, askCurrent ? { currentPassword: current, newPassword: next } : { newPassword: next }),
    onSuccess: (result) => {
      // A changed password ends every session on the server, so sign this browser out too.
      if (result.signedOut) {
        void signOut({ callbackUrl: "/login" })
        return
      }
      toast.success(MSG.passwordSaved)
      setCurrent("")
      setNext("")
      void qc.invalidateQueries({ queryKey: ["me"] })
    },
    onError: (err) => toast.error("Couldn't save the password", { description: errorMessage(err) }),
  })
  return (
    <section className="mb-8 max-w-sm" aria-labelledby="password-title">
      <h2 id="password-title" className="mb-1 text-lg font-semibold">{title}</h2>
      {!hasPassword && <p className="mb-3 text-sm text-muted-foreground">{MSG.passwordHintSet}</p>}
      {hasPassword && !askCurrent && <p className="mb-3 text-sm text-muted-foreground">{MSG.passwordHintGoogle}</p>}
      <form className="flex flex-col gap-2" onSubmit={(e) => { e.preventDefault(); save.mutate() }}>
        {askCurrent && (
          <Input type="password" autoComplete="current-password" aria-label={MSG.passwordCurrent} placeholder={MSG.passwordCurrent} value={current} onChange={(e) => setCurrent(e.target.value)} />
        )}
        <Input type="password" autoComplete="new-password" minLength={8} aria-label={MSG.passwordNew} placeholder={MSG.passwordNew} value={next} onChange={(e) => setNext(e.target.value)} />
        <Button type="submit" disabled={save.isPending || next.length < 8 || (askCurrent && !current)}>{title}</Button>
      </form>
    </section>
  )
}
