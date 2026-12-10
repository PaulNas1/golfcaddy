"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useAuth } from "@/contexts/AuthContext";
import { LogoMark } from "@/components/marketing/Logo";

// GolfCaddy is a private, members-only app for the Fourplay Social Group.
// There is no public landing page: signed-out visitors go to sign in, and
// members go straight into the app.
export default function RootPage() {
  const { firebaseUser, appUser, loading } = useAuth();
  const router = useRouter();

  useEffect(() => {
    if (loading) return;
    if (!firebaseUser) {
      router.replace("/signin");
      return;
    }
    if (appUser?.status === "pending") router.replace("/pending");
    else if (appUser?.status === "active") router.replace("/home");
  }, [loading, firebaseUser, appUser, router]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-mkt-page">
      <LogoMark className="h-10 w-10 text-white" tileClassName="flex h-16 w-16 items-center justify-center rounded-2xl bg-mkt-header" />
      <h1 className="mt-4 text-3xl font-bold text-mkt-text">GolfCaddy</h1>
      <p className="mt-2 text-sm text-mkt-muted">Members only</p>
    </div>
  );
}
