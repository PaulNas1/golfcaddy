"use client";

import { useState } from "react";
import { useAuth } from "@/contexts/AuthContext";
import { ChevronRightIcon } from "@/components/ui/icons";
import { LogoMark } from "@/components/marketing/Logo";

type GuideItem = {
  icon: string;
  title: string;
  steps: string[];
};

const ADMIN_GUIDES: GuideItem[] = [
  {
    icon: "📋",
    title: "Your dashboard",
    steps: [
      "Admin → Dashboard shows a Next up checklist for the next round: course & tees, RSVPs, tee groups, prize holes and player tees, with how many are ready.",
      "Tap an item's button to jump straight to that part of the round. Nudge sends a reminder only to members who haven't replied yet.",
      "On round day the card switches to Live now, then to Ready to close out once the round has been played.",
      "Needs attention lists anything else waiting on you: member approvals, played rounds not yet published, or no upcoming round scheduled.",
    ],
  },
  {
    icon: "🏌️",
    title: "Group & season settings",
    steps: [
      "Go to Admin → Settings. Tap the logo to change it, and edit the group name in place.",
      "The Season card shows the active season. New rounds and ladder points go into it. Use Change season only when a new season starts.",
      "Set Ladder points, Season total and Handicap before the season starts. Handicap has three modes: Local, Slope-adjusted and GA-style (see Handicap modes below).",
      "Season rules lock automatically once the season's first round is published. An admin can unlock them. Handicap and ladder points changes only apply from then on. A Season total change is different: the whole season's ladder is rebuilt with the new rule the next time a round is published.",
    ],
  },
  {
    icon: "📊",
    title: "Handicap modes",
    steps: [
      "Each mode does two jobs: it sets the playing handicap a player gets on the day, and it decides how their handicap moves after results are published.",
      "Local — On the day: the player's handicap as stored, rounded to a whole number. Afterwards: the handicap moves towards 36 points. GolfCaddy averages the best cards from the round pool (e.g. best 4 of the last 8). Each point above 36 cuts the handicap by 0.2 (at most 3.0 per round). Each point below 36 adds 0.2 (at most 1.0 per round).",
      "Slope-adjusted — On the day: the Golf Australia daily handicap for that tee: handicap × slope ÷ 113, plus (course rating − par), then × 0.93. Women get a slightly higher factor. Harder tees give more strokes. Afterwards: moves exactly like Local.",
      "GA-style — On the day: same as Slope-adjusted. Afterwards: moves like a Golf Australia handicap. Each player keeps a record of their last 20 scores, and their handicap is the average of the best 8.",
      "GA-style details: each card's score is 113 ÷ slope × (par + playing handicap + 36 − points − course rating). A player's record starts as 20 copies of their first admin-entered handicap, and each new card replaces the oldest. The record carries over between seasons.",
      "GA-style limits: a rise of more than 3.0 above the player's lowest handicap in the last 12 months only counts half, and it can never go more than 5.0 above that low. A card 7 or more below their handicap takes an extra 1 off (10 or more takes 2). Cards without slope or course rating are skipped. The round pool and best cards settings are ignored.",
      "In every mode, new players play their first 4 cards on probation, stroke only. Those cards set their first official handicap.",
      "Publishing a round only changes handicaps for the players in that round. Switching modes only affects scorecards started after you save. Past rounds and results are never rescored.",
    ],
  },
  {
    icon: "📲",
    title: "Inviting & approving members",
    steps: [
      "Go to Admin → Members → + Invite and enter the player's name. Add their email or mobile to open your mail or messages app with the invite ready to send. The link is copied too.",
      "Each invite link is personal and works once. Under Recent invites you can resend, copy or revoke it.",
      "In person? Tap the QR Invite button on the Dashboard and have them scan it to go straight to sign-up.",
      "New sign-ups appear at the top of Admin → Members. Choose their role and handicap status (Probationary, or Official with a starting handicap), then Approve or Reject.",
    ],
  },
  {
    icon: "⛳",
    title: "Adding courses",
    steps: [
      "Rounds use your own course list. Add a course and its tees in Admin → Courses before creating a round.",
      "Each tee holds the pars, stroke indexes, distances, slope and course rating. Scoring and playing handicaps all come from these.",
      "When a round is created, its course data is frozen so past results never change. If you fix a tee later, an upcoming round with no scorecards can refresh from the catalogue when you save it.",
    ],
  },
  {
    icon: "📅",
    title: "Creating a round",
    steps: [
      "Tap + New round on the Dashboard or in Admin → Rounds.",
      "Pick the course, tee, date and format (Stableford or Stroke), then tap Create round. The round number is filled in for you.",
      "On the round's admin page, tap Notify players & open RSVPs. Use Send update later if details change.",
      "Once RSVPs are in, build tee groups with + Add group, or use ⇄ Randomise. You can also RSVP on a player's behalf from the roster.",
      "Women get the ladies' tee automatically. Use Player tee assignments → Manage to put anyone else on a different tee.",
    ],
  },
  {
    icon: "flag",
    title: "Running a round (scoring day)",
    steps: [
      "On the round's admin page, set Round Status to ● Live. This opens scoring and notifies all members.",
      "Each group marks its cards on the scoring screen. Watch progress under Live cards on the Dashboard, and use Send score reminder if anyone falls behind.",
      "When play is done, open Close This Round. Check the scores and ladder points, and re-open a card if something needs fixing.",
      "Tap Publish Results. This saves official results, awards ladder points, locks all cards, updates handicaps for the players in that round and marks the round Completed.",
      "Use Re-book This Course to set up a new round with the same course setup.",
    ],
  },
  {
    icon: "🎯",
    title: "Side prizes",
    steps: [
      "Nearest the Pin runs on every par 3 automatically. Nothing to set.",
      "Pick the Longest Drive, Green in Two and Green in Three holes under Prize holes on the round's admin page. Until you do, players see them as TBC.",
      "During the round, players record the winner on that hole in the scoring screen (\"Who got it?\") or in Special Holes on the round page.",
      "Winners are included in the published results automatically.",
    ],
  },
  {
    icon: "👥",
    title: "Managing members",
    steps: [
      "Admin → Members has tabs for Active, Retired and Placeholders, plus Suspended when anyone is suspended.",
      "Open a member's menu to change their role, Retire them or Suspend them. Reactivate them from the Retired or Suspended tab. Their history is always kept.",
      "New players start on probation: their first 4 cards are stroke-only with no ladder points. The 4th card sets their official handicap, and then they join the ladder.",
      "Official handicaps update automatically when you publish a round. Use the edit button on a member to set a starting handicap if needed.",
      "Placeholders let you add players by name before they sign up (for example, for past results). Use Link account once they've registered.",
    ],
  },
  {
    icon: "🧪",
    title: "Practice scoring",
    steps: [
      "Admins and moderators can open golfcaddy.club/practice to try the real scoring screen on a real round.",
      "Nothing is saved: scores, cards and side prizes are thrown away when you leave. Use Restart to start over or Exit to leave.",
    ],
  },
];

