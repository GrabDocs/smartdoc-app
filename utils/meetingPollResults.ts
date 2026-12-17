/**
 * Shared helpers for meeting-poll Chart / Matrix / By-person views.
 * Keep in sync with manager-francis/frontend/src/utils/meetingPollResults.ts (web).
 */

export type PollResultOption = {
  id: number;
  start_time: string;
  end_time?: string;
  yes_count?: number;
  passed?: boolean;
};

export type PollResultBallot = {
  id: number;
  voter_name: string;
  normalized_voter_email?: string;
  votes: Record<number | string, boolean>;
  is_invitee?: boolean;
  invitee_id?: number | null;
  form_answers?: Record<string, unknown> | null;
};

export type PollResultsView = 'chart' | 'matrix' | 'people';

export type DisplayOptionsOpts = {
  winningOptionId?: number | null;
  status?: string | null;
  nowMs?: number;
};

export type ChartRow = {
  option: PollResultOption;
  /** Primary numerator (invitee yes when roster exists, else all-ballot yes). */
  yes: number;
  /** Primary denominator (invitee roster or ballot count). */
  total: number;
  inviteeYes: number;
  inviteeTotal: number;
  publicYes: number;
  percent: number;
  unanimous: boolean;
  nearMiss: boolean;
  /** True when primary counts are invitee-scoped. */
  inviteeScoped: boolean;
};

export function inviteeBallots(ballots: PollResultBallot[]): PollResultBallot[] {
  return (ballots || []).filter((b) => b.is_invitee === true);
}

export function publicBallots(ballots: PollResultBallot[]): PollResultBallot[] {
  return (ballots || []).filter((b) => b.is_invitee !== true);
}

export function activePollOptions(options: PollResultOption[], nowMs = Date.now()): PollResultOption[] {
  return (options || []).filter((o) => {
    if (o.passed) return false;
    const start = new Date(o.start_time).getTime();
    return Number.isFinite(start) && start > nowMs;
  });
}

/**
 * Options shown in Chart / Matrix / Options lists.
 * Open: future non-passed slots.
 * Confirmed / cancelled / closed: always include the winning option even if past.
 */
export function displayOptions(
  options: PollResultOption[],
  opts: DisplayOptionsOpts = {},
): PollResultOption[] {
  const nowMs = opts.nowMs ?? Date.now();
  const winningId =
    opts.winningOptionId != null && Number.isFinite(Number(opts.winningOptionId))
      ? Number(opts.winningOptionId)
      : null;
  const status = (opts.status || '').trim().toLowerCase();
  const closed = status === 'confirmed' || status === 'cancelled' || status === 'closed';

  const byId = new Map<number, PollResultOption>();
  for (const o of activePollOptions(options, nowMs)) {
    byId.set(o.id, o);
  }
  if (winningId != null) {
    const win = (options || []).find((o) => o.id === winningId);
    if (win) byId.set(win.id, win);
  } else if (closed) {
    // No winner: still allow reviewing any remaining future slots.
  }
  return Array.from(byId.values()).sort((a, b) =>
    a.start_time.localeCompare(b.start_time),
  );
}

export function ballotSaysYes(ballot: PollResultBallot, optionId: number): boolean {
  const votes = ballot.votes || {};
  return Boolean(votes[optionId] ?? votes[String(optionId)]);
}

export function optionYesCount(
  option: PollResultOption,
  ballots: PollResultBallot[],
): number {
  if (ballots.length > 0) {
    return ballots.reduce((n, b) => n + (ballotSaysYes(b, option.id) ? 1 : 0), 0);
  }
  if (typeof option.yes_count === 'number') return option.yes_count;
  return 0;
}

export function resultsDenominator(
  ballots: PollResultBallot[],
  inviteeCount?: number | null,
  yesCounts: number[] = [],
): number {
  const fromBallots = ballots.length;
  const fromInvitees = typeof inviteeCount === 'number' ? inviteeCount : 0;
  const fromYes = yesCounts.length ? Math.max(...yesCounts) : 0;
  return Math.max(1, fromBallots, fromInvitees, fromYes);
}

