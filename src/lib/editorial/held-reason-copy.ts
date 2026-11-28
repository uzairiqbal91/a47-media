import { HELD_REASONS, type HeldReason } from './types'

/**
 * ENG-1005 — every held reason, said three ways, in ONE map.
 *
 * - `card`   — the Today card's sentence (`today-copy.ts`, `heldSentence`).
 * - `note`   — the notification clause after "<headline> — " (`sweep-copy.ts`, `heldLine`).
 * - `phrase` — the weekly report's clause after "2 pieces were held because "
 *              (`weekly-review-copy.ts`, `heldSentences`).
 *
 * Typed `Record<HeldReason, …>`: a code added to `HELD_REASONS` without its words here does not
 * compile. Before this map the three surfaces kept three hand-maintained lists of the same keys.
 *
 * No server-only imports — the Today card (a client component) reads this module.
 */
export interface HeldReasonCopy {
  card: string
  note: string
  phrase: string
}

export const HELD_REASON_COPY: Record<HeldReason, HeldReasonCopy> = {
  [HELD_REASONS.riskFlaggedOnSilence]: {
    card: 'Held because nobody answered and we flagged this one — it needs a person to say yes.',
    note: 'we flagged it as sensitive and nobody looked at the card, so it is waiting for you',
    phrase: 'nobody answered and we had flagged them',
  },
  // ENG-1070 — answered by the "trust this site?" buttons on the same card.
  [HELD_REASONS.outletTrustPending]: {
    card: 'Held until you say whether the website behind it can be trusted — answer below.',
    note: 'it rests on a website you have not yet said you trust',
    phrase: 'they rested on a website nobody had yet said was trustworthy',
  },
  // ENG-1072 — answered by Approve / Skip on the same card.
  [HELD_REASONS.refreshAwaitingApproval]: {
    card: 'New since your last card — it waits for you to approve it. Nothing is made until you do.',
    note: 'a refresh brought it in and it waits for you to approve it',
    phrase: 'a refresh brought them in and nobody had approved them yet',
  },
  // ENG-1007 — the routine is set to "don't post it" if nobody approves by the deadline.
  [HELD_REASONS.noApproval]: {
    card: 'Held because nobody approved it by the deadline, and this newsroom is set not to post without approval.',
    note: 'nobody approved it by the deadline, and this newsroom is set not to post without approval',
    phrase: 'nobody approved them by the deadline and this newsroom is set not to post without approval',
  },
  // ENG-1030 / ENG-1039 — answered by "Approve video" on the same card.
  [HELD_REASONS.videoNotWatched]: {
    card: 'Held until a person watches the finished video and approves it. Videos never post without that.',
    note: 'nobody has watched and approved the finished video yet',
    phrase: 'nobody had watched and approved the finished videos',
  },
  [HELD_REASONS.silenceCap]: {
    card: 'Held because it was over the number we may publish without anyone answering.',
    note: 'it is over the number of pieces that may go out without anyone confirming them',
    phrase: 'they were over the number we may publish without anyone answering',
  },
  [HELD_REASONS.videoBriefForHuman]: {
    card: 'This one needs a produced video, which is a person’s job. The brief is below.',
    note: 'it needs a produced video, which is a person’s job — the brief is on the card',
    phrase: 'they need a produced video, which is a person’s job',
  },
  [HELD_REASONS.noConnection]: {
    card: 'Made, but not posted: Instagram is not connected for this client yet.',
    note: 'the Instagram account is not connected yet, so there is nowhere to post it',
    phrase: 'the Instagram account is not connected yet',
  },
  [HELD_REASONS.complianceApprovalRequired]: {
    card: 'Made, but not posted: a regulated client’s piece needs an independent approver to sign it off first.',
    note: 'a regulated client’s piece needs an independent approver, and that has not happened yet',
    phrase: 'a regulated client’s piece needs an independent approver, and that had not happened',
  },
  [HELD_REASONS.publishingDisabled]: {
    card: 'Made, but not posted: publishing is switched off for this newsroom.',
    note: 'publishing is switched off for this newsroom, so it was made but not posted',
    phrase: 'publishing is switched off for this newsroom',
  },
  [HELD_REASONS.connectionAmbiguous]: {
    card: 'Made, but not posted: more than one Instagram account is connected, and we will not guess which one you meant.',
    note: 'more than one Instagram account is connected and we will not guess which one you meant',
    phrase: 'more than one Instagram account is connected and we will not guess which one you meant',
  },
  // ENG-615 — only an `html_fallback` slide. Every other slide check has its own line below (ENG-1005).
  // ENG-985 — that includes a slide whose painted picture looked like a fake photo, drawn text-only.
  [HELD_REASONS.templateFallbackNeedsReview]: {
    card: 'Made, but held for you: the image tool could not draw one slide properly, so we used your template for it. Have a look before it goes out.',
    note: 'the image tool could not draw one slide properly, so we used your template for it — have a look before it goes out',
    phrase: 'the image tool could not draw one slide properly, so we used your template and held it for a look',
  },
  [HELD_REASONS.textNearEdgeNeedsReview]: {
    card: 'Made, but held for you: the words on one slide sit too close to its edge. Have a look before it goes out.',
    note: 'the words on one slide sit too close to its edge — have a look before it goes out',
    phrase: 'the words on one slide sat too close to its edge',
  },
  [HELD_REASONS.paintedPersonNeedsReview]: {
    card: 'Made, but held for you: one slide shows a painted photo of a person with no real photo behind it. Have a look before it goes out.',
    note: 'one slide shows a painted photo of a person with no real photo behind it — have a look before it goes out',
    phrase: 'one slide showed a painted photo of a person with no real photo behind it',
  },
  [HELD_REASONS.editedPersonDrawn]: {
    card: 'Made, but held for you: an edit drew a person who could be taken for a real individual. Have a look before it goes out.',
    note: 'an edit drew a person who could be taken for a real individual — have a look before it goes out',
    phrase: 'an edit drew a person who could be taken for a real individual',
  },
  [HELD_REASONS.editedRealFaceChanged]: {
    card: 'Made, but held for you: an edit touched a person in a real photo. Check their face before it goes out.',
    note: 'an edit touched a person in a real photo — check their face before it goes out',
    phrase: 'an edit touched a person in a real photo',
  },
  [HELD_REASONS.editedPersonUnchecked]: {
    card: 'Made, but held for you: it was edited, and the edit could not be checked for a drawn person. Have a look before it goes out.',
    note: 'it was edited, and the edit could not be checked for a drawn person — have a look before it goes out',
    phrase: 'the edit could not be checked for a drawn person',
  },
  [HELD_REASONS.paintedArtworkLooksLikePhoto]: {
    card: 'Made, but held for you: one slide was meant to be painted artwork, but it looks like a real photograph. Have a look before it goes out.',
    note: 'one slide was meant to be painted artwork, but it looks like a real photograph — have a look before it goes out',
    phrase: 'one slide meant to be painted artwork looked like a real photograph',
  },
  [HELD_REASONS.paintedPictureUnchecked]: {
    card: 'Made, but held for you: one slide was repainted as an illustration, but its picture could not be checked for a real-photo look. Have a look before it goes out.',
    note: 'one slide was repainted as an illustration, but its picture could not be checked for a real-photo look — have a look before it goes out',
    phrase: 'one repainted slide\'s picture could not be checked for a real-photo look',
  },
  [HELD_REASONS.drawnInPhotoCarousel]: {
    card: 'Made, but held for you: one slide is a drawing in a carousel of photos. Retry it or approve it before it goes out.',
    note: 'one slide is a drawing in a carousel of photos — retry it or approve it before it goes out',
    phrase: 'one slide is a drawing in a carousel of photos',
  },
  [HELD_REASONS.coverWordsHardToRead]: {
    card: 'Made, but held for you: some words on the cover are hard to read against the picture behind them. Have a look before it goes out.',
    note: 'some words on the cover are hard to read against the picture behind them — have a look before it goes out',
    phrase: 'words on the cover were hard to read against the picture behind them',
  },
  [HELD_REASONS.slideWordsHardToRead]: {
    card: 'Made, but held for you: some words on one slide are hard to read against the picture behind them. Have a look before it goes out.',
    note: 'some words on one slide are hard to read against the picture behind them — have a look before it goes out',
    phrase: 'words on one slide were hard to read against the picture behind them',
  },
  [HELD_REASONS.logoOverWords]: {
    card: 'Made, but held for you: the logo covers some words on one slide, and we did not find a clear place to move it to. Have a look before it goes out.',
    note: 'the logo covers some words on one slide, and we did not find a clear place to move it to — have a look before it goes out',
    phrase: 'the logo covered words on one slide and no clear place was found for it',
  },
  [HELD_REASONS.logoOverProduct]: {
    card: 'Made, but held for you: the logo sits on your product on one slide, and we did not find a clear place to move it to. Have a look before it goes out.',
    note: 'the logo sits on your product on one slide, and we did not find a clear place to move it to — have a look before it goes out',
    phrase: 'the logo sat on the product on one slide and no clear place was found for it',
  },
  [HELD_REASONS.brandProductNotShown]: {
    card: 'Made, but held for you: one slide is about a product of yours that none of your saved product photos shows, so it shows no product. Add a photo of it in Brand Setup, or change the slide, before it goes out.',
    note: 'one slide is about a product none of your saved product photos shows, so it shows no product — add a photo of it in Brand Setup or change the slide before it goes out',
    phrase: 'a slide was about a product none of the saved product photos shows',
  },
  [HELD_REASONS.slideScriptNotDrawn]: {
    card: 'Made, but held for you: one slide has words in a script we can\'t draw properly. Retry that slide or change its words before it goes out.',
    note: 'one slide has words in a script we can\'t draw properly — retry that slide or change its words before it goes out',
    phrase: 'one slide had words in a script we could not draw properly',
  },
  [HELD_REASONS.secondaryLineShortened]: {
    card: 'Made, but held for you: a second line of text on one slide was too long for its space, so it ends with "…". Shorten its words before it goes out.',
    note: 'a second line of text on one slide was too long for its space and ends with "…" — shorten its words before it goes out',
    phrase: 'a second line of text on one slide was too long and was shortened',
  },
  [HELD_REASONS.coverHeadlineCut]: {
    card: 'Made, but held for you: the cover\'s headline was too long for its space even at the smallest readable size, so only part of it shows. Shorten the headline before it goes out.',
    note: 'the cover\'s headline was too long for its space even at the smallest readable size, so only part of it shows — shorten the headline before it goes out',
    phrase: 'the cover\'s headline was too long and only part of it shows',
  },
  [HELD_REASONS.sourceVideoFrameNeedsCheck]: {
    card: 'Made, but held for you: one slide shows a still from the video this piece was made from, and the person it names could not be confirmed in it. Check the photo before it goes out.',
    note: 'one slide\'s still from the video could not be confirmed to show the person it names — check the photo before it goes out',
    phrase: 'a still from the video could not be confirmed to show the person its slide names',
  },
  [HELD_REASONS.portraitNotEventPhoto]: {
    card: 'Made, but held for you: the photo on one slide is a portrait, not a photo of the event. Check it really is them, and that it suits the slide.',
    note: 'the photo on one slide is a portrait, not a photo of the event — check it really is them, and that it suits the slide',
    phrase: 'a slide\'s photo was a portrait, not a photo of the event',
  },
  [HELD_REASONS.shortNameNeedsCheck]: {
    card: 'Made, but held for you: the photo on one slide was found under a shorter form of the person\'s name. Check it really is them.',
    note: 'the photo on one slide was found under a shorter form of the person\'s name — check it really is them',
    phrase: 'a slide\'s photo was found under a shorter form of the person\'s name',
  },
  [HELD_REASONS.pagePortraitNeedsCheck]: {
    card: 'Made, but held for you: the photo on one slide is a portrait found by its page\'s caption, not confirmed from the photo itself. Check it really is them, and that it suits the slide.',
    note: 'the photo on one slide is a portrait found by its page\'s caption, not confirmed from the photo itself — check it really is them, and that it suits the slide',
    phrase: 'a slide\'s photo was a portrait found by its page\'s caption, not confirmed from the photo itself',
  },
  [HELD_REASONS.paintedPictureRepeated]: {
    card: 'Made, but held for you: two slides show the same picture. Have a look before it goes out.',
    note: 'two slides show the same picture — have a look before it goes out',
    phrase: 'two slides showed the same picture',
  },
  [HELD_REASONS.paintedWordsMismatch]: {
    card: 'Made, but held for you: the words painted on one slide do not match its copy. Have a look before it goes out.',
    note: 'the words painted on one slide do not match its copy — have a look before it goes out',
    phrase: 'the words painted on one slide did not match its copy',
  },
  [HELD_REASONS.textOnlySlideNeedsReview]: {
    card: 'Made, but held for you: one slide came out as text only, where your style shows a picture. Have a look before it goes out.',
    note: 'one slide came out as text only, where your style shows a picture — have a look before it goes out',
    phrase: 'one slide came out as text only where the style shows a picture',
  },
  [HELD_REASONS.wordCheckUnavailable]: {
    card: 'Made, but held for you: we could not check the words painted on one slide against its copy. Have a look before it goes out.',
    note: 'we could not check the words painted on one slide against its copy — have a look before it goes out',
    phrase: 'the words painted on one slide could not be checked against its copy',
  },
  [HELD_REASONS.paintedWordsCut]: {
    card: 'Made, but held for you: words painted on one slide run off its edge. Have a look before it goes out.',
    note: 'words painted on one slide run off its edge — have a look before it goes out',
    phrase: 'words painted on one slide ran off its edge',
  },
  [HELD_REASONS.ownCopyClaimsNeedReview]: {
    card: 'Made from your own copy, but held for you: some of its claims could not be backed by a source. Check the flagged slides and approve it.',
    note: 'it is your own copy and some of its claims could not be backed by a source — check them and approve it',
    phrase: 'they were your own copy with claims no source could back, so they waited for you to check them',
  },
  [HELD_REASONS.picturesPending]: {
    card: 'Made, but not posted: its pictures were still being made when its time came. Publish it once they are in.',
    note: 'its pictures were still being made when its time came — publish it once they are in',
    phrase: 'its pictures were still being made when its time came',
  },
  // ENG-987 — a figure the sources do not hold.
  [HELD_REASONS.inventedNumbers]: {
    card: 'Made, but held for you: a figure on it is not in its sources. Check the numbers before it goes out.',
    note: 'a figure on it is not in its sources, so it waits for you — check the numbers before it goes out',
    phrase: 'a figure on them was not in their sources, so they waited for a person to check it',
  },
  // ENG-989 — a client lesson still broken after the automatic rewrites.
  [HELD_REASONS.lessonReview]: {
    card: 'Made, but held for you: it breaks one of this client’s lessons and we could not fix it automatically. Have a look before it goes out.',
    note: 'it breaks one of this client’s lessons and we could not fix it automatically, so it waits for you — have a look before it goes out',
    phrase: 'they broke one of the client’s lessons and we could not fix them automatically, so they waited for a person',
  },
  // ENG-2344 — a blank nobody filled in is still in the caption.
  [HELD_REASONS.captionHasBlank]: {
    card: 'Made, but not posted: its caption still has a blank to fill in. Finish the caption, then publish it.',
    note: 'its caption still has a blank to fill in — finish the caption, then publish it',
    phrase: 'their captions still had a blank to fill in, so they waited for a person',
  },
  // ENG-991 — the scheduled run found nothing new in its window and made no piece.
  [HELD_REASONS.nothingNew]: {
    card: 'Nothing new today: nothing on this story was published in the time window, so we made no piece rather than use older news.',
    note: 'nothing on it was published in the time window, so no piece was made rather than use older news',
    phrase: 'nothing new on them had been published in the time window, so we made no piece rather than use older news',
  },
  [HELD_REASONS.checksNeedReview]: {
    card: 'Made, but held for you: our checks flagged it, so it was not approved automatically. Have a look before it goes out.',
    note: 'our checks flagged it, so it was not approved automatically — have a look before it goes out',
    phrase: 'our checks flagged them, so they waited for a person instead of being approved automatically',
  },
  // ENG-1144 — released by the sweep itself once usage is back; closed if its slot passes first.
  [HELD_REASONS.clientOutOfUsage]: {
    card: 'Waiting: the weekly usage is used up. It will be made as soon as usage is back (the weekly reset or extra usage). If its time passes first, it is skipped.',
    note: 'the weekly usage is used up, so it waits until usage is back',
    phrase: 'the weekly usage was used up',
  },
  // ENG-1292 — never re-dispatched by the sweep; the team resolves the stuck agent task.
  [HELD_REASONS.agentTaskNeedsAttention]: {
    card: 'Held: making this piece could not start, and our team has been alerted to look at it. It will not go out until then.',
    note: 'making it could not start, so it waits for our team',
    phrase: 'making them could not start, so they waited for our team',
  },
  // ENG-1862 — answered by "Looks right — post it" on the same card, or Approve in the Library.
  [HELD_REASONS.approvalTakenBack]: {
    card: 'Its approval was taken back, so it waits for you. Look at it, then post it or drop it.',
    note: 'its approval was taken back, so it waits for a person to approve it again',
    phrase: 'their approval was taken back and nobody had approved them again',
  },
}

/**
 * The words for a stored `held_reason`, or undefined for a code this build does not know (an old
 * row, or a newer deploy's code). Own keys only — `'toString' in obj` is true for every object.
 */
export function heldReasonCopy(reason: string | null | undefined): HeldReasonCopy | undefined {
  if (!reason || !Object.prototype.hasOwnProperty.call(HELD_REASON_COPY, reason)) return undefined
  return HELD_REASON_COPY[reason as HeldReason]
}