const MEMBER_GUIDES: GuideItem[] = [
  {
    icon: "📲",
    title: "Joining your group",
    steps: [
      "Your admin will send you a personal invite link by text or email, or show you a QR code to scan.",
      "Open the link on your phone, fill in your details and choose a password. Each invite link only works once.",
      "You'll see Awaiting approval until your admin approves you. After that, you're in.",
      "Tap 'Add to Home Screen' in your browser to install GolfCaddy like a native app.",
      "Forgot your password? Tap Forgot? on the sign-in screen and we'll email you a reset link.",
    ],
  },
  {
    icon: "✅",
    title: "RSVPing to a round",
    steps: [
      "You'll get a notification when a round opens for RSVPs.",
      "Tap ✓ I'm in or ✗ Can't make it on the Home tab or the round page.",
      "You can change your answer any time until results are published.",
      "Your admin builds the tee groups once RSVPs are in. Your tee and playing handicap show on the round page.",
    ],
  },
  {
    icon: "🏌️",
    title: "Scoring on the day",
    steps: [
      "When the round goes live you'll get a notification. Tap Enter Scores on the round page.",
      "Under Who are you marking?, pick a player from your tee group (it can be your own card), then tap Start scorecard.",
      "On each hole, set the gross score with − and +. It starts at par, and PTS shows the points straight away. Tap Save & next hole.",
      "On a Nearest the Pin, Longest Drive, T2 or T3 hole, pick who got it just below the score.",
      "Tap the Standings pill to see the live (unofficial) standings.",
      "On hole 18, tap Sign & submit card once holes 1–17 are scored. You can re-open it to edit while the round is still live.",
      "Scores save on your phone first and sync automatically, so a dropped signal is fine. Tap My Card on the Home tab to watch your own card as your marker fills it in.",
    ],
  },
  {
    icon: "🏆",
    title: "Reading the ladder & handicap",
    steps: [
      "The Around you strip on Home shows the players just above and below you, with the points gaps.",
      "Tap the Ladder tab for the full season standings. Points go by your finishing position in each round, after countback.",
      "New players: your first 4 cards are stroke cards that set your handicap. You'll start earning ladder points after that.",
      "Your handicap updates when the admin publishes results for a round you played.",
      "Your group uses one of three handicap modes, set by the admin. Local: you play off your handicap as it is. Slope-adjusted: your playing handicap is adjusted for the tee's difficulty, so harder tees give you more strokes. GA-style: playing handicap as Slope-adjusted, and your handicap works like a Golf Australia one.",
      "Local and Slope-adjusted: your handicap moves towards 36 points. Scoring above 36 brings it down (up to 3.0 per round), and scoring below 36 nudges it up (up to 1.0 per round).",
      "GA-style: your handicap is the average of your best 8 scores from your last 20 rounds. One bad round can only push it up so far, and an exceptional round brings it down faster.",
    ],
  },
  {
    icon: "💬",
    title: "Social feed",
    steps: [
      "The Social tab shows posts, photos and round results from your group. Pinned announcements sit at the top.",
      "Tap Share something with the group… to write a post. Add 📷 Photo (up to 3) or link it to a ⛳ Round.",
      "React with an emoji or reply right on the post.",
      "A round result card is posted automatically when results are published.",
    ],
  },
];