export function formatPollSlotLabel(iso: string, omitYear = false): string {
  try {
    return new Date(iso).toLocaleString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      ...(omitYear ? {} : { year: 'numeric' }),
      hour: 'numeric',
      minute: '2-digit',
      timeZoneName: 'short',
    });
  } catch {
    return iso;
  }
}

/** Label like `2/3 invitees · +1 public` or `2/2` for public-only polls. */
export function formatAvailabilityLabel(row: ChartRow): string {
  if (row.inviteeScoped) {
    const base = `${row.inviteeYes}/${row.inviteeTotal} invitees`;
    if (row.publicYes > 0) return `${base} · +${row.publicYes} public`;
    return base;
  }
  return `${row.yes}/${row.total}`;
}

export function chartRows(
  options: PollResultOption[],
  ballots: PollResultBallot[],
  inviteeCount?: number | null,
  displayOpts?: DisplayOptionsOpts,
): ChartRow[] {
  const active = displayOpts
    ? displayOptions(options, displayOpts)
    : activePollOptions(options);
  const invitees = inviteeBallots(ballots);
  const publics = publicBallots(ballots);
  const hasInviteeRoster =
    (typeof inviteeCount === 'number' && inviteeCount > 0) || invitees.length > 0;
  const inviteeTotal = hasInviteeRoster
    ? Math.max(typeof inviteeCount === 'number' ? inviteeCount : 0, invitees.length, 1)
    : 0;

  return active
    .map((option) => {
      const inviteeYes = optionYesCount(option, invitees);
      const publicYes = optionYesCount(option, publics);
      if (hasInviteeRoster) {
        const yes = inviteeYes;
        const total = inviteeTotal;
        return {
          option,
          yes,
          total,
          inviteeYes,
          inviteeTotal: total,
          publicYes,
          percent: Math.round((yes / total) * 100),
          unanimous: yes > 0 && yes >= total,
          nearMiss: yes > 0 && yes < total && yes / total >= 0.5,
          inviteeScoped: true,
        };
      }
      const yes = optionYesCount(option, ballots);
      const total = resultsDenominator(ballots, null, [yes]);
      return {
        option,
        yes,
        total,
        inviteeYes: 0,
        inviteeTotal: 0,
        publicYes: yes,
        percent: Math.round((yes / total) * 100),
        unanimous: yes > 0 && yes >= total,
        nearMiss: yes > 0 && yes < total && yes / total >= 0.5,
        inviteeScoped: false,
      };
    })
    .sort((a, b) => b.yes - a.yes || a.option.start_time.localeCompare(b.option.start_time));
}

export const POLL_SUGGESTION_HINT =
  'Suggested times are the current best path to a shared time. Still mark every time you can make.';

export type PollSuggestionOption = {
  id: number;
  start_time: string;
  yes_count?: number;
  passed?: boolean;
};

export type PollSuggestionInput = {
  options: PollSuggestionOption[];
  ballotCount: number;
  totalYesVotes: number;
  viewerVotes?: Record<string | number, boolean> | null;
  viewerHasSavedBallot: boolean;
  nowMs?: number;
};

function optionIsUpcoming(option: PollSuggestionOption, nowMs: number): boolean {
  if (option.passed) return false;
  const start = new Date(option.start_time).getTime();
  return Number.isFinite(start) && start > nowMs;
}

function viewerMarkedYes(
  votes: Record<string | number, boolean> | null | undefined,
  optionId: number,
): boolean {
  if (!votes) return false;
  return Boolean(votes[optionId] ?? votes[String(optionId)]);
}

function clearsFloor(otherYes: number, otherBallotCount: number, strictMajority: boolean): boolean {
  if (otherYes < 2) return false;
  return strictMajority ? otherYes * 2 > otherBallotCount : otherYes * 2 >= otherBallotCount;
}

/**
 * Consensus suggestions from one poll snapshot.
 * Viewer votes are the saved ballot from that same snapshot, never unsaved checkbox edits.
 */
