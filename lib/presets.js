'use strict';
/* ------------------------------------------------------------------
   Formats creators run over and over. Tapping one skips the parser
   and the model entirely - the spec is already known.
   ------------------------------------------------------------------ */

const PRESETS = [
  {
    id: 'card_flip',
    name: 'Card flip',
    blurb: 'Which faction comes out of the pack',
    icon: '🃏',
    raw: {
      title: 'NEXT CARD',
      subtitle: 'CALL THE FACTION',
      scoring: 'single_event',
      options: ['Augencore', 'Earthen', 'Kathari', 'Marcolian', 'The Shroud'],
      optionColors: ['#FF7A2F', '#5CE08A', '#4AC8FF', '#FF4A5E', '#B47CFF'],
      contenders: [],
      lockSeconds: 12
    }
  },
  {
    id: 'coin_flip',
    name: 'Coin flip',
    blurb: 'Heads or tails, as simple as it gets',
    icon: '🪙',
    raw: {
      title: 'COIN FLIP', subtitle: 'HEADS OR TAILS', scoring: 'single_event',
      options: ['Heads', 'Tails'], contenders: [], lockSeconds: 8
    }
  },
  {
    id: 'make_miss',
    name: 'Make or miss',
    blurb: 'One attempt, does it go in',
    icon: '🏀',
    raw: {
      title: 'THIS SHOT', subtitle: 'MAKE OR MISS', scoring: 'single_event',
      options: ['Make', 'Miss'], contenders: [], lockSeconds: 8
    }
  },
  {
    id: 'reps',
    name: 'Rep showdown',
    blurb: 'Three people, most reps wins',
    icon: '💪',
    raw: {
      title: 'PUSH-UP SHOWDOWN', subtitle: 'MOST REPS WINS', scoring: 'count',
      contenders: ['Joe', 'Terry', 'Milo'], options: [],
      lockSeconds: 10, durationSeconds: 45
    }
  },
  {
    id: 'streak',
    name: 'Streak run',
    blurb: 'Three tries in a row, yes or no',
    icon: '🎯',
    raw: {
      title: 'TOP POST STREAK', subtitle: 'ALL 3 MUST HIT',
      mode: 'attempt_run', performer: 'Player', attempts: 3,
      successRule: 'all', repeats: true, hitLabel: 'HIT', missLabel: 'MISS',
      contenders: [], options: [], lockSeconds: 10
    }
  },
  {
    id: 'distance',
    name: 'Guess the number',
    blurb: 'Closest without going over',
    icon: '📏',
    raw: {
      title: 'HOW FAR', subtitle: 'CLOSEST WITHOUT GOING OVER',
      mode: 'measure', unit: 'm', unitLabel: 'metres',
      minValue: 0, maxValue: 60, guessRule: 'closest_under',
      contenders: [], options: [], lockSeconds: 15
    }
  }
];

module.exports = { PRESETS };
