import { Career } from '@/components/riichi/Career';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, RotateCcw, Sparkles } from 'lucide-react';
import { Link, useSearchParams } from 'react-router-dom';
import { GPT_BANNER_ASSETS } from '@/assets/gptAssets';
import { CharacterPortraitSlot } from '@/components/characters/CharacterPortraitSlot';
import { RiichiPracticeTable } from '@/components/riichi/RiichiPracticeTable';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useHousehold } from '@/contexts/HouseholdContext';
import { useLocale } from '@/contexts/LocaleContext';
import { formatMessage } from '@/lib/i18n';
import {
  getCharacterById,
  markCharactersEncountered,
} from '@/lib/playerCharacters';
import { JOURNEY_CONTENT_VERSION, isJourneyVariation, type JourneyVariation } from '../../shared/contracts/journey';
import { createUuid } from '@/lib/uuid';
import {
  getJourneyProgress,
  JOURNEY_PROGRESS_CHANGED_EVENT,
  recordLocalJourneyAttempt,
  type JourneyAttemptInput,
} from '@/lib/journeyProgress';
import {
  createJourneyMatch,
  restoreJourneyPosition,
  getJourneyOpening,
  getJourneyStage,
  JOURNEY_STAGES,
} from '@/lib/riichiJourney';
import { preloadRiichiRules } from '@/lib/riichiRules';
import { toReplayFile, type RiichiMatchState } from '@/pages/mahjong/japanese/engine/match';
import { cn } from '@/lib/utils';
import { MatchReviewDialog } from '@/pages/mahjong/japanese/components/MatchReview';
import { isJourneyResume, journeyResumeSlot, readLocalResume, removeLocalResume, resumeOwner, writeLocalResume, type JourneyResume } from '@/lib/localResume';
import { LocalResumeNotice } from '@/components/game/LocalResumeNotice';

export default function Journey() {
  const household = useHousehold();
  const { t } = useLocale();
  if (household.isLoading) return <main className="container p-8">{t('journey.loading')}</main>;
  return <JourneyPage key={resumeOwner(household.currentMember?.id)} />;
}