export function suggestedPollOptionIds(input: PollSuggestionInput): number[] {
  const nowMs = input.nowMs ?? Date.now();
  const upcoming = (input.options || []).filter((option) => optionIsUpcoming(option, nowMs));
  if (upcoming.length === 0) return [];

  const ballotCount = Number(input.ballotCount);
  const totalYesVotes = Number(input.totalYesVotes);
  if (!Number.isFinite(ballotCount) || !Number.isFinite(totalYesVotes)) return [];

  const viewerHasSavedBallot = Boolean(input.viewerHasSavedBallot);
  const otherBallotCount = ballotCount - (viewerHasSavedBallot ? 1 : 0);
  if (otherBallotCount < 2) return [];

  let viewerUpcomingYes = 0;
  const rows = upcoming.map((option) => {
    const ownYes = viewerHasSavedBallot && viewerMarkedYes(input.viewerVotes, option.id);
    if (ownYes) viewerUpcomingYes += 1;
    const yesCount = typeof option.yes_count === 'number' ? option.yes_count : 0;
    return {
      id: option.id,
      otherYes: Math.max(0, yesCount - (ownYes ? 1 : 0)),
    };
  });

  const otherTotalYes = Math.max(0, totalYesVotes - viewerUpcomingYes);
  const broad = otherTotalYes / otherBallotCount >= upcoming.length / 2;
  const counts = rows.map((row) => row.otherYes);
  if (counts.every((count) => count === counts[0])) return [];

  const ranked = [...counts].sort((a, b) => b - a);
  const leaderYes = ranked[0];
  const nextHighest = ranked[1] ?? 0;

  if (broad) {
    if (!clearsFloor(leaderYes, otherBallotCount, true)) return [];
    const leaders = rows.filter((row) => row.otherYes === leaderYes);
    if (leaders.length !== 1) return [];
    // A one-vote lead is not enough when the next time is also a strict-majority candidate.
    if (leaderYes - nextHighest < 2 && clearsFloor(nextHighest, otherBallotCount, true)) return [];
    return [leaders[0].id];
  }

  const qualifying = rows.filter((row) => clearsFloor(row.otherYes, otherBallotCount, false));
  if (qualifying.length === 0) return [];
  const qualifyingLead = Math.max(...qualifying.map((row) => row.otherYes));
  const near = qualifying.filter((row) => qualifyingLead - row.otherYes <= 1);
  const cap = upcoming.length <= 4 ? 2 : 3;
  if (near.length > cap) return [];
  return near.map((row) => row.id);
}

/**
 * Compact chart from option.yes_count only (public voter page — no named ballots).
 * Without a known invitee roster, never claim "everyone".
 */
export function publicYesChartRows(
  options: PollResultOption[],
  inviteeCount?: number | null,
  displayOpts?: DisplayOptionsOpts,
): ChartRow[] {
  const active = displayOpts
    ? displayOptions(options, displayOpts)
    : activePollOptions(options);
  const yesCounts = active.map((o) => (typeof o.yes_count === 'number' ? o.yes_count : 0));
  const knownRoster = typeof inviteeCount === 'number' && inviteeCount > 0;
  const total = knownRoster
    ? Math.max(inviteeCount, ...yesCounts, 1)
    : Math.max(...yesCounts, 1);
  return active
    .map((option, index) => {
      const yes = yesCounts[index];
      return {
        option,
        yes,
        total,
        inviteeYes: knownRoster ? yes : 0,
        inviteeTotal: knownRoster ? total : 0,
        publicYes: knownRoster ? 0 : yes,
        percent: Math.round((yes / total) * 100),
        unanimous: knownRoster && yes > 0 && yes >= total,
        nearMiss: knownRoster && yes > 0 && yes < total && yes / total >= 0.5,
        inviteeScoped: knownRoster,
      };
    })
    .sort((a, b) => b.yes - a.yes || a.option.start_time.localeCompare(b.option.start_time));
}
