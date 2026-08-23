'use strict';
/* ------------------------------------------------------------------
   Known outcome vocabulary.

   Some things carry their own answer set. A coin has two faces, a die
   has six, a roulette wheel has three colours. No amount of grammar
   parsing recovers those names - they have to be knowledge.

   This is the cheapest of the three layers that read a description:
     1. this lexicon      - instant, deterministic, no network
     2. the rules engine  - structure: who, how many, how it is scored
     3. the model         - phrasings nobody anticipated

   Adding a row here is how the system gets smarter at zero cost, and
   it is the table a real platform would grow from what creators
   actually run.
   ------------------------------------------------------------------ */

function numbers(n) {
  const out = [];
  for (let i = 1; i <= n; i++) out.push(String(i));
  return out;
}
/* evenly spaced hues so a long numeric set still reads as distinct chips */
function spread(n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push('hsl(' + Math.round((i * 360) / n) + ' 78% 62%)');
  return out;
}

const SETS = [
  {
    id: 'coin',
    match: /\b(coin[\s-]*(toss|flip|spin)|(toss|flip)(ing)?\s+(a|the)\s+coin|heads\s*(or|\/|vs\.?)\s*tails)\b/i,
    title: 'COIN TOSS', subtitle: 'HEADS OR TAILS',
    options: ['Heads', 'Tails'], colors: ['#DEF141', '#4AC8FF']
  },
  {
    id: 'rps',
    match: /\b(rock[\s,]*paper[\s,]*scissors|roshambo)\b/i,
    title: 'ROCK PAPER SCISSORS', subtitle: 'CALL THE THROW',
    options: ['Rock', 'Paper', 'Scissors'], colors: ['#FF7A2F', '#4AC8FF', '#B47CFF']
  },
  {
    id: 'roulette',
    match: /\broulette\b/i,
    title: 'ROULETTE', subtitle: 'RED, BLACK OR GREEN',
    options: ['Red', 'Black', 'Green'], colors: ['#FF4A5E', '#8E99A8', '#4ADE80']
  },
  {
    id: 'suit',
    match: /\b(which\s+)?suit\b|\b(hearts|spades|clubs|diamonds)\s*(or|\/)\s*(hearts|spades|clubs|diamonds)\b/i,
    title: 'NEXT SUIT', subtitle: 'CALL THE SUIT',
    options: ['Hearts', 'Diamonds', 'Clubs', 'Spades'],
    colors: ['#FF4A5E', '#FF7A2F', '#4AC8FF', '#B47CFF']
  },
  {
    id: 'card_colour',
    match: /\b(red\s*(or|\/)\s*black|black\s*(or|\/)\s*red)\b/i,
    title: 'RED OR BLACK', subtitle: 'CALL THE COLOUR',
    options: ['Red', 'Black'], colors: ['#FF4A5E', '#8E99A8']
  },
  {
    id: 'faction',
    match: /\b(faction|parallel)\b/i,
    title: 'NEXT CARD', subtitle: 'CALL THE FACTION',
    options: ['Augencore', 'Earthen', 'Kathari', 'Marcolian', 'The Shroud'],
    colors: ['#FF7A2F', '#5CE08A', '#4AC8FF', '#FF4A5E', '#B47CFF']
  },
  {
    id: 'd20',
    match: /\bd\s?20\b|\btwenty[\s-]?sided\b/i,
    title: 'D20 ROLL', subtitle: 'CALL THE NUMBER',
    options: numbers(20), colors: spread(20), multiPick: true
  },
  {
    id: 'd10',
    match: /\bd\s?10\b|\bten[\s-]?sided\b/i,
    title: 'D10 ROLL', subtitle: 'CALL THE NUMBER',
    options: numbers(10), colors: spread(10), multiPick: true
  },
  {
    id: 'die',
    match: /\b(dice|die|d\s?6)\s*(roll|throw)?\b|\broll\s+(a|the)\s+(dice|die)\b/i,
    title: 'DICE ROLL', subtitle: 'CALL THE NUMBER',
    options: numbers(6),
    colors: ['#FF7A2F', '#5CE08A', '#4AC8FF', '#FF4A5E', '#B47CFF', '#DEF141']
  },
  {
    id: 'traffic',
    match: /\btraffic\s*light|\bnext\s+light\b/i,
    title: 'NEXT LIGHT', subtitle: 'CALL THE COLOUR',
    options: ['Red', 'Amber', 'Green'], colors: ['#FF4A5E', '#FF7A2F', '#4ADE80']
  },
  {
    id: 'penalty',
    match: /\b(penalty|free\s*kick|spot\s*kick)\b.*\b(side|corner|way|direction)\b|\bwhich\s+(side|corner)\b/i,
    title: 'WHICH WAY', subtitle: 'CALL THE SIDE',
    options: ['Left', 'Middle', 'Right'], colors: ['#4AC8FF', '#DEF141', '#FF7A2F']
  }
];

/* the creator naming their own options always wins over the lexicon */
function hasExplicitOptions(text) {
  return /\b[\w'-]+\s*,\s*[\w'-]+\s*,?\s+or\s+[\w'-]+\b/i.test(text);
}

function matchOutcomes(text) {
  if (!text || hasExplicitOptions(text)) return null;
  for (const s of SETS) {
    if (s.match.test(text)) return s;
  }
  return null;
}

module.exports = { matchOutcomes, SETS };