function JourneyPage() {
  const { t, locale } = useLocale();
  const household = useHousehold();
  const [searchParams, setSearchParams] = useSearchParams();
  const stageParam = searchParams.get('stage');
  const selectedStage = getJourneyStage(stageParam);
  const rawVariation = searchParams.get('variation');
  const variation = isJourneyVariation(rawVariation) ? rawVariation : undefined;
  const [reviewOpen, setReviewOpen] = useState(false);
  const [finishedMatch, setFinishedMatch] = useState<RiichiMatchState | null>(null);
  const [rulesReady, setRulesReady] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [guestProgress, setGuestProgress] = useState(getJourneyProgress);
  const [attemptKey, setAttemptKey] = useState(0);
  const [game, setGame] = useState<{
    stageId: string;
    attemptKey: number;
    attemptId: string;
    variation?: JourneyVariation;
    match: RiichiMatchState;
  } | null>(null);
  const [evaluation, setEvaluation] = useState<{
    completed: boolean;
    pointsDelta: number;
    playerDiscards: number;
    openMelds: number;
    reachedTenpai: boolean;
    survivedThreat: boolean;
    declaredRiichi?: boolean;
    suitFocusCount?: number;
    failureReasonKey?: string | null;
  } | null>(null);
  const [pendingInput, setPendingInput] = useState<JourneyAttemptInput | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState(false);
  const [resumePending, setResumePending] = useState(false);
  const [resumeSaveFailed, setResumeSaveFailed] = useState(false);
  const [resumeInvalid, setResumeInvalid] = useState(false);
  const latestPosition = useRef<JourneyResume | null>(null);

  const memberProgress = household.snapshot?.journey;
  const progress = household.mode !== 'guest-local'
    ? memberProgress
    : guestProgress;
  const isMember = household.mode !== 'guest-local';
  const owner = resumeOwner(household.currentMember?.id);
  const attemptEpoch = useRef(0);
  const variationUnlocked = !variation || Boolean(selectedStage && progress?.stages[selectedStage.id]?.completed);

  useEffect(() => {
    let active = true;
    void preloadRiichiRules()
      .then(() => { if (active) setRulesReady(true); })
      .catch(() => { if (active) setLoadFailed(true); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const refresh = () => setGuestProgress(getJourneyProgress());
    window.addEventListener(JOURNEY_PROGRESS_CHANGED_EVENT, refresh);
    return () => window.removeEventListener(JOURNEY_PROGRESS_CHANGED_EVENT, refresh);
  }, []);

  useEffect(() => {
    attemptEpoch.current++;
    setEvaluation(null);
    setPendingInput(null);
    setSubmitError(false);
    setSubmitting(false);
    setFinishedMatch(null);
    setReviewOpen(false);
    setResumeInvalid(false);
    setResumePending(false);
    setResumeSaveFailed(false);
    latestPosition.current = null;
    if (!selectedStage || !rulesReady || !variationUnlocked) {
      setGame(null);
      return;
    }
    try {
      const saved = readLocalResume(owner, journeyResumeSlot(selectedStage.id, variation))?.data;
      let restoredMatch: RiichiMatchState | null = null;
      if (isJourneyResume(saved) && saved.input.stageId === selectedStage.id && saved.input.variation === variation) {
        try { restoredMatch = restoreJourneyPosition(saved.input); }
        catch { setResumeInvalid(true); }
      } else if (saved) setResumeInvalid(true);
      const attemptId = restoredMatch && isJourneyResume(saved) ? saved.input.attemptId : createUuid();
      setGame({
        stageId: selectedStage.id,
        attemptKey,
        attemptId,
        variation,
        match: restoredMatch ?? createJourneyMatch(selectedStage.id, variation),
      });
      setResumePending(Boolean(restoredMatch));
      if (!isMember) markCharactersEncountered(selectedStage.opponents);
      setEvaluation(null);
      setPendingInput(null);
      setSubmitError(false);
      setFinishedMatch(null);
      setReviewOpen(false);
    } catch {
      setGame(null);
      setLoadFailed(true);
    }
  }, [selectedStage, attemptKey, rulesReady, variation, variationUnlocked, owner]);

  const savePosition = useCallback((match: RiichiMatchState) => {
    if (!selectedStage || !game || game.stageId !== selectedStage.id || game.variation !== variation) return;
    const data: JourneyResume = { kind: 'journey', input: {
      attemptId: game.attemptId, stageId: selectedStage.id, contentVersion: JOURNEY_CONTENT_VERSION,
      replay: toReplayFile(match), ...(variation ? { variation } : {}),
    } };
    latestPosition.current = data;
    setResumeSaveFailed(!writeLocalResume(owner, journeyResumeSlot(selectedStage.id, variation), data));
  }, [owner, selectedStage, variation, game]);
  const retryLocalSave = useCallback(() => {
    const saved = latestPosition.current;
    if (saved) setResumeSaveFailed(!writeLocalResume(owner, journeyResumeSlot(saved.input.stageId, saved.input.variation), saved));
  }, [owner]);
  useEffect(() => {
    const leave = (event: BeforeUnloadEvent) => {
      if (!resumeSaveFailed) return;
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', leave);
    return () => window.removeEventListener('beforeunload', leave);
  }, [resumeSaveFailed]);

  const openStage = useCallback((stageId: string | null, nextVariation?: JourneyVariation) => {
    setEvaluation(null);
    setPendingInput(null);
    setSubmitError(false);
    setAttemptKey(0);
    if (stageId) setSearchParams({ stage: stageId, ...(nextVariation ? { variation: nextVariation } : {}) });
    else setSearchParams({});
  }, [setSearchParams]);

  const saveAttempt = useCallback(async (input: JourneyAttemptInput) => {
    const epoch = attemptEpoch.current;
    setSubmitting(true);
    setSubmitError(false);
    try {
      if (isMember) {
        const result = await household.submitJourneyAttempt(input);
        if (epoch !== attemptEpoch.current) return;
        setEvaluation(result.evaluation);
      } else {
        const result = recordLocalJourneyAttempt(input);
        setGuestProgress(result.state);
        setEvaluation(result.evaluation);
      }
      removeLocalResume(owner, journeyResumeSlot(input.stageId, input.variation));
      latestPosition.current = null;
      setPendingInput(null);
    } catch {
      if (epoch === attemptEpoch.current) setSubmitError(true);
    } finally {
      if (epoch === attemptEpoch.current) setSubmitting(false);
    }
  }, [household, isMember, owner]);

  const handleRoundEnd = useCallback((match: RiichiMatchState) => {
    if (!selectedStage || !game || pendingInput || evaluation || submitting) return;
    const input: JourneyAttemptInput = {
      attemptId: game.attemptId,
      stageId: selectedStage.id,
      contentVersion: JOURNEY_CONTENT_VERSION,
      replay: toReplayFile(match),
      ...(variation ? { variation } : {}),
    };
    setFinishedMatch(match);
    setPendingInput(input);
    void saveAttempt(input);
  }, [selectedStage, variation, game, pendingInput, evaluation, submitting, saveAttempt]);

  const retryRound = useCallback(() => {
    if (selectedStage) removeLocalResume(owner, journeyResumeSlot(selectedStage.id, variation));
    setEvaluation(null);
    setPendingInput(null);
    setSubmitError(false);
    setAttemptKey((key) => key + 1);
  }, [owner, selectedStage, variation]);

  const selectedStageProgress = selectedStage ? (variation ? progress?.variations?.[`${selectedStage.id}:${variation}`] : progress?.stages[selectedStage.id]) : null;
  const nextStage = selectedStage?.nextStageId ? getJourneyStage(selectedStage.nextStageId) : null;
  const gameReady = !!selectedStage && game?.stageId === selectedStage.id &&
    game.attemptKey === attemptKey && game.variation === variation;
  if (household.isLoading) {
    return <main className="container flex min-h-[60vh] items-center justify-center px-4 text-muted-foreground">{t('journey.loading')}</main>;
  }

  if (!stageParam && searchParams.get('career') === '1') {
    return <Career owner={owner} ready={rulesReady} failed={loadFailed} />;
  }
  return (
    <main className="venue-home lobby-page min-h-screen bg-background text-foreground">
      <div className="mx-auto max-w-6xl space-y-6 px-4 py-7 sm:px-8 sm:py-10">
        <section className="salon-page-banner salon-page-banner--journey">
          {GPT_BANNER_ASSETS.journey && (
            <img
              src={GPT_BANNER_ASSETS.journey}
              alt=""
              aria-hidden="true"
              fetchPriority="high"
              decoding="async"
              className="salon-banner-media"
            />
          )}
          <div className="salon-banner-inner">
            <header className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <Button
                  asChild
                  variant="ghost"
                  size="sm"
                  className="salon-banner-back mb-3 -ml-2"
                >
                  <Link to="/">
                    <ArrowLeft className="mr-1.5 size-4" />
                    {t('journey.back')}
                  </Link>
                </Button>
                <p className="play-eyebrow">{t('journey.choose')}</p>
                <h1 className="mt-1 text-3xl font-semibold sm:text-4xl">
                  {t('journey.title')}
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-6 text-[#e8e3d5]">
                  {t('journey.subtitle')}
                </p>
              </div>
              <p className="salon-banner-pill">{t('journey.noReward')}</p>
            </header>

            <div className="journey-season-progress salon-kaya-strip mt-5">
              <span>
                {formatMessage(locale, 'play.journeyProgress', {
                  completed: Object.values(progress?.stages ?? {}).filter(
                    (item) => item.completed,
                  ).length,
                  total: JOURNEY_STAGES.length,
                  variations: Object.values(progress?.variations ?? {}).filter(
                    (item) => item.completed,
                  ).length,
                })}
              </span>
              <progress
                max={JOURNEY_STAGES.length}
                value={
                  Object.values(progress?.stages ?? {}).filter(
                    (item) => item.completed,
                  ).length
                }
                aria-label={t('play.mainStage')}
              />
            </div>
          </div>
        </section>

        {!selectedStage && (
          <Link className="tour-invite" to="/journey?career=1">
            <span>{locale === 'zh' ? '雀庄生涯' : 'Career'}</span>
            <strong>{locale === 'zh' ? '春潮来信' : 'Spring Letters'}</strong>
            <small>{locale === 'zh' ? '三桌一程 · 双线决战 · 隐藏雀庄' : 'Three hands · Two paths · One secret table'}</small>
            <ArrowRight size={20} />
          </Link>
        )}

        {loadFailed ? (
          <Card>
            <CardContent className="flex flex-wrap items-center justify-center gap-3 py-8 text-sm text-destructive">
              <span>{t('journey.loadError')}</span>
              <Button size="sm" variant="outline" onClick={() => window.location.reload()}>{t('journey.retryPrepare')}</Button>
            </CardContent>
          </Card>
        ) : null}

        {!selectedStage ? (
          <section className="grid gap-5 md:grid-cols-2 lg:grid-cols-3" aria-label={t('journey.choose')}>
            {JOURNEY_STAGES.map((stage, index) => {
              const item = progress?.stages[stage.id];
              const character = getCharacterById(stage.characterId);
              return (
                <Card
                  className={cn(
                    'salon-journey-card paper-texture flex min-h-64 flex-col overflow-hidden border-gold/30',
                    item?.completed && 'is-completed',
                  )}
                  key={stage.id}
                >
                  <CardHeader className="salon-journey-card-header">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#d3af66]">
                        {t(stage.venueKey)}
                      </p>
                      {item?.completed ? (
                        <span className="inline-flex items-center gap-1 rounded-full border border-emerald-400/35 bg-emerald-500/20 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200">
                          <CheckCircle2 className="size-3" />
                          {t('journey.completed')}
                        </span>
                      ) : null}
                    </div>
                    <div className="mt-2 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <CardTitle className="flex items-center gap-2.5 text-xl text-[#f5f2e9]">
                          <span className="salon-stage-seal">
                            {String(index + 1).padStart(2, '0')}
                          </span>
                          <span className="truncate">{t(stage.titleKey)}</span>
                        </CardTitle>
                        <p className="mt-1.5 text-xs font-medium tracking-wider text-[#d3af66]">
                          {t(character.nameKey)}
                        </p>
                      </div>
                      <CharacterPortraitSlot
                        character={character}
                        size="sm"
                        label={t(character.nameKey)}
                        className="salon-journey-avatar shrink-0"
                      />
                    </div>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col justify-between gap-5 pt-4">
                    <div className="space-y-3">
                      <p className="text-sm leading-6 text-muted-foreground">{t(stage.goalKey)}</p>
                      <p className="border-l-2 border-primary/30 pl-2.5 text-xs italic leading-5 text-muted-foreground">
                        {t(stage.introKey)}
                      </p>
                      <p className="text-xs leading-5 text-muted-foreground">
                        {t('journey.opponents')} · {stage.opponents.map((id) => t(getCharacterById(id).nameKey)).join(locale === 'zh' ? '、' : ', ')}
                      </p>
                      <p className="text-xs text-muted-foreground">{t('journey.difficulty')} · {t('journey.difficulty.standard')}</p>
                      {item ? (
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                          <span>{formatMessage(locale, 'journey.attempts', { count: item.attempts })}</span>
                          {item.bestPointsDelta !== null ? <span>{t('journey.best')}: {item.bestPointsDelta > 0 ? '+' : ''}{item.bestPointsDelta}</span> : null}
                        </div>
                      ) : null}
                    </div>
                    <Button onClick={() => openStage(stage.id)} className="w-full rounded-xl">
                      {t('journey.start')}<ArrowRight className="ml-1.5 size-4" />
                    </Button>
                    {item?.completed ? (
                      <div className="flex gap-2">
                        {(['1', '2'] as const).map((value) => (
                          <Button key={value} variant="outline" size="sm" className="flex-1" onClick={() => openStage(stage.id, value)}>
                            {progress?.variations?.[`${stage.id}:${value}`]?.completed ? <CheckCircle2 className="size-3.5" /> : <Sparkles className="size-3.5" />}
                            {formatMessage(locale, 'play.variation', { number: value })}
                          </Button>
                        ))}
                      </div>
                    ) : <p className="text-xs text-muted-foreground">{t('play.variationLocked')}</p>}
                  </CardContent>
                </Card>
              );
            })}
          </section>
        ) : (
          <>
            <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gold/25 bg-card/70 p-4 sm:p-5">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-[0.16em] text-primary">{t(selectedStage.venueKey)}</p>
                <h2 className="mt-1 text-xl font-semibold">{t(selectedStage.titleKey)}</h2>
                {variation ? <p className="mt-2 font-semibold text-primary">{formatMessage(locale, 'play.variation', { number: variation })} · {t('play.variationHint')}</p> : null}
                <p className="mt-1 max-w-3xl text-sm leading-6 text-muted-foreground">{t(selectedStage.goalKey)}</p>
                <p className="mt-1.5 text-xs italic text-muted-foreground">{t(selectedStage.introKey)}</p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Button asChild variant="ghost" size="sm">
                  <Link to={`/characters/${selectedStage.characterId}`}>{t('journey.viewCharacterProfile')}</Link>
                </Button>
                <Button variant="outline" size="sm" onClick={() => openStage(null)}>{t('journey.chooseAnother')}</Button>
              </div>
            </section>

            {!variationUnlocked ? <Card><CardContent className="p-6"><p>{t('play.variationLocked')}</p><Button className="mt-3" onClick={() => openStage(selectedStage.id)}>{t('play.mainStage')}</Button></CardContent></Card> : null}
            {resumeInvalid ? <p role="status" className="text-sm text-muted-foreground">{t('resume.invalid')}</p> : null}
            {gameReady && !evaluation ? <LocalResumeNotice failed={resumeSaveFailed} onRetry={retryLocalSave} /> : null}
            {gameReady && !evaluation && resumePending ? (
              <Card><CardContent className="space-y-4 p-6">
                <h2 className="text-xl font-semibold">{t('resume.restored')}</h2>
                <p className="text-sm text-muted-foreground">{t('resume.restoredHint')}</p>
                <div className="flex flex-wrap gap-3">
                  <Button onClick={() => setResumePending(false)}>{t('play.continue')}</Button>
                  <Button variant="outline" onClick={retryRound}>{t('common.restart')}</Button>
                </div>
              </CardContent></Card>
            ) : null}
            {gameReady && !evaluation && !resumePending ? (
              <RiichiPracticeTable
                key={`${selectedStage.id}-${variation ?? 'main'}-${attemptKey}`}
                initialMatch={game.match}
                title={t(selectedStage.titleKey)}
                objective={t(selectedStage.goalKey)}
                onRoundEnd={handleRoundEnd}
                onMatchChange={savePosition}
                onExit={() => openStage(null)}
              />
            ) : null}

            {selectedStage && variationUnlocked && !gameReady && !loadFailed ? (
              <Card><CardContent className="flex min-h-72 items-center justify-center gap-3 text-sm text-muted-foreground"><RotateCcw className="size-4 animate-spin" />{t('journey.loading')}</CardContent></Card>
            ) : null}

            {submitting ? <p role="status" className="text-center text-sm text-muted-foreground">{t('journey.submitting')}</p> : null}

            {submitError && pendingInput ? (
              <Card className="border-destructive/30">
                <CardContent className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <p role="alert" className="text-sm text-destructive">{t('journey.submitError')}</p>
                  <Button variant="outline" size="sm" disabled={submitting} onClick={() => void saveAttempt(pendingInput)}>{t('storage.retry')}</Button>
                </CardContent>
              </Card>
            ) : null}

            {evaluation ? (
              <Card className="journey-result-card overflow-hidden border-gold/30">
                <CardHeader className={cn('border-b', evaluation.completed ? 'bg-emerald-500/8' : 'bg-muted/40')}>
                  <div className="flex items-center gap-3">
                    <div className={cn('flex size-11 items-center justify-center rounded-full', evaluation.completed ? 'bg-emerald-500/15 text-emerald-600' : 'bg-muted text-muted-foreground')}>
                      {evaluation.completed ? <CheckCircle2 className="size-6" /> : <Sparkles className="size-5" />}
                    </div>
                    <div>
                      <CardTitle>{t(evaluation.completed ? 'journey.completed' : 'journey.incomplete')}</CardTitle>
                      <p className="mt-1 text-sm text-muted-foreground">{t(evaluation.completed ? 'journey.successMessage' : 'journey.keepTrying')}</p>
                    </div>
                  </div>
                </CardHeader>
                <CardContent className="space-y-5 p-5 sm:p-6">
                  {!evaluation.completed && evaluation.failureReasonKey ? (
                    <p
                      role="status"
                      className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm leading-6 text-foreground"
                    >
                      {t(evaluation.failureReasonKey)}
                    </p>
                  ) : null}
                  <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                    <Metric label={t('journey.best')} value={`${(selectedStageProgress?.bestPointsDelta ?? evaluation.pointsDelta) > 0 ? '+' : ''}${selectedStageProgress?.bestPointsDelta ?? evaluation.pointsDelta}`} />
                    <Metric label={t('journey.roundDelta')} value={`${evaluation.pointsDelta > 0 ? '+' : ''}${evaluation.pointsDelta}`} />
                    <Metric label={t('journey.playerDiscards')} value={evaluation.playerDiscards} />
                    <Metric label={t('journey.openMelds')} value={evaluation.openMelds} />
                    <Metric label={t('journey.tenpai')} value={t(evaluation.reachedTenpai ? 'journey.tenpai.yes' : 'journey.tenpai.no')} />
                    {selectedStage.id === 'mio-defense' || selectedStage.id === 'yoru-reading' ? (
                      <Metric label={t('journey.survivedThreat')} value={t(evaluation.survivedThreat ? 'journey.survivedThreat.yes' : 'journey.survivedThreat.no')} />
                    ) : null}
                    {selectedStage.id === 'aya-riichi' ? (
                      <Metric label={t('journey.declaredRiichi')} value={t(evaluation.declaredRiichi ? 'journey.declaredRiichi.yes' : 'journey.declaredRiichi.no')} />
                    ) : null}
                    {selectedStage.id === 'mahiru-flush' && evaluation.suitFocusCount !== undefined ? (
                      <Metric label={t('journey.suitFocus')} value={evaluation.suitFocusCount} />
                    ) : null}
                  </dl>
                  <div className="flex flex-wrap gap-2">
                    <Button onClick={retryRound}><RotateCcw className="mr-1.5 size-4" />{t('journey.retry')}</Button>
                    {finishedMatch ? <Button variant="secondary" onClick={() => setReviewOpen(true)}>{t('play.journeyReview')}</Button> : null}
                    {evaluation.completed ? <Button variant="outline" onClick={() => openStage(selectedStage.id, variation === '1' ? '2' : '1')}><Sparkles className="mr-1.5 size-4" />{t('play.nextVariation')}</Button> : null}
                    {evaluation.completed && nextStage ? (
                      <Button variant="secondary" onClick={() => openStage(nextStage.id)}>
                        {formatMessage(locale, 'journey.nextStage', { title: t(nextStage.titleKey) })}
                        <ArrowRight className="ml-1.5 size-4" />
                      </Button>
                    ) : null}
                    <Button variant="outline" onClick={() => openStage(null)}>{t('journey.chooseAnother')}</Button>
                    <Button asChild variant="ghost">
                      <Link to={`/characters/${selectedStage.characterId}`}>{t('journey.viewCharacterProfile')}</Link>
                    </Button>
                  </div>
                </CardContent>
              </Card>
            ) : null}
            {reviewOpen && finishedMatch ? <MatchReviewDialog file={toReplayFile(finishedMatch)} practiceRound practiceStartIndex={getJourneyOpening(selectedStage.id, variation).prefixEventCount} onClose={() => setReviewOpen(false)} /> : null}

            {selectedStageProgress?.completed && !evaluation ? (
              <p className="text-center text-xs text-muted-foreground">{t('journey.completed')} · {selectedStageProgress.attempts}</p>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}

function Metric({ label, value }: { label: string; value: string | number }) {
  return <div className="rounded-xl border bg-muted/20 p-3"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="mt-1 text-lg font-semibold tabular-nums">{value}</dd></div>;
}
