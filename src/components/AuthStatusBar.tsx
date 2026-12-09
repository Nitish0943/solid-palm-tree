"use client";

import { LogIn, LogOut, Menu, ShieldAlert, ShieldCheck, User } from "lucide-react";
import type { AuthUserSummary } from "@/lib/firebase/auth";
import type { FirebaseEnvStatus } from "@/lib/firebase/config";

interface AuthStatusBarProps {
  user: AuthUserSummary | null;
  authLoading: boolean;
  authError: string | null;
  envStatus: FirebaseEnvStatus;
  onSignIn: () => void;
  onSignOut: () => void;
  onOpenSidebar: () => void;
}

export function AuthStatusBar({
  user,
  authLoading,
  authError,
  envStatus,
  onSignIn,
  onSignOut,
  onOpenSidebar,
}: AuthStatusBarProps) {
  return (
    <header className="border-b border-[#233046] bg-[#0e1420]">
      <div className="flex h-14 items-center justify-between gap-3 px-4 lg:px-6">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onOpenSidebar}
            className="rounded-md border border-[#233046] p-1.5 text-slate-300 hover:bg-[#172033] lg:hidden"
            aria-label="Open navigation sidebar"
          >
            <Menu className="h-4 w-4" aria-hidden="true" />
          </button>

          <div>
            <h1 className="text-sm font-semibold text-slate-100">
              New Investigation Workspace
            </h1>
            <p className="hidden text-xs text-slate-400 sm:block">
              Static evidence-based debugging &amp; Vitest regression generation (no arbitrary code execution)
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {!envStatus.isConfigured ? (
            <span
              className="hidden items-center gap-1.5 rounded-md border border-amber-500/30 bg-amber-500/10 px-2.5 py-1 text-xs font-medium text-amber-200 md:inline-flex"
              title={`Missing env keys: ${envStatus.missingCoreKeys.join(", ")}`}
            >
              <ShieldAlert className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
              Local Development Mode (Firebase unconfigured)
            </span>
          ) : (
            <span className="hidden items-center gap-1.5 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1 text-xs font-medium text-emerald-200 md:inline-flex">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
              Firebase Connected
            </span>
          )}

          {authLoading ? (
            <span className="text-xs text-slate-400" aria-live="polite">
              Checking auth…
            </span>
          ) : user ? (
            <div className="flex items-center gap-2.5">
              <div className="hidden items-center gap-2 rounded-md border border-[#233046] bg-[#141d2e] px-2.5 py-1 text-xs text-slate-200 sm:flex">
                <User className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
                <span className="max-w-[160px] truncate">
                  {user.displayName ?? user.email ?? "Signed-in user"}
                </span>
              </div>
              <button
                type="button"
                onClick={onSignOut}
                className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-[#1e2c44]"
              >
                <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={onSignIn}
              disabled={!envStatus.isConfigured}
              title={
                envStatus.isConfigured
                  ? "Sign in with Google"
                  : "Configure NEXT_PUBLIC_FIREBASE_* in .env.local to enable Google Sign-In"
              }
              className="inline-flex items-center gap-1.5 rounded-md border border-[#2a3952] bg-[#162032] px-3 py-1.5 text-xs font-medium text-slate-100 transition-colors hover:bg-[#1e2c44] disabled:cursor-not-allowed disabled:opacity-50"
            >
              <LogIn className="h-3.5 w-3.5 text-sky-400" aria-hidden="true" />
              Sign in with Google
            </button>
          )}
        </div>
      </div>

      {authError ? (
        <div
          role="alert"
          className="border-t border-rose-500/30 bg-rose-950/40 px-4 py-2 text-xs text-rose-200 lg:px-6"
        >
          {authError}
        </div>
      ) : null}
    </header>
  );
}
