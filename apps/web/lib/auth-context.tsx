"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { apiFetch, ApiError } from "./api.ts";

export interface OrgSummary {
  id: string;
  name: string;
  slug: string;
}

export interface Membership {
  orgId: string;
  role: "OWNER" | "ADMIN" | "CLOSING_MANAGER" | "VIEWER";
}

interface AuthState {
  loading: boolean;
  signedIn: boolean;
  email: string | null;
  orgs: OrgSummary[];
  memberships: Membership[];
  selectedOrgId: string | null;
  setSelectedOrgId: (id: string) => void;
  roleForSelectedOrg: Membership["role"] | null;
  refresh: () => Promise<void>;
}

const AuthContext = createContext<AuthState | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [loading, setLoading] = useState(true);
  const [signedIn, setSignedIn] = useState(false);
  const [email, setEmail] = useState<string | null>(null);
  const [orgs, setOrgs] = useState<OrgSummary[]>([]);
  const [memberships, setMemberships] = useState<Membership[]>([]);
  const [selectedOrgId, setSelectedOrgId] = useState<string | null>(null);

  async function refresh() {
    // Someone already signed in keeps their page on screen while details reload.
    if (!signedIn) setLoading(true);
    let retry = false;
    try {
      const data = await apiFetch<{ user: { email: string }; orgs: OrgSummary[]; memberships: Membership[] }>("/api/auth/me");
      setSignedIn(true);
      setEmail(data.user.email);
      setOrgs(data.orgs);
      setMemberships(data.memberships);
      setSelectedOrgId((prev) => prev ?? data.orgs[0]?.id ?? null);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSignedIn(false);
      } else {
        // A network problem says nothing about whether they're signed in, so keep trying instead of sending them to sign in.
        retry = true;
      }
    }
    if (retry) {
      await new Promise((resolve) => setTimeout(resolve, 3000));
      return refresh();
    }
    setLoading(false);
  }

  useEffect(() => {
    void refresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const roleForSelectedOrg = memberships.find((m) => m.orgId === selectedOrgId)?.role ?? null;

  return (
    <AuthContext.Provider
      value={{ loading, signedIn, email, orgs, memberships, selectedOrgId, setSelectedOrgId, roleForSelectedOrg, refresh }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthState {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used inside <AuthProvider>");
  return ctx;
}
