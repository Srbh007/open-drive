"use client"
// Purpose: bottom of the navigation pane — the signed-in person (Google photo, name, role) with a ⋯ menu for
// Settings and Sign out. The photo is the one Google gave at sign-in (users.image); others see their initials.
import * as React from "react"
import { useRouter } from "next/navigation"
import { signOut } from "next-auth/react"
import { LogOut, MoreHorizontal, Settings, Users } from "lucide-react"
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar"
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { clearPwaCache } from "@/components/pwa/clear-cache"
import { MSG } from "@/lib/messages"
import type { CurrentUser } from "@/lib/types"

const ROLE_LABEL: Record<CurrentUser["role"], string> = { owner: MSG.roleOwner, admin: MSG.roleAdmin, user: MSG.roleUser }

function initials(name: string | null, email: string): string {
  const source = (name || email).trim()
  const parts = source.split(/\s+/).filter(Boolean)
  return ((parts[0]?.[0] ?? "") + (parts.length > 1 ? (parts[parts.length - 1]?.[0] ?? "") : "")).toUpperCase() || "?"
}

export function ProfileMenu({ me, isAdmin }: { me: CurrentUser | undefined; isAdmin: boolean }) {
  const router = useRouter()
  if (!me) return <div className="h-12 animate-pulse rounded-sm bg-accent" aria-hidden />
  const name = me.name || me.email
  return (
    <div className="flex items-center gap-2 rounded-sm px-2 py-1.5">
      <Avatar>
        {/* Google photos are served from *.googleusercontent.com (allowed by the CSP); no referrer keeps them loading. */}
        {me.image && <AvatarImage src={me.image} alt="" referrerPolicy="no-referrer" />}
        <AvatarFallback>{initials(me.name, me.email)}</AvatarFallback>
      </Avatar>
      <div className="min-w-0 flex-1 leading-tight">
        <p className="truncate text-sm font-medium" title={name}>{name}</p>
        <p className="truncate text-xs text-muted-foreground">{ROLE_LABEL[me.role]}</p>
      </div>
      <DropdownMenu>
        <DropdownMenuTrigger className="od-focus od-toolbar-btn od-touch shrink-0" aria-label={MSG.profileMenu}>
          <MoreHorizontal className="h-4 w-4" aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent side="top" align="end" className="w-52 shadow-menu">
          <DropdownMenuGroup>
            <DropdownMenuLabel className="truncate font-normal">{me.email}</DropdownMenuLabel>
          </DropdownMenuGroup>
          <DropdownMenuSeparator />
          <DropdownMenuItem onClick={() => router.push("/settings")}>
            <Settings className="h-4 w-4" aria-hidden /> {MSG.profileSettings}
          </DropdownMenuItem>
          {isAdmin && (
            <DropdownMenuItem onClick={() => router.push("/team")}>
              <Users className="h-4 w-4" aria-hidden /> {MSG.profileTeam}
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <DropdownMenuItem variant="destructive" onClick={() => { clearPwaCache(); void signOut({ callbackUrl: "/login" }) }}>
            <LogOut className="h-4 w-4" aria-hidden /> {MSG.signOut}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}
