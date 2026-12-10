"use client";

import { useEffect, useMemo, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import Link from "next/link";
import { auth } from "@/lib/firebase";
import {
  getGroupContentCounts,
  type GroupContentCounts,
  getActiveMembers,
  subscribeGroup,
  getPendingMembers,
  previewSeasonHandicapRebuild,
  rebuildSeasonHandicaps,
  getRetiredMembers,
  getSuspendedMembers,
  updateGroupCurrentSeason,
  updateGroupProfile,
  updateGroupSettings,
  subscribeRoundsForGroup,
} from "@/lib/firestore";
import { getSeasonLock, touchesSeasonRules } from "@/lib/seasonLock";
import { DEFAULT_CARDS_TO_ESTABLISH_HANDICAP } from "@/lib/handicapEngine";
import { normaliseGroupSettings } from "@/lib/settings";
import {
  deleteStoredImage,
  uploadGroupLogoImage,
  validateImageFile,
} from "@/lib/storageUploads";
import { useAuth } from "@/contexts/AuthContext";
import { startCheckout, openBillingPortal } from "@/lib/billingClient";
import { BILLING_ENABLED, PLAN_LABELS, PLAN_PRICES, getPlanLabel } from "@/lib/subscription";
import type { AppUser, Group, GroupSettings, HandicapMode, Round, SubscriptionPlan } from "@/types";

type ResetAction =
  | "clear_feed"
  | "clear_notifications"
  | "remove_selected_members"
  | "full_reset_except_me";

type PendingDangerConfig = {
  action: ResetAction;
  label: string;
  confirmation: string;
  confirmationWord: "CLEAR" | "REMOVE" | "RESET";
  userIds: string[];
  onSuccess?: () => void;
};

// Factory reset wipes a live season in one step. Hidden while FourPlay is
// running (code kept) — flip to true if a full reset is ever genuinely needed.
const SHOW_FACTORY_RESET = false;

// Season handicap rules are locked for the season, so the mid-season
// "Recalculate Season Handicaps" tool is hidden (code kept for later).
const SHOW_HANDICAP_REBUILD = false;

export default function AdminSettingsPage() {
  const { appUser, isAdmin } = useAuth();
  const [group, setGroup] = useState<Group | null>(null);
  const [groupName, setGroupName] = useState("");
  const [logoPreviewUrl, setLogoPreviewUrl] = useState("");
  const [logoFile, setLogoFile] = useState<File | null>(null);
  const [logoRemoved, setLogoRemoved] = useState(false);
  const [settings, setSettings] = useState<GroupSettings>(
    normaliseGroupSettings()
  );
  const [seasonDraft, setSeasonDraft] = useState(new Date().getFullYear());
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [updatingSeason, setUpdatingSeason] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");
  const [resettingAction, setResettingAction] = useState<ResetAction | "">("");
  const [pendingDangerConfig, setPendingDangerConfig] = useState<PendingDangerConfig | null>(null);
  const [dangerConfirmInput, setDangerConfirmInput] = useState("");
  const [removablePlayers, setRemovablePlayers] = useState<AppUser[]>([]);
  const [showRemovePlayersModal, setShowRemovePlayersModal] = useState(false);
  const [selectedPlayerIds, setSelectedPlayerIds] = useState<string[]>([]);
  const [expandedSections, setExpandedSections] = useState({
    ladderPoints: false,
    seasonTotal: false,
    handicapRules: false,
    handicapRebuild: false,
  });
  // Season rules lock (see lib/seasonLock.ts). Unlocking is admin-only and
  // lasts for this visit only — it re-locks after a save or a reload.
  const [groupRounds, setGroupRounds] = useState<Round[]>([]);
  const [rulesUnlocked, setRulesUnlocked] = useState(false);
  const [showUnlockWarning, setShowUnlockWarning] = useState(false);
  const [showSeasonChange, setShowSeasonChange] = useState(false);
  const [showDangerZone, setShowDangerZone] = useState(false);
  const [handicapRebuildSeason, setHandicapRebuildSeason] = useState(
    new Date().getFullYear()
  );
  const [handicapRebuildBusy, setHandicapRebuildBusy] = useState(false);
  const [rawHandicapWindow, setRawHandicapWindow] = useState(String(normaliseGroupSettings().handicapRoundsWindow));
  const [rawHandicapBestX, setRawHandicapBestX] = useState(String(normaliseGroupSettings().handicapBestX));
  const [billingBusy, setBillingBusy] = useState(false);
  const [billingError, setBillingError] = useState("");
  const [contentCounts, setContentCounts] = useState<GroupContentCounts | null>(null);
  const [handicapPreview, setHandicapPreview] = useState<Awaited<
    ReturnType<typeof previewSeasonHandicapRebuild>
  > | null>(null);

  useEffect(() => {
    if (!appUser?.groupId || !isAdmin) return;
    getGroupContentCounts(appUser.groupId)
      .then(setContentCounts)
      .catch(() => setContentCounts(null));
  }, [appUser?.groupId, isAdmin]);

  useEffect(() => {
    if (!appUser?.groupId) return;
    return subscribeRoundsForGroup(appUser.groupId, setGroupRounds, () => setGroupRounds([]));
  }, [appUser?.groupId]);

  const loadRemovablePlayers = async (groupId?: string, currentUserId?: string) => {
    if (!groupId) return;

    try {
      const [active, pending, retired, suspended] = await Promise.all([
        getActiveMembers(groupId),
        getPendingMembers(groupId),
        getRetiredMembers(groupId),
        getSuspendedMembers(groupId),
      ]);

      const combined = [...active, ...pending, ...retired, ...suspended];
      const uniqueByUid = new Map<string, AppUser>();
      combined.forEach((user) => {
        if (user.uid === currentUserId) return;
        if (user.role === "admin") return;
        uniqueByUid.set(user.uid, user);
      });

      setRemovablePlayers(
        Array.from(uniqueByUid.values()).sort((a, b) =>
          a.displayName.localeCompare(b.displayName)
        )
      );
    } catch {
      setError("Failed to load players for removal.");
    }
  };

  useEffect(() => {
    if (!appUser?.groupId) return;
    let initialised = false;
    const unsub = subscribeGroup(
      appUser.groupId,
      (groupRecord) => {
        setGroup(groupRecord);
        if (!initialised) {
          initialised = true;
          setGroupName(groupRecord?.name ?? "");
          setLogoPreviewUrl(groupRecord?.logoUrl ?? "");
          setLogoFile(null);
          setLogoRemoved(false);
          const loaded = normaliseGroupSettings(groupRecord?.settings);
          setSettings(loaded);
          setRawHandicapWindow(String(loaded.handicapRoundsWindow));
          setRawHandicapBestX(String(loaded.handicapBestX));
          setSeasonDraft(groupRecord?.currentSeason ?? new Date().getFullYear());
          setHandicapRebuildSeason(groupRecord?.currentSeason ?? new Date().getFullYear());
          setLoading(false);
        }
      },
      () => { setError("Failed to load settings."); setLoading(false); }
    );
    loadRemovablePlayers(appUser.groupId, appUser.uid);
    return unsub;
  }, [appUser?.groupId, appUser?.uid]);

  useEffect(() => {
    return () => {
      if (logoPreviewUrl.startsWith("blob:")) {
        URL.revokeObjectURL(logoPreviewUrl);
      }
    };
  }, [logoPreviewUrl]);

  const updatePoints = (position: number, value: string) => {
    const points = Number(value);
    setSettings((current) => ({
      ...current,
      pointsTable: {
        ...current.pointsTable,
        [String(position)]: Number.isFinite(points) ? points : 0,
      },
    }));
  };

  const handleLogoFileChange = (file: File | null) => {
    if (!file) return;

    const validationError = validateImageFile(file);
    if (validationError) {
      setError(validationError);
      setSuccess("");
      return;
    }

    const previewUrl = URL.createObjectURL(file);
    setLogoPreviewUrl((current) => {
      if (current.startsWith("blob:")) {
        URL.revokeObjectURL(current);
      }
      return previewUrl;
    });
    setLogoFile(file);
    setLogoRemoved(false);
    setError("");
  };

  const handleRemoveLogo = () => {
    setLogoPreviewUrl((current) => {
      if (current.startsWith("blob:")) {
        URL.revokeObjectURL(current);
      }
      return "";
    });
    setLogoFile(null);
    setLogoRemoved(true);
    setError("");
    setSuccess("");
  };

  /**
   * Brief 3 §3 — which sections the save actually covers, stated rather than
   * guessed. Subscription and Danger Zone are deliberately absent: they act
   * immediately and are separated under "Account" below.
   */
  const dirtyFields = useMemo(() => {
    if (!group) return [] as string[];
    const current = normaliseGroupSettings(group.settings);
    const next = normaliseGroupSettings(settings);
    const changed: string[] = [];

    if (groupName.trim() !== group.name) changed.push("group name");
    if (logoFile || logoRemoved) changed.push("logo");
    if (JSON.stringify(next.pointsTable) !== JSON.stringify(current.pointsTable)) {
      changed.push("ladder points");
    }
    if (
      next.handicapRoundsWindow !== current.handicapRoundsWindow ||
      next.handicapBestX !== current.handicapBestX ||
      next.handicapMode !== current.handicapMode ||
      next.minimumRoundsForPoints !== current.minimumRoundsForPoints
    ) {
      changed.push("handicap rules");
    }
    if (JSON.stringify(next.bestXofY) !== JSON.stringify(current.bestXofY)) {
      changed.push("season total");
    }
    if (next.defaultScoringFormat !== current.defaultScoringFormat) {
      changed.push("scoring format");
    }
    if (
      next.seasonStartMonth !== current.seasonStartMonth ||
      next.seasonEndMonth !== current.seasonEndMonth
    ) {
      changed.push("season dates");
    }
    return changed;
  }, [group, groupName, logoFile, logoRemoved, settings]);

  const activeSeason = group?.currentSeason ?? seasonDraft;
  const seasonLock = useMemo(
    () => getSeasonLock(groupRounds, activeSeason),
    [groupRounds, activeSeason]
  );
  const rulesLocked = seasonLock.locked && !rulesUnlocked;

  const handleDiscard = () => {
    if (!group) return;
    setGroupName(group.name);
    setSettings(normaliseGroupSettings(group.settings));
    setLogoFile(null);
    setLogoRemoved(false);
    setLogoPreviewUrl(group.logoUrl ?? "");
    const restored = normaliseGroupSettings(group.settings);
    setRawHandicapWindow(String(restored.handicapRoundsWindow));
    setRawHandicapBestX(String(restored.handicapBestX));
    setError("");
    setSuccess("");
    setRulesUnlocked(false);
  };

  const handleSave = async () => {
    if (!group) return;
    // Belt and braces: rule changes on a locked season need the admin unlock.
    if (seasonLock.locked && !rulesUnlocked && touchesSeasonRules(dirtyFields)) {
      setError("Season rules are locked. An admin must unlock them before saving rule changes.");
      return;
    }
    const savedRuleChanges = seasonLock.locked && touchesSeasonRules(dirtyFields);
    setSaving(true);
    setError("");
    setSuccess("");
    let uploadedLogoPath: string | null = null;
    try {
      const nextName = groupName.trim();
      if (!nextName) {
        setError("Group name is required.");
        return;
      }
      let nextLogoUrl = logoRemoved ? null : group.logoUrl ?? null;
      let nextLogoPath = logoRemoved ? null : group.logoPath ?? null;
      let previousLogoPathToDelete: string | null = null;

      if (logoFile) {
        const uploaded = await uploadGroupLogoImage(group.id, logoFile);
        uploadedLogoPath = uploaded.path;
        nextLogoUrl = uploaded.url;
        nextLogoPath = uploaded.path;
        previousLogoPathToDelete = group.logoPath ?? null;
      } else if (logoRemoved) {
        previousLogoPathToDelete = group.logoPath ?? null;
      }

      const nextSettings = normaliseGroupSettings(settings);
      await Promise.all([
        updateGroupProfile({
          groupId: group.id,
          name: nextName,
          logoUrl: nextLogoUrl,
          logoPath: nextLogoPath,
        }),
        updateGroupSettings(group.id, nextSettings),
      ]);
      if (previousLogoPathToDelete && previousLogoPathToDelete !== nextLogoPath) {
        await deleteStoredImage(previousLogoPathToDelete);
      }
      setGroup({
        ...group,
        name: nextName,
        logoUrl: nextLogoUrl,
        logoPath: nextLogoPath,
        settings: nextSettings,
      });
      setLogoPreviewUrl(nextLogoUrl ?? "");
      setLogoFile(null);
      setLogoRemoved(false);
      setSettings(nextSettings);
      setRulesUnlocked(false);
      setSuccess(
        savedRuleChanges
          ? `Settings saved. New rules apply to ${activeSeason} rounds published from now on — published results are unchanged. Rules are locked again.`
          : "Settings saved."
      );
    } catch {
      if (uploadedLogoPath) {
        await deleteStoredImage(uploadedLogoPath);
      }
      setError("Failed to save settings. Please try again.");
    } finally {
      setSaving(false);
    }
  };

  const handleSeasonUpdate = async () => {
    if (!group) return;

    if (!Number.isInteger(seasonDraft) || seasonDraft < 2000) {
      setError("Enter a valid season year.");
      setSuccess("");
      return;
    }

    if (seasonDraft === group.currentSeason) {
      setSuccess(`Season ${seasonDraft} is already active.`);
      setError("");
      return;
    }

    const confirmed = confirm(
      seasonDraft > group.currentSeason
        ? `Finalise season ${group.currentSeason} and start season ${seasonDraft}? New rounds and ladder updates will go into ${seasonDraft}.`
        : `Change the active season from ${group.currentSeason} to ${seasonDraft}? New rounds and ladder updates will go into ${seasonDraft}.`
    );
    if (!confirmed) return;

    setUpdatingSeason(true);
    setError("");
    setSuccess("");

    try {
      await updateGroupCurrentSeason(group.id, seasonDraft);
      setGroup((current) =>
        current
          ? {
              ...current,
              currentSeason: seasonDraft,
            }
          : current
      );
      setSuccess(
        seasonDraft > group.currentSeason
          ? `Season ${group.currentSeason} finalised. Season ${seasonDraft} is now active.`
          : `Active season changed to ${seasonDraft}.`
      );
    } catch {
      setError("Failed to update the active season. Please try again.");
    } finally {
      setUpdatingSeason(false);
    }
  };

  const handleDangerAction = ({
    action,
    label,
    confirmation,
    confirmationWord,
    userIds = [],
    onSuccess,
  }: {
    action: ResetAction;
    label: string;
    confirmation: string;
    confirmationWord: "CLEAR" | "REMOVE" | "RESET";
    userIds?: string[];
    onSuccess?: () => void;
  }) => {
    setDangerConfirmInput("");
    setPendingDangerConfig({ action, label, confirmation, confirmationWord, userIds: userIds ?? [], onSuccess });
  };

  const submitPendingDangerAction = async () => {
    if (!pendingDangerConfig) return;
    const { action, label, confirmationWord, userIds, onSuccess } = pendingDangerConfig;

    if (dangerConfirmInput.trim().toUpperCase() !== confirmationWord) {
      setError(`You must type "${confirmationWord}" to continue.`);
      setSuccess("");
      return;
    }

    setPendingDangerConfig(null);
    setDangerConfirmInput("");

    const idToken = await auth.currentUser?.getIdToken();
    if (!idToken) {
      setError("You need to be signed in again before using this tool.");
      setSuccess("");
      return;
    }

    setResettingAction(action);
    setError("");
    setSuccess("");

    try {
      const response = await fetch("/api/admin/reset", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({ action, userIds }),
      });

      const result = (await response.json().catch(() => null)) as
        | { message?: string; error?: string; summary?: Record<string, number> }
        | null;

      if (!response.ok) {
        throw new Error(result?.error ?? "Reset failed.");
      }

      const summaryText = Object.entries(result?.summary ?? {})
        .filter(([, value]) => typeof value === "number" && value > 0)
        .map(([key, value]) => `${value} ${formatResetSummaryKey(key)}`)
        .join(" · ");

      setSuccess(
        [result?.message ?? `${label} complete.`, summaryText].filter(Boolean).join(" ")
      );
      await loadRemovablePlayers(appUser?.groupId, appUser?.uid);
      onSuccess?.();
    } catch (resetError) {
      setError(
        resetError instanceof Error ? resetError.message : "Reset failed."
      );
      setSuccess("");
    } finally {
      setResettingAction("");
    }
  };

  const handleOpenRemovePlayers = () => {
    setSelectedPlayerIds([]);
    setShowRemovePlayersModal(true);
  };

  const handleTogglePlayerSelection = (userId: string) => {
    setSelectedPlayerIds((current) =>
      current.includes(userId)
        ? current.filter((id) => id !== userId)
        : [...current, userId]
    );
  };

  const handleRemoveSelectedPlayers = async () => {
    if (selectedPlayerIds.length === 0) {
      setError("Choose at least one player to remove.");
      setSuccess("");
      return;
    }

    const selectedNames = removablePlayers
      .filter((player) => selectedPlayerIds.includes(player.uid))
      .map((player) => player.displayName)
      .join(", ");

    handleDangerAction({
      action: "remove_selected_members",
      label: "Remove selected players",
      confirmation: `Remove ${selectedPlayerIds.length} player${
        selectedPlayerIds.length === 1 ? "" : "s"
      } from this group?\n\n${selectedNames}`,
      confirmationWord: "REMOVE",
      userIds: selectedPlayerIds,
      onSuccess: () => {
        setShowRemovePlayersModal(false);
        setSelectedPlayerIds([]);
      },
    });
  };

  if (loading) {
    return (
      <div className="space-y-3">
        <div className="h-8 w-1/2 rounded bg-surface-overlay animate-pulse" />
        <div className="h-40 rounded-2xl bg-surface-muted animate-pulse" />
      </div>
    );
  }

  if (!isAdmin) {
    return (
      <div className="space-y-3">
        <h1 className="text-2xl font-bold text-ink-title">Settings</h1>
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-4 text-sm text-amber-800">
          Only admins can change group settings, ladder rules, and season management.
        </div>
        <Link
          href="/admin"
          className="inline-block rounded-xl border border-surface-overlay bg-surface-card px-4 py-2 text-sm font-semibold text-ink-body"
        >
          Back to admin
        </Link>
      </div>
    );
  }

  return (
    <div className="space-y-4 pb-8">
      <div>
        <h1 className="text-2xl font-bold text-ink-title">Settings</h1>
        <p className="text-sm text-ink-muted">
          Your group, this season&apos;s rules, and admin tools.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
          {error}
        </div>
      )}
      {success && (
        <div className="rounded-xl border border-brand-200 bg-brand-50 px-4 py-3 text-sm text-brand-700">
          {success}
        </div>
      )}

      {/* ── Group ─────────────────────────────────────────────────────── */}
      <section className="rounded-2xl border border-surface-overlay bg-surface-card p-4 shadow-sm">
        <SectionLabel>Group</SectionLabel>
        <div className="mt-2 flex items-center gap-3">
          {/* Tap the logo to change it */}
          <label className="relative shrink-0 cursor-pointer" title="Change logo">
            {logoPreviewUrl.trim() ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={logoPreviewUrl.trim()}
                alt="Group logo"
                className="h-14 w-14 rounded-xl object-cover"
              />
            ) : (
              <span className="flex h-14 w-14 items-center justify-center rounded-xl bg-brand-100 text-2xl">
                ⛳
              </span>
            )}
            <span className="absolute -bottom-1 -right-1 flex h-6 w-6 items-center justify-center rounded-full border border-surface-overlay bg-surface-card text-[11px] text-ink-body shadow-sm">
              ✎
            </span>
            <input
              type="file"
              accept="image/*"
              className="sr-only"
              onChange={(event) =>
                handleLogoFileChange(event.target.files?.[0] ?? null)
              }
            />
          </label>
          <div className="min-w-0 flex-1">
            <input
              type="text"
              value={groupName}
              onChange={(event) => setGroupName(event.target.value)}
              aria-label="Group name"
              className="w-full rounded-xl border border-surface-overlay bg-surface-card px-3 py-2.5 text-sm font-semibold text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
              placeholder="Your Social Golf Group"
            />
            <p className="mt-1 text-[11px] text-ink-hint">
              Tap the logo to change it · square JPG/PNG/WebP, max 5 MB
              {logoPreviewUrl.trim() && (
                <>
                  {" · "}
                  <button
                    type="button"
                    onClick={handleRemoveLogo}
                    className="font-semibold text-red-500 hover:underline"
                  >
                    Remove
                  </button>
                </>
              )}
            </p>
          </div>
        </div>
      </section>

      {/* ── Season ────────────────────────────────────────────────────── */}
      <section className="rounded-2xl border border-surface-overlay bg-surface-card p-4 shadow-sm space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <SectionLabel>Season</SectionLabel>
            <p className="mt-1 flex items-center gap-2 text-xl font-bold text-ink-title">
              {activeSeason}
              <span className="rounded-full bg-surface-selected px-2 py-0.5 text-[11px] font-semibold text-ink-action">
                Active
              </span>
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowSeasonChange((v) => !v)}
            className="rounded-full border border-surface-overlay px-3 py-1.5 text-xs font-semibold text-ink-body hover:bg-surface-muted"
          >
            {showSeasonChange ? "Close" : "Change season"}
          </button>
        </div>

        {showSeasonChange && (
          <div className="space-y-3 rounded-xl bg-surface-muted p-3">
            <p className="text-xs text-ink-muted">
              New rounds and ladder updates go into the active season. Past
              results stay in history and handicaps carry over.
            </p>
            <select
              value={seasonDraft}
              onChange={(event) =>
                setSeasonDraft(Number(event.target.value) || new Date().getFullYear())
              }
              aria-label="Active season"
              className="w-full rounded-xl border border-surface-overlay bg-surface-card px-3 py-2.5 text-sm text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
            >
              {getSeasonOptions(activeSeason).map((seasonOption) => (
                <option key={seasonOption} value={seasonOption}>
                  {seasonOption}
                </option>
              ))}
            </select>
            {seasonDraft !== activeSeason && (
              <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                New rounds will go into {seasonDraft}. {activeSeason} results stay as they are.
              </p>
            )}
            <button
              type="button"
              onClick={handleSeasonUpdate}
              disabled={updatingSeason || !group || seasonDraft === activeSeason}
              className="w-full rounded-xl bg-brand-600 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-brand-700 disabled:bg-surface-overlay disabled:text-ink-hint"
            >
              {updatingSeason
                ? "Updating season..."
                : seasonDraft === activeSeason
                ? "Pick a different season"
                : getSeasonActionLabel(group?.currentSeason, seasonDraft)}
            </button>
          </div>
        )}

        {/* Rules lock banner */}
        {seasonLock.locked && (
          <div
            className={`flex items-center justify-between gap-3 rounded-xl border px-3 py-2.5 ${
              rulesUnlocked
                ? "border-amber-300 bg-amber-50"
                : "border-surface-overlay bg-surface-muted"
            }`}
          >
            <p className={`text-xs ${rulesUnlocked ? "text-amber-800" : "text-ink-body"}`}>
              {rulesUnlocked ? (
                <>
                  <span className="font-semibold">🔓 Rules unlocked.</span> Changes apply to
                  rounds published from now on.
                </>
              ) : (
                <>
                  <span className="font-semibold">🔒 {activeSeason} rules are locked</span>{" "}
                  — set since Round {seasonLock.firstPublishedRound ?? 1} was published.
                </>
              )}
            </p>
            {rulesUnlocked ? (
              <button
                type="button"
                onClick={() => setRulesUnlocked(false)}
                className="shrink-0 rounded-full border border-amber-300 px-3 py-1 text-xs font-semibold text-amber-800"
              >
                Lock
              </button>
            ) : isAdmin ? (
              <button
                type="button"
                onClick={() => setShowUnlockWarning(true)}
                className="shrink-0 rounded-full border border-surface-overlay bg-surface-card px-3 py-1 text-xs font-semibold text-ink-body hover:bg-surface-muted"
              >
                Unlock
              </button>
            ) : (
              <span className="shrink-0 text-[11px] text-ink-hint">Admin only</span>
            )}
          </div>
        )}
      </section>

      <CollapsibleSettingsSection
        locked={rulesLocked}
        title="Ladder points"
        description="Points by final placing, after countback."
        summary={getPointsSummary(settings.pointsTable)}
        expanded={expandedSections.ladderPoints}
        onToggle={() =>
          setExpandedSections((current) => ({
            ...current,
            ladderPoints: !current.ladderPoints,
          }))
        }
      >
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 10 }, (_, index) => index + 1).map(
            (position) => (
              <label key={position} className="block">
                <span className="mb-1 block text-xs font-medium text-ink-body">
                  Place {position}
                </span>
                <input
                  type="number"
                  min={0}
                  value={settings.pointsTable[String(position)] ?? 0}
                  onChange={(event) =>
                    updatePoints(position, event.target.value)
                  }
                  className="w-full rounded-xl border border-surface-overlay px-3 py-2.5 text-sm text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
                />
              </label>
            )
          )}
        </div>
      </CollapsibleSettingsSection>

      <CollapsibleSettingsSection
        locked={rulesLocked}
        title="Season total"
        description="Which rounds count toward a player's season points."
        summary={
          settings.bestXofY.enabled
            ? `Best ${settings.bestXofY.bestX} rounds count`
            : "All rounds count"
        }
        expanded={expandedSections.seasonTotal}
        onToggle={() =>
          setExpandedSections((current) => ({
            ...current,
            seasonTotal: !current.seasonTotal,
          }))
        }
      >
        <div className="space-y-3">
          <ToggleRow
            label="Only count each player's best rounds"
            description="Weaker rounds stay in history but don't add to season points."
            checked={settings.bestXofY.enabled}
            onChange={(checked) =>
              setSettings((current) => ({
                ...current,
                bestXofY: { ...current.bestXofY, enabled: checked },
              }))
            }
          />
          {settings.bestXofY.enabled && (
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-body">
                Rounds to count
              </span>
              <input
                type="number"
                min={1}
                value={settings.bestXofY.bestX}
                onChange={(event) =>
                  setSettings((current) => ({
                    ...current,
                    bestXofY: {
                      ...current.bestXofY,
                      bestX: Number(event.target.value) || 1,
                    },
                  }))
                }
                className="w-full rounded-xl border border-surface-overlay px-3 py-2.5 text-sm text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
              />
            </label>
          )}
        </div>
      </CollapsibleSettingsSection>

      <CollapsibleSettingsSection
        locked={rulesLocked}
        title="Handicap"
        description="Moves on each player's best recent Stableford cards."
        summary={getHandicapSummary(settings)}
        expanded={expandedSections.handicapRules}
        onToggle={() =>
          setExpandedSections((current) => ({
            ...current,
            handicapRules: !current.handicapRules,
          }))
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-body">
                Round pool (last N rounds)
              </span>
              <input
                type="number"
                min={1}
                max={20}
                value={rawHandicapWindow}
                onChange={(event) => setRawHandicapWindow(event.target.value)}
                onBlur={() => {
                  const parsed = parseInt(rawHandicapWindow, 10);
                  const clamped = Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, 20) : settings.handicapRoundsWindow;
                  setSettings((current) => ({ ...current, handicapRoundsWindow: clamped }));
                  setRawHandicapWindow(String(clamped));
                }}
                className="w-full rounded-xl border border-surface-overlay px-3 py-2.5 text-sm text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-medium text-ink-body">
                Best cards to use
              </span>
              <input
                type="number"
                min={1}
                max={settings.handicapRoundsWindow}
                value={rawHandicapBestX}
                onChange={(event) => setRawHandicapBestX(event.target.value)}
                onBlur={() => {
                  const parsed = parseInt(rawHandicapBestX, 10);
                  const clamped = Number.isFinite(parsed) && parsed >= 1 ? Math.min(parsed, settings.handicapRoundsWindow) : settings.handicapBestX;
                  setSettings((current) => ({ ...current, handicapBestX: clamped }));
                  setRawHandicapBestX(String(clamped));
                }}
                className="w-full rounded-xl border border-surface-overlay px-3 py-2.5 text-sm text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
              />
            </label>
          </div>
          <p className="text-xs text-ink-muted">
            e.g. pool&nbsp;6, best&nbsp;3 → average of the 3 highest Stableford scores from the last 6 rounds. Set best = pool to use all rounds.
          </p>
          <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-xs text-ink-body">
            <span className="font-semibold">New players:</span> stroke only, no
            ladder points, for their first {DEFAULT_CARDS_TO_ESTABLISH_HANDICAP} cards.
            Their handicap is then set from those cards (slope-adjusted) and they
            join the ladder.
          </div>

          <div className="grid grid-cols-1 gap-2">
            <ModeButton
              label="Local GolfCaddy handicap"
              description="Use the group handicap exactly as stored against the player."
              selected={settings.handicapMode === "local"}
              onClick={() => setHandicapMode("local", setSettings)}
            />
            <ModeButton
              label="Slope-adjusted handicap"
              description="Convert each player handicap into a playing handicap using the selected tee-set slope and rating for that round."
              selected={settings.handicapMode === "slope_adjusted"}
              onClick={() => setHandicapMode("slope_adjusted", setSettings)}
            />
            <ModeButton
              label="GA-style (WHS)"
              description="Slope-adjusted playing handicap, and the handicap itself moves like Golf Australia's: best 8 of the last 20 score differentials, with soft/hard caps and exceptional-score cuts. Ignores the round pool and best cards above."
              selected={settings.handicapMode === "ga_whs"}
              onClick={() => setHandicapMode("ga_whs", setSettings)}
            />
          </div>
          {settings.handicapMode === "ga_whs" && (
            <div className="rounded-xl bg-surface-muted px-3 py-2.5 text-xs text-ink-body">
              <p>
                <span className="font-semibold">GA-style:</span> each player starts
                from their earliest admin-entered handicap as 20 placeholder
                scores; every
                published Stableford card replaces the oldest one. Differential =
                113 ÷ slope × (par + playing handicap + 36 − points − course
                rating). Cards without slope or course rating are skipped. Rolls
                across seasons. No PCC.
              </p>
              <p className="mt-1">
                Only players in a round are recalculated when it is published.
              </p>
            </div>
          )}
          <div className="rounded-xl border border-blue-100 bg-blue-50 px-3 py-3 text-xs text-blue-900">
            <p className="font-medium">How this setting works</p>
            <p className="mt-1">
              `Local`, `slope-adjusted` and `GA-style` change the playing handicap
              frozen on new scorecards after you save settings.
            </p>
            <p className="mt-1">
              Switching modes does not retroactively rescore old rounds or
              recalculate published results.
            </p>
          </div>
        </div>
      </CollapsibleSettingsSection>

      {/* Hidden: season rules are locked once set; changes apply from next season.
          Flip SHOW_HANDICAP_REBUILD to true to bring this tool back. */}
      {(SHOW_HANDICAP_REBUILD ||
        normaliseGroupSettings(group?.settings).handicapMode === "ga_whs") && (
      <CollapsibleSettingsSection
        title="Recalculate Season Handicaps"
        description="Use this after changing handicap rules or importing old rounds."
        summary={
          handicapPreview
            ? `${handicapPreview.membersChanged} members changed, ${handicapPreview.historyRows} handicap rows`
            : `Season ${handicapRebuildSeason}`
        }
        expanded={expandedSections.handicapRebuild}
        onToggle={() =>
          setExpandedSections((current) => ({
            ...current,
            handicapRebuild: !current.handicapRebuild,
          }))
        }
      >
        <div className="space-y-3">
          <div className="rounded-xl border border-amber-100 bg-amber-50 px-3 py-3 text-xs text-amber-900">
            <p className="font-medium">What this tool does</p>
            <p className="mt-1">
              Rebuilds the season handicap history from published rounds using
              the current saved handicap rules.
            </p>
            <p className="mt-1">
              It does not rescore old rounds, recalculate side games, or convert
              historic rounds between `local` and `slope-adjusted` mode.
            </p>
          </div>
          <label className="block">
            <span className="mb-1 block text-xs font-medium text-ink-body">
              Season to recalculate
            </span>
            <select
              value={handicapRebuildSeason}
              onChange={(event) =>
                setHandicapRebuildSeason(Number(event.target.value))
              }
              className="w-full rounded-xl border border-surface-overlay bg-surface-card px-3 py-2.5 text-sm text-ink-title focus:outline-none focus:ring-2 focus:ring-green-500"
            >
              {getSeasonOptions(group?.currentSeason ?? seasonDraft).map((season) => (
                <option key={season} value={season}>
                  {season}
                </option>
              ))}
            </select>
          </label>

          {handicapPreview && (
            <div className="rounded-xl border border-surface-overlay bg-surface-muted px-3 py-3 text-xs text-ink-body">
              <p>
                Preview for Season {handicapPreview.season}:{" "}
                <span className="font-semibold text-ink-title">
                  {handicapPreview.standings} standings
                </span>
              </p>
              <p className="mt-1">
                {handicapPreview.membersChanged} member records would change.{" "}
                {handicapPreview.historyRows} history rows would be rebuilt from{" "}
                {handicapPreview.existingHistoryRows} existing rows using{" "}
                {handicapPreview.handicapMode === "ga_whs"
                  ? "GA-style (best 8 of 20)"
                  : `a ${handicapPreview.handicapWindow}-card window`}
                .
              </p>
              {handicapPreview.whsPlayers.length > 0 && (
                <ul className="mt-3 space-y-2">
                  {handicapPreview.whsPlayers.map((player) => (
                    <li
                      key={player.memberId}
                      className="rounded-lg border border-surface-overlay bg-surface-card px-3 py-2"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-semibold text-ink-title">
                          {player.memberName}
                        </span>
                        <span className="whitespace-nowrap text-ink-title">
                          {player.currentHandicap ?? "–"} →{" "}
                          <span className="font-semibold">{player.newHandicap}</span>
                        </span>
                      </div>
                      <p className="mt-0.5 text-ink-muted">
                        {player.seed
                          ? `Starts from ${player.seed.handicap} (${
                              player.seed.source === "admin"
                                ? "earliest admin-entered, all rounds count"
                                : player.seed.source === "probation"
                                  ? "set by stroke cards"
                                  : "handicap before first round"
                            }) · ${player.usableRounds} usable · ${player.skippedRounds.length} skipped`
                          : "On probation: handicap set by stroke cards"}
                      </p>
                      {player.skippedRounds.length > 0 && (
                        <ul className="mt-1 list-disc pl-4 text-ink-hint">
                          {player.skippedRounds.map((round) => (
                            <li key={round.label}>
                              {round.label}: {round.reason}
                            </li>
                          ))}
                        </ul>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={async () => {
                if (!group) return;
                setHandicapRebuildBusy(true);
                setError("");
                setSuccess("");
                try {
                  const preview = await previewSeasonHandicapRebuild(
                    group.id,
                    handicapRebuildSeason
                  );
                  setHandicapPreview(preview);
                } catch {
                  setError("Failed to preview the season handicap recalculation.");
                } finally {
                  setHandicapRebuildBusy(false);
                }
              }}
              disabled={handicapRebuildBusy || !group}
              className="rounded-xl border border-surface-overlay py-2.5 text-sm font-semibold text-ink-body disabled:text-ink-hint"
            >
              {handicapRebuildBusy ? "Working..." : "Preview recalculation"}
            </button>
            <button
              type="button"
              onClick={async () => {
                if (!group) return;
                const confirmed = confirm(
                  `Recalculate handicaps for Season ${handicapRebuildSeason}? This will overwrite published-round handicap history for that season.`
                );
                if (!confirmed) return;
                setHandicapRebuildBusy(true);
                setError("");
                setSuccess("");
                try {
                  const summary = await rebuildSeasonHandicaps({
                    groupId: group.id,
                    season: handicapRebuildSeason,
                  });
                  setSuccess(
                    `Recalculated ${summary.historyRows} handicap history rows for Season ${summary.season}.`
                  );
                  setHandicapPreview(null);
                } catch {
                  setError("Failed to recalculate season handicaps.");
                } finally {
                  setHandicapRebuildBusy(false);
                }
              }}
              disabled={handicapRebuildBusy || !group}
              className="rounded-xl border border-brand-200 bg-brand-50 py-2.5 text-sm font-semibold text-brand-700 disabled:text-green-300"
            >
              Apply recalculation
            </button>
          </div>
        </div>
      </CollapsibleSettingsSection>
      )}

      {/* ── Account ──────────────────────────────────────────────────────
           Below this line nothing is covered by Save: every control acts the
           moment you use it. */}
      {BILLING_ENABLED && (
      <div className="border-t border-surface-overlay pt-5">
        <h2 className="text-xs font-bold uppercase tracking-wide text-ink-muted">
          Account
        </h2>
        <p className="mt-1 text-xs text-ink-hint">Applied immediately.</p>
      </div>
      )}

      {/* ── Subscription & Billing ── (hidden while BILLING_ENABLED is off) */}
      {BILLING_ENABLED && (
      <section className="rounded-2xl border border-surface-overlay bg-surface-card p-4 shadow-sm">
        <h2 className="font-semibold text-ink-title">Subscription &amp; Billing</h2>
        <p className="mt-1 text-xs text-ink-muted">
          Manage your GolfCaddy plan. Changes take effect immediately.
        </p>

        {/* Current plan */}
        <div className="mt-4 rounded-xl bg-brand-50 border border-green-100 px-4 py-3 flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-brand-800">
              {getPlanLabel(group?.subscription)}
            </p>
            {group?.subscription?.currentPeriodEndsAt && (
              <p className="text-xs text-green-600 mt-0.5">
                Renews {(() => { const raw = group.subscription.currentPeriodEndsAt; const d = typeof (raw as unknown as { toDate?: () => Date }).toDate === "function" ? (raw as unknown as { toDate: () => Date }).toDate() : new Date(raw as unknown as string | number); return isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }); })()}
              </p>
            )}
          </div>
          {group?.subscription?.status === "active" && (
            <button
              type="button"
              disabled={billingBusy}
              onClick={async () => {
                setBillingError("");
                setBillingBusy(true);
                try { await openBillingPortal(); }
                catch (e) { setBillingError(e instanceof Error ? e.message : "Failed."); }
                finally { setBillingBusy(false); }
              }}
              className="shrink-0 rounded-lg bg-surface-card border border-brand-200 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-100 transition-colors"
            >
              Manage
            </button>
          )}
        </div>

        {/* Plan picker (shown when not yet on an active paid plan) */}
        {(!group?.subscription?.status || group.subscription.status === "trial" || group.subscription.status === "past_due" || group.subscription.status === "suspended") && (
          <div className="mt-4 space-y-3">
            <p className="text-xs font-medium text-ink-muted uppercase tracking-wide">Choose a plan</p>
            {(["starter", "club", "society"] as SubscriptionPlan[]).map((plan) => (
              <div
                key={plan}
                className="flex items-center justify-between rounded-xl border border-surface-overlay px-4 py-3"
              >
                <div>
                  <p className="text-sm font-semibold text-ink-title">{PLAN_LABELS[plan]}</p>
                  <p className="text-xs text-ink-muted">A${PLAN_PRICES[plan].monthly}/month</p>
                </div>
                <button
                  type="button"
                  disabled={billingBusy}
                  onClick={async () => {
                    setBillingError("");
                    setBillingBusy(true);
                    try { await startCheckout(plan); }
                    catch (e) { setBillingError(e instanceof Error ? e.message : "Failed."); }
                    finally { setBillingBusy(false); }
                  }}
                  className="rounded-lg bg-brand-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-700 disabled:bg-green-300 transition-colors"
                >
                  {billingBusy ? "..." : "Subscribe"}
                </button>
              </div>
            ))}
          </div>
        )}

        {billingError && (
          <p className="mt-3 rounded-lg bg-red-50 border border-red-200 px-3 py-2 text-xs text-red-700">
            {billingError}
          </p>
        )}
      </section>
      )}

      <div className="pt-2 text-center">
        <button
          type="button"
          onClick={() => setShowDangerZone((v) => !v)}
          aria-expanded={showDangerZone}
          className="text-xs font-semibold text-red-500 hover:underline"
        >
          {showDangerZone ? "Hide danger zone" : "Show danger zone"}
        </button>
      </div>

      {showDangerZone && (
      <section className="rounded-2xl border border-red-300/60 bg-surface-card p-4 shadow-sm">
        <h2 className="font-semibold text-red-500">Danger Zone</h2>
        <p className="mt-1 text-xs text-ink-muted">
          Admin-only and permanent. Each action acts immediately and asks for a
          confirmation word first.
        </p>
        <div className="mt-4 space-y-3">
          <DangerActionCard
            title="Clear feed"
            description="Deletes all feed posts, comments, reactions, and feed-related alerts."
            buttonLabel="Clear"
            busy={resettingAction === "clear_feed"}
            onClick={() =>
              handleDangerAction({
                action: "clear_feed",
                label: "Clear feed",
                confirmation: contentCounts
                  ? `This will delete ${contentCounts.posts} feed post${
                      contentCounts.posts === 1 ? "" : "s"
                    }, ${contentCounts.photos} photo${
                      contentCounts.photos === 1 ? "" : "s"
                    }, and every comment, reaction and feed announcement on them.`
                  : "Delete every post, comment, reaction, and feed announcement for this group?",
                confirmationWord: "CLEAR",
              })
            }
          />

          <DangerActionCard
            title="Clear notifications"
            description="Deletes every notification in this group for every member."
            buttonLabel="Clear"
            busy={resettingAction === "clear_notifications"}
            onClick={() =>
              handleDangerAction({
                action: "clear_notifications",
                label: "Clear notifications",
                confirmation: contentCounts
                  ? `This will delete ${contentCounts.notifications} notification${
                      contentCounts.notifications === 1 ? "" : "s"
                    } across every member of this group.`
                  : "Delete every notification for this group?",
                confirmationWord: "CLEAR",
              })
            }
          />

          <DangerActionCard
            title="Remove players"
            description="Permanently delete one or more player accounts."
            buttonLabel="Manage"
            busy={false}
            onClick={handleOpenRemovePlayers}
          />

          {SHOW_FACTORY_RESET && (
          <DangerActionCard
            title="Factory reset"
            description="Clears members, rounds, scorecards, results, ladder history, feed, notifications, and invites while preserving your admin account and access."
            buttonLabel="Reset"
            busy={resettingAction === "full_reset_except_me"}
            onClick={() =>
              handleDangerAction({
                action: "full_reset_except_me",
                label: "Factory reset",
                confirmation: contentCounts
                  ? `This will delete ${contentCounts.rounds} round${
                      contentCounts.rounds === 1 ? "" : "s"
                    }, ${contentCounts.scorecards} scorecard${
                      contentCounts.scorecards === 1 ? "" : "s"
                    }, ${contentCounts.results} published result${
                      contentCounts.results === 1 ? "" : "s"
                    }, ${contentCounts.posts} feed post${
                      contentCounts.posts === 1 ? "" : "s"
                    }, ${contentCounts.notifications} notification${
                      contentCounts.notifications === 1 ? "" : "s"
                    }, ${contentCounts.invites} invite${
                      contentCounts.invites === 1 ? "" : "s"
                    }, and ${Math.max(contentCounts.members - 1, 0)} member${
                      contentCounts.members - 1 === 1 ? "" : "s"
                    } — keeping only your admin account. Ladder history and handicap history go with them.`
                  : "Fully reset this group and keep only your admin account? This deletes rounds, results, feed, notifications, invites, and all other members.",
                confirmationWord: "RESET",
              })
            }
          />
          )}
        </div>
      </section>
      )}

      {/* ── Unlock season rules: admin-only warning ── */}
      {showUnlockWarning && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/50 p-4 sm:items-center"
          role="dialog"
          aria-modal="true"
          aria-labelledby="unlock-title"
        >
          <div className="w-full max-w-sm rounded-2xl border border-surface-overlay bg-surface-card p-5 shadow-xl">
            <h3 id="unlock-title" className="text-lg font-bold text-ink-title">
              You&apos;re about to change the {activeSeason} season
            </h3>
            <ul className="mt-3 space-y-2 text-sm text-ink-body">
              <li>
                • {seasonLock.publishedCount} round{seasonLock.publishedCount === 1 ? " has" : "s have"} already
                been played under the current rules.
              </li>
              <li>• Any change applies only to rounds published from now on.</li>
              <li>
                • Published results and handicaps are <span className="font-semibold">not</span> recalculated,
                so the season will mix old and new rules.
              </li>
            </ul>
            <p className="mt-3 text-xs text-ink-muted">
              Rules re-lock automatically after you save or leave this page.
            </p>
            <div className="mt-5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setShowUnlockWarning(false)}
                className="rounded-xl border border-surface-overlay py-2.5 text-sm font-semibold text-ink-body"
              >
                Keep locked
              </button>
              <button
                type="button"
                onClick={() => {
                  setRulesUnlocked(true);
                  setShowUnlockWarning(false);
                }}
                className="rounded-xl bg-amber-500 py-2.5 text-sm font-semibold text-white hover:bg-amber-600"
              >
                Unlock rules
              </button>
            </div>
          </div>
        </div>
      )}

      {dirtyFields.length > 0 && (
        <div className="sticky bottom-0 z-30 -mx-4 border-t border-surface-overlay bg-surface-card/95 px-4 py-3 shadow-[0_-4px_12px_rgba(0,0,0,0.08)] backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-ink-title">
                {dirtyFields.length} unsaved{" "}
                {dirtyFields.length === 1 ? "change" : "changes"}
              </p>
              <p className="truncate text-xs text-ink-muted">
                {dirtyFields.join(" · ")}
              </p>
            </div>
            <div className="flex shrink-0 gap-2">
              <button
                type="button"
                onClick={handleDiscard}
                disabled={saving}
                className="rounded-xl border border-surface-overlay bg-surface-card px-3 py-2 text-xs font-semibold text-ink-body disabled:opacity-50"
              >
                Discard
              </button>
              <button
                type="button"
                onClick={handleSave}
                disabled={saving || !group}
                className="rounded-xl bg-brand-600 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-brand-700 disabled:cursor-not-allowed disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save"}
              </button>
            </div>
          </div>
        </div>
      )}

      {showRemovePlayersModal && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 px-4">
          <div className="max-h-[85vh] w-full max-w-md overflow-hidden rounded-2xl bg-surface-card shadow-xl">
            <div className="border-b border-surface-overlay px-4 py-4">
              <h3 className="text-lg font-semibold text-ink-title">Remove Players</h3>
              <p className="mt-1 text-sm text-ink-muted">
                Select one or more players to remove from this group.
              </p>
            </div>

            <div className="max-h-[50vh] overflow-y-auto px-4 py-3">
              {removablePlayers.length === 0 ? (
                <p className="text-sm text-ink-muted">No removable players found.</p>
              ) : (
                <div className="space-y-2">
                  {removablePlayers.map((player) => (
                    <label
                      key={player.uid}
                      className="flex items-start gap-3 rounded-xl border border-surface-overlay bg-surface-muted px-3 py-3"
                    >
                      <input
                        type="checkbox"
                        checked={selectedPlayerIds.includes(player.uid)}
                        onChange={() => handleTogglePlayerSelection(player.uid)}
                        className="mt-1 h-4 w-4 accent-red-600"
                      />
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-semibold text-ink-title">
                          {player.displayName}
                        </span>
                        <span className="block text-xs text-ink-muted">
                          {formatPlayerStatus(player)}
                        </span>
                      </span>
                    </label>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-2 border-t border-surface-overlay px-4 py-4">
              <button
                type="button"
                onClick={() => {
                  setShowRemovePlayersModal(false);
                  setSelectedPlayerIds([]);
                }}
                className="flex-1 rounded-xl border border-surface-overlay bg-surface-card py-2.5 text-sm font-semibold text-ink-body"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleRemoveSelectedPlayers}
                disabled={
                  resettingAction === "remove_selected_members" ||
                  selectedPlayerIds.length === 0
                }
                className="flex-1 rounded-xl border border-red-200 bg-red-50 py-2.5 text-sm font-semibold text-red-700 disabled:border-red-100 disabled:text-red-300"
              >
                {resettingAction === "remove_selected_members"
                  ? "Removing..."
                  : "Remove selected"}
              </button>
            </div>
          </div>
        </div>
      )}

      {pendingDangerConfig && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 px-4">
          <div className="w-full max-w-sm rounded-2xl bg-surface-card p-6 shadow-xl">
            <h3 className="font-semibold text-ink-title">{pendingDangerConfig.label}</h3>
            <p className="mt-2 text-sm text-ink-body">{pendingDangerConfig.confirmation}</p>
            <p className="mt-3 text-sm text-ink-body">
              Type <span className="font-mono font-bold">{pendingDangerConfig.confirmationWord}</span> to confirm.
            </p>
            <input
              // eslint-disable-next-line jsx-a11y/no-autofocus
              autoFocus
              type="text"
              value={dangerConfirmInput}
              onChange={(event) => setDangerConfirmInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") submitPendingDangerAction();
              }}
              placeholder={pendingDangerConfig.confirmationWord}
              className="mt-2 w-full rounded-xl border border-surface-overlay px-3 py-2.5 text-sm font-mono uppercase text-ink-title focus:outline-none focus:ring-2 focus:ring-red-500"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => { setPendingDangerConfig(null); setDangerConfirmInput(""); }}
                className="flex-1 rounded-xl border border-surface-overlay py-2.5 text-sm font-semibold text-ink-body"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={submitPendingDangerAction}
                disabled={dangerConfirmInput.trim().toUpperCase() !== pendingDangerConfig.confirmationWord}
                className="flex-1 rounded-xl bg-red-600 py-2.5 text-sm font-semibold text-white disabled:bg-red-200"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[11px] font-bold uppercase tracking-wide text-ink-hint">
      {children}
    </p>
  );
}

function CollapsibleSettingsSection({
  title,
  description,
  summary,
  expanded,
  onToggle,
  locked = false,
  children,
}: {
  title: string;
  description: string;
  summary: string;
  expanded: boolean;
  onToggle: () => void;
  /** Season rules lock: still viewable, inputs disabled. */
  locked?: boolean;
  children: React.ReactNode;
}) {
  return (
    <section className="rounded-2xl border border-surface-overlay bg-surface-card p-4 shadow-sm">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-start justify-between gap-3 text-left"
        aria-expanded={expanded}
      >
        <span>
          <span className="flex items-center gap-1.5 font-semibold text-ink-title">
            {title}
            {locked && <span aria-label="locked" className="text-xs">🔒</span>}
          </span>
          <span className="mt-1 block text-xs text-ink-muted">{description}</span>
          <span className="mt-2 block text-xs font-medium text-brand-700">
            {summary}
          </span>
        </span>
        <svg
          aria-hidden
          viewBox="0 0 20 20"
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          className={`mt-1 h-5 w-5 shrink-0 text-ink-muted transition-transform ${
            expanded ? "rotate-180" : ""
          }`}
        >
          <path d="M5 8l5 5 5-5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
      {expanded && (
        <fieldset disabled={locked} className="m-0 mt-4 min-w-0 border-0 p-0 disabled:opacity-60">
          {children}
        </fieldset>
      )}
    </section>
  );
}

function setHandicapMode(
  handicapMode: HandicapMode,
  setSettings: Dispatch<SetStateAction<GroupSettings>>
) {
  setSettings((current) => ({
    ...current,
    handicapMode,
  }));
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label className="flex items-start justify-between gap-3 rounded-xl border border-surface-overlay bg-surface-muted px-3 py-3">
      <span>
        <span className="block text-sm font-semibold text-ink-title">
          {label}
        </span>
        <span className="block text-xs text-ink-muted">{description}</span>
      </span>
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="mt-1 h-5 w-5 accent-green-600"
      />
    </label>
  );
}

function ModeButton({
  label,
  description,
  selected,
  onClick,
}: {
  label: string;
  description: string;
  selected: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`rounded-xl border px-3 py-3 text-left transition-colors ${
        selected
          ? "border-surface-selectedBorder bg-surface-selected"
          : "border-surface-overlay bg-surface-muted"
      }`}
    >
      <span className="block text-sm font-semibold text-ink-title">
        {label}
      </span>
      <span className="block text-xs text-ink-muted">{description}</span>
    </button>
  );
}

function DangerActionCard({
  title,
  description,
  buttonLabel,
  busy,
  onClick,
}: {
  title: string;
  description: string;
  buttonLabel: string;
  busy: boolean;
  onClick: () => void;
}) {
  return (
    <div className="rounded-xl border border-red-300/40 bg-surface-muted px-3 py-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-ink-title">{title}</p>
          <p className="mt-1 text-xs text-ink-muted">{description}</p>
        </div>
        <button
          type="button"
          onClick={onClick}
          disabled={busy}
          className="shrink-0 rounded-lg border border-red-300/60 bg-surface-card px-3 py-2 text-xs font-semibold text-red-500 transition-colors hover:bg-surface-overlay disabled:text-red-300"
        >
          {busy ? "Working..." : buttonLabel}
        </button>
      </div>
    </div>
  );
}

function formatResetSummaryKey(key: string) {
  switch (key) {
    case "postsDeleted":
      return "posts removed";
    case "commentsDeleted":
      return "comments removed";
    case "reactionsDeleted":
      return "reactions removed";
    case "notificationsDeleted":
      return "notifications removed";
    case "usersDeleted":
      return "users removed";
    case "roundsDeleted":
      return "rounds removed";
    case "resultsDeleted":
      return "results removed";
    case "scorecardsDeleted":
      return "scorecards removed";
    case "holeScoresDeleted":
      return "hole scores removed";
    case "seasonStandingsDeleted":
      return "ladder records removed";
    case "handicapHistoryDeleted":
      return "handicap entries removed";
    case "invitesDeleted":
      return "invites removed";
    case "rsvpsDeleted":
      return "RSVPs removed";
    default:
      return key;
  }
}

function formatPlayerStatus(player: AppUser) {
  const roleLabel =
    player.role === "moderator"
      ? "Moderator"
      : player.role === "admin"
      ? "Admin"
      : "Member";
  const statusLabel =
    player.status.charAt(0).toUpperCase() + player.status.slice(1);

  return `${roleLabel} · ${statusLabel}`;
}

function getSeasonActionLabel(
  currentSeason: number | undefined,
  nextSeason: number
) {
  if (!currentSeason) return `Set active season to ${nextSeason}`;
  if (nextSeason > currentSeason) {
    return `Finalise ${currentSeason} and start ${nextSeason}`;
  }
  return `Set active season to ${nextSeason}`;
}

function getSeasonOptions(activeSeason: number) {
  return Array.from({ length: 5 }, (_, index) => activeSeason - 1 + index);
}

function getPointsSummary(pointsTable: GroupSettings["pointsTable"]) {
  const values = Array.from({ length: 10 }, (_, index) => pointsTable[String(index + 1)] ?? 0);
  return `${values.slice(0, 3).join(", ")} … ${values[values.length - 1]} (top 10)`;
}

function getHandicapSummary(settings: GroupSettings) {
  const handicapModeLabel =
    settings.handicapMode === "ga_whs"
      ? "GA-style (WHS)"
      : settings.handicapMode === "slope_adjusted"
        ? "Slope-adjusted"
        : "Local";
  const windowLabel =
    settings.handicapMode === "ga_whs"
      ? "Best 8 of 20 differentials"
      : settings.handicapBestX < settings.handicapRoundsWindow
      ? `Best ${settings.handicapBestX} of ${settings.handicapRoundsWindow}`
      : `${settings.handicapRoundsWindow} cards`;
  return `${windowLabel} · ${handicapModeLabel} · new players: ${DEFAULT_CARDS_TO_ESTABLISH_HANDICAP} cards`;
}
