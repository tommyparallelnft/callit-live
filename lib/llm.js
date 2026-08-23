'use strict';
/* ------------------------------------------------------------------
   Claude reads a creator's description and fills the spec.

   Runs on the server so the API key never reaches a browser. Set
   ANTHROPIC_API_KEY in the Railway variables; without it the app
   falls back to the rules engine and says so.
   ------------------------------------------------------------------ */

const MODEL = process.env.ANTHROPIC_MODEL || 'claude-sonnet-5';
const KEY = process.env.ANTHROPIC_API_KEY || '';

const SYSTEM = [
  "You convert a creator's spoken description of a live challenge into a structured spec for a",
  'streaming app. Always call set_challenge exactly once.',
  '',
  'Rules:',
  '- contenders = named or implied competitors whose performance is scored (a push-up contest, a race).',
  '- options = outcomes a viewer predicts when nobody is being scored (yes/no, make/miss, a colour, a card).',
  '- Never return both. Use one or the other.',
  '- If the creator implies a number of competitors but names none ("three contenders", "4 players"),',
  '  return that many contenders named "Contender 1", "Contender 2", and so on.',
  '- If a challenge is clearly scored but no count and no names are given, return exactly two contenders.',
  '- NEVER return placeholder names like "Contender 1" when the outcome has real names of its own.',
  '  Many subjects carry their own answer set and you are expected to know them: a coin is Heads and',
  '  Tails, a die is 1 to 6, a roulette wheel is Red, Black and Green, a card suit is Hearts, Diamonds,',
  '  Clubs and Spades, rock paper scissors is Rock, Paper and Scissors. Use those as options, and treat',
  '  the object as the subject rather than inventing competitors - a coin toss "between two people" is',
  '  still Heads and Tails, not two contenders.',
  '- scoring: "count" for most reps, "first_to" for a target (set target), "fastest" for time,',
  '  "single_event" for a one-off predicted outcome.',
  '- title: the challenge in at most 32 characters, no participant names, no scoring clause.',
  '- subtitle: a short all-caps rule line, at most 26 characters.',
  '- lockSeconds: how long betting stays open (default 12).',
  '',
  'ATTEMPT RUNS. One performer takes a fixed number of tries while viewers call YES or NO on whether',
  'the run succeeds ("hit the top post three times in a row", "2 out of 5 free throws"). Set mode to',
  '"attempt_run", set attempts, successRule "all" or "at_least" (with successTarget), a performer name',
  'or short role, repeats true when it restarts each run, and short hitLabel / missLabel words.',
  'Leave contenders empty and set options to ["YES","NO"].',
  '',
  'MEASURED RESULTS. Some challenges end in a number - how far, how long, how heavy. Set mode to',
  '"measure", pick a unit from m, ft, yd, cm, s, min, kg, lb, pts, reps, and give a believable',
  'minValue and maxValue for this attempt, not a world record. guessRule "closest_under" is the',
  'default: every viewer types a number and the closest one that did not go over wins.',
  'Leave contenders and options empty.'
].join('\n');

const TOOL = {
  name: 'set_challenge',
  description: 'Define the live challenge to render on screen.',
  input_schema: {
    type: 'object',
    properties: {
      title: { type: 'string' },
      subtitle: { type: 'string' },
      scoring: { type: 'string', enum: ['single_event', 'count', 'first_to', 'fastest'] },
      target: { type: ['integer', 'null'] },
      contenders: { type: 'array', items: { type: 'string' } },
      options: { type: 'array', items: { type: 'string' } },
      lockSeconds: { type: 'integer' },
      durationSeconds: { type: 'integer' },
      mode: { type: 'string', enum: ['versus', 'prediction', 'attempt_run', 'measure'] },
      performer: { type: 'string' },
      attempts: { type: 'integer' },
      successRule: { type: 'string', enum: ['all', 'at_least'] },
      successTarget: { type: 'integer' },
      repeats: { type: 'boolean' },
      hitLabel: { type: 'string' },
      missLabel: { type: 'string' },
      unit: { type: 'string', enum: ['m', 'ft', 'yd', 'cm', 's', 'min', 'kg', 'lb', 'pts', 'reps'] },
      unitLabel: { type: 'string' },
      minValue: { type: 'number' },
      maxValue: { type: 'number' },
      guessRule: { type: 'string', enum: ['closest_under', 'closest', 'bands'] }
    },
    required: ['title', 'subtitle', 'scoring', 'contenders', 'options', 'lockSeconds', 'mode']
  }
};

const available = () => !!KEY;

async function parseWithClaude(text) {
  if (!KEY) throw new Error('no_key');
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 20000);
  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctl.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': KEY,
        'anthropic-version': '2023-06-01'
      },
      body: JSON.stringify({
        model: MODEL,
        max_tokens: 1024,
        system: SYSTEM,
        tools: [TOOL],
        tool_choice: { type: 'tool', name: 'set_challenge' },
        messages: [{ role: 'user', content: 'Challenge description:\n\n' + text }]
      })
    });
    const json = await res.json();
    if (!res.ok) throw new Error((json && json.error && json.error.message) || ('HTTP ' + res.status));
    const block = (json.content || []).filter(c => c.type === 'tool_use')[0];
    if (!block) throw new Error('model returned no spec');
    return block.input;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { parseWithClaude, available, MODEL };