function GuideAccordion({ guides }: { guides: GuideItem[] }) {
  const [expanded, setExpanded] = useState<number | null>(null);

  return (
    <div className="space-y-2">
      {guides.map((guide, idx) => (
        <div key={guide.title} className="bg-surface-card rounded-2xl border border-surface-overlay overflow-hidden">
          <button
            type="button"
            onClick={() => setExpanded(expanded === idx ? null : idx)}
            className="w-full flex items-center justify-between gap-3 px-4 py-3.5 text-left"
          >
            <div className="flex items-center gap-3">
              {guide.icon === "flag" ? (
                <LogoMark
                  tileClassName="flex h-9 w-9 items-center justify-center rounded-xl bg-brand-700"
                  className="h-5 w-5 text-white"
                />
              ) : (
                <span className="text-xl">{guide.icon}</span>
              )}
              <p className="text-sm font-semibold text-ink-title">{guide.title}</p>
            </div>
            <ChevronRightIcon
              className={`w-4 h-4 text-ink-hint shrink-0 transition-transform ${
                expanded === idx ? "rotate-90" : ""
              }`}
            />
          </button>
          {expanded === idx && (
            <div className="px-4 pb-4 space-y-2">
              {guide.steps.map((step, stepIdx) => (
                <div key={stepIdx} className="flex gap-3 items-start">
                  <span className="shrink-0 mt-0.5 w-5 h-5 rounded-full bg-brand-600 text-white text-xs font-bold flex items-center justify-center">
                    {stepIdx + 1}
                  </span>
                  <p className="text-sm text-ink-body leading-relaxed">{step}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

export default function HelpPage() {
  const { appUser } = useAuth();
  const isAdmin = appUser?.role === "admin";
  const [activeTab, setActiveTab] = useState<"admin" | "member">(
    isAdmin ? "admin" : "member"
  );

  return (
    <div className="px-4 py-6 pb-8 space-y-5">
      <div>
        <h1 className="text-2xl font-bold text-ink-title">Help &amp; Getting Started</h1>
        <p className="text-sm text-ink-muted mt-1">
          Step-by-step guides for using GolfCaddy.
        </p>
      </div>

      {/* Tab switcher — always shown so admins can see the member view too */}
      <div className="flex rounded-xl border border-surface-overlay bg-surface-muted p-1 gap-1">
        <button
          type="button"
          onClick={() => setActiveTab("admin")}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
            activeTab === "admin"
              ? "bg-brand-600 text-white shadow-sm"
              : "text-ink-muted"
          }`}
        >
          For admins
        </button>
        <button
          type="button"
          onClick={() => setActiveTab("member")}
          className={`flex-1 rounded-lg py-2 text-xs font-semibold transition-colors ${
            activeTab === "member"
              ? "bg-brand-600 text-white shadow-sm"
              : "text-ink-muted"
          }`}
        >
          For members
        </button>
      </div>

      {activeTab === "admin" ? (
        <GuideAccordion guides={ADMIN_GUIDES} />
      ) : (
        <GuideAccordion guides={MEMBER_GUIDES} />
      )}
    </div>
  );
}
