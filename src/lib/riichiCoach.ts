import type {
  ReplayArchiveDetail,
  TrainingProblem,
  TrainingCategory,
} from '../../shared/contracts/replay';
import { buildMatchReview, type MatchReview } from './riichiMatchReview';
import { fetchReplayDetail } from './riichiReplayArchive';
import { extractTrainingProblems, TRAINING_CATEGORIES } from './riichiTraining';
import {
  eligibleDecisions,
  loadTrainingOverview,
  type TrainingOverview,
} from './riichiTrainingOverview';
import { readTrainingNotebook, type PracticeNote } from './trainingNotebook';
import { resumeOwner } from './localResume';

export type CoachItem = {
  detail: ReplayArchiveDetail;
  review: MatchReview;
  problem: TrainingProblem;
  due: boolean;
};

export function coachFocus(data: TrainingOverview) {
  const rows = data.replays.filter((row) => row.reasons.length);
  const sample = data.summary.hasEnoughSamples ? rows : rows.slice(0, 1);
  const ranked = TRAINING_CATEGORIES.map((category) => ({
    category,
    count: sample.reduce(
      (total, row) => total + row.reasons.filter((r) => r === category).length,
      0,
    ),
    matches: sample.filter((row) => row.reasons.includes(category)).length,
  })).sort((a, b) => b.count - a.count);
  return ranked[0]?.count ? ranked[0] : null;
}

export function practiceStats(
  notes: PracticeNote[],
  category: TrainingCategory,
) {
  const attempts = notes
    .filter((n) => n.source === 'replay' && n.category === category)
    .flatMap((n) => n.attempts);
  return {
    total: attempts.length,
    matched: attempts.filter((a) => a.matched).length,
  };
}

export function planQuestions(
  items: CoachItem[],
  notes: PracticeNote[],
  focus: TrainingCategory | null,
  now: number,
) {
  const seen = new Set<string>();
  const result: CoachItem[] = [];
  const byDue = new Map(
    notes
      .filter((n) => n.source === 'replay' && n.attempts.length)
      .map((n) => [n.id, n.dueAt]),
  );
  const candidates = items.map((item) => {
    const match = item.detail.summary.matchId;
    const dueAt = byDue.get(`replay:${match}:${item.problem.id}`);
    const due = dueAt !== undefined && dueAt <= now;
    return { item: { ...item, due }, match, dueAt };
  });
  const add = (row: (typeof candidates)[number]) => {
    const key = JSON.stringify([row.match, row.item.problem.frameIndex]);
    if (result.length >= 5 || seen.has(key)) return;
    seen.add(key);
    result.push(row.item);
  };
  const due = candidates
    .filter((c) => c.item.due)
    .sort((a, b) => (a.dueAt ?? 0) - (b.dueAt ?? 0));
  const fresh = candidates.filter(
    (c) => c.dueAt === undefined && c.item.problem.category === focus,
  );
  due.slice(0, 3).forEach(add);
  // Give distinct matches a turn before filling with more decisions from the same game.
  const represented = new Set(result.map((i) => i.detail.summary.matchId));
  for (const row of fresh) {
    if (!represented.has(row.match)) {
      add(row);
      represented.add(row.match);
    }
  }
  due.forEach(add);
  fresh.forEach(add);
  return result;
}

export async function loadCoach(
  memberId: string | undefined,
  signal: AbortSignal,
  onProgress: (message: { done: number; total: number }) => void,
) {
  const isMember = !!memberId;
  const overview = await loadTrainingOverview({
    owner: memberId ?? 'guest',
    isMember,
    signal,
    onProgress,
  });
  const notes = readTrainingNotebook(resumeOwner(memberId)).notes;
  const focus = coachFocus(overview)?.category ?? null;
  const now = Date.now();
  const due = notes
    .filter((n) => n.source === 'replay' && n.attempts.length && n.dueAt <= now)
    .sort((a, b) => a.dueAt - b.dueAt);
  const matches = new Set(due.map((n) => n.sourceId));
  const recent = new Set(
    overview.replays
      .filter((row) => focus && row.reasons.includes(focus))
      .map((row) => row.summary.matchId),
  );
  for (const id of recent) matches.add(id);
  const candidates: CoachItem[] = [];
  let skipped = 0,
    done = 0;
  for (const id of matches) {
    signal.throwIfAborted();
    onProgress({ done: ++done, total: matches.size });
    const detail = await fetchReplayDetail(id, isMember, signal);
    if (!detail || detail.summary.matchId !== id) {
      skipped++;
      continue;
    }
    try {
      const review = await buildMatchReview(detail.file, {
        viewerSeat: detail.summary.viewerSeat,
        signal,
      });
      const problems = eligibleDecisions(
        extractTrainingProblems(review, detail.file),
        detail,
      );
      for (const problem of problems) {
        if (
          (recent.has(id) && problem.category === focus) ||
          due.some((n) => n.sourceId === id && n.problemId === problem.id)
        )
          candidates.push({ detail, review, problem, due: false });
      }
    } catch {
      signal.throwIfAborted();
      skipped++;
    }
    const selected = planQuestions(candidates, notes, focus, now);
    if (
      selected.length === 5 &&
      (selected.every((item) => item.due) ||
        new Set(selected.map((item) => item.detail.summary.matchId)).size === 5)
    )
      break;
  }
  return {
    items: planQuestions(candidates, notes, focus, now),
    skipped: skipped + overview.skipped,
  };
}
