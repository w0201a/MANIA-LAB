// Skip policy aligned with ppy/osu master 77df204: DrawableRuleset starts gameplay
// 2000ms before the first object; MasterGameplayClockContainer leaves another
// 1000ms when skipping. Outro Skip is available after all judgements complete.
(() => {
 'use strict';
 const GAMEPLAY_PREEMPT=2000, MINIMUM_SKIP_TIME=1000;
 const INTRO_LEAD_TIME=GAMEPLAY_PREEMPT+MINIMUM_SKIP_TIME;
 const INTRO_MINIMUM_SILENCE=INTRO_LEAD_TIME;
 function introTarget(firstNoteTime){return Number.isFinite(firstNoteTime)?firstNoteTime-INTRO_LEAD_TIME:null;}
 function shouldAutoSkipIntro(o){const target=introTarget(o.firstNoteTime);return !!(!o.replayMode&&(o.autoIntroEnabled||(o.autoPlay&&o.autoSkipEnabled))&&target!==null&&target>(o.currentTime??0));}
 function shouldShowIntro(o){const target=introTarget(o.firstNoteTime);return !!(!o.replayMode&&o.skipEnabled&&target!==null&&o.currentTime<target);}
 function chartComplete(o){return o.noteCount>0&&o.judgedCount>=o.totalScoringParts&&o.activeHolds===0&&o.pendingHoldTails===0;}
 function shouldShowTail(o){return !!(!o.replayMode&&o.skipEnabled&&chartComplete(o));}
 function shouldTrimAutoTail(o){return !!(!o.replayMode&&o.autoPlay&&(o.autoTailEnabled??o.autoSkipEnabled));}
 function playbackEndTime(o){const trim=shouldTrimAutoTail(o);return (trim?o.lastObjectTime:Math.max(o.lastObjectTime,o.storyboardEndTime??o.audioEndTime??0))+(trim?Math.max(120,o.missWindow):800);}
 window.ManiaSkipRules=Object.freeze({GAMEPLAY_PREEMPT,MINIMUM_SKIP_TIME,INTRO_LEAD_TIME,INTRO_MINIMUM_SILENCE,introTarget,shouldAutoSkipIntro,shouldShowIntro,chartComplete,shouldShowTail,shouldTrimAutoTail,playbackEndTime});
})();
