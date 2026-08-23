'use strict';
/* ------------------------------------------------------------------
   Challenge spec engine.

   A plain-language description becomes a validated spec object that
   both screens render from. Layout is always DERIVED from the data,
   never trusted from a field, so a model that returns a contradictory
   layout cannot break the UI.
   ------------------------------------------------------------------ */

var PALETTE = ['--c1', '--c2', '--c3', '--c4', '--gold', '--good'];
var matchOutcomes = require('./outcomes').matchOutcomes;

var NUMWORD={zero:0,one:1,two:2,three:3,four:4,five:5,six:6,seven:7,eight:8,nine:9,ten:10,
  eleven:11,twelve:12,fifteen:15,twenty:20,thirty:30,forty:40,fifty:50,sixty:60,ninety:90};

var BINARY=[
  {k:/\b(make|makes|made)\s*(or|\/)\s*(miss|misses)\b/i, a:'MAKE', b:'MISS'},
  {k:/\b(hit|hits)\s*(or|\/)\s*(miss|misses)\b/i,        a:'HIT',  b:'MISS'},
  {k:/\b(yes)\s*(or|\/)\s*(no)\b/i,                      a:'YES',  b:'NO'},
  {k:/\b(win|wins)\s*(or|\/)\s*(lose|loses|lost)\b/i,    a:'WIN',  b:'LOSE'},
  {k:/\b(over)\s*(or|\/)\s*(under)\b/i,                  a:'OVER', b:'UNDER'},
  {k:/\b(heads)\s*(or|\/)\s*(tails)\b/i,                 a:'HEADS',b:'TAILS'},
  {k:/\b(left)\s*(or|\/)\s*(right)\b/i,                  a:'LEFT', b:'RIGHT'},
  {k:/\b(true)\s*(or|\/)\s*(false)\b/i,                  a:'TRUE', b:'FALSE'}
];

var STOP=new Set(['the','and','or','a','an','in','on','at','of','to','for','is','it','who','which',
  'what','next','first','last','most','best','all','no','yes','starts','locks','challenge','contest',
  'push','pushup','pushups','reps','seconds','second','wins','win','loses','vs','versus','from','this',
  'that','will','can','make','miss','shot','game','round','points','count','time','fastest','than']);

function num(tok){
  if(tok==null) return null;
  var t=String(tok).trim().toLowerCase();
  if(/^\d+$/.test(t)) return parseInt(t,10);
  return NUMWORD.hasOwnProperty(t)?NUMWORD[t]:null;
}
function titleCase(s){return s.replace(/\w\S*/g,function(w){return w.charAt(0).toUpperCase()+w.slice(1).toLowerCase();});}

/* find "Joe, Terry and Milo" / "Ana vs Bea" -> ["Joe","Terry","Milo"] */
function findNamedList(text){
  var re=/\b[A-Z][a-zA-Z'-]{1,14}(?:\s*(?:,|\bvs\.?\b|\bversus\b)\s*[A-Z][a-zA-Z'-]{1,14})*\s*(?:,\s*)?(?:\band\b|&|\bvs\.?\b|\bversus\b)\s+[A-Z][a-zA-Z'-]{1,14}\b/g;
  var m,best=null;
  while((m=re.exec(text))!==null){ if(!best||m[0].length>best.length) best=m[0]; }
  if(!best) return null;
  var parts=best.split(/\s*,\s*|\s+and\s+|\s*&\s*|\s+vs\.?\s+|\s+versus\s+/i)
    .map(function(s){return s.trim();})
    .filter(function(s){return s && !STOP.has(s.toLowerCase());});
  return parts.length>=2?{names:parts,span:best}:null;
}

/* find "blue, white or black" / "door 1, 2 or 3" -> options */
function findOrList(text){
  var re=/\b([A-Za-z0-9][\w'-]*(?:\s+\d+)?(?:\s*,\s*[A-Za-z0-9][\w'-]*(?:\s+\d+)?)+\s*,?\s+or\s+[A-Za-z0-9][\w'-]*(?:\s+\d+)?)\b/i;
  var m=re.exec(text);
  if(!m) return null;
  var parts=m[1].split(/\s*,\s*|\s+or\s+/i).map(function(s){return s.trim();}).filter(Boolean);
  return parts.length>=2?parts:null;
}

var PALETTE=['--c1','--c2','--c3','--c4','--gold','--good'];

/* ---------- normalize: any loose object -> a safe, complete spec ---------- */
var LAYOUTS=['binary','multi_choice','head_to_head','multi_contender','race','attempt_run','measure'];
var SCORINGS=['single_event','count','first_to','fastest','attempt_run','measure'];

function clampInt(v,lo,hi,dflt){
  var n=parseInt(v,10);
  if(isNaN(n)) return dflt;
  return Math.max(lo,Math.min(hi,n));
}
function cleanList(arr,max){
  if(!Array.isArray(arr)) return [];
  var seen={}, out=[];
  for(var i=0;i<arr.length && out.length<max;i++){
    var v=arr[i];
    if(v && typeof v==='object') v=v.name||v.label||'';
    v=String(v==null?'':v).trim().replace(/\s+/g,' ').slice(0,18);
    if(!v) continue;
    var k=v.toLowerCase();
    if(seen[k]) continue;
    seen[k]=1; out.push(v);
  }
  return out;
}
function genericNames(n){
  var out=[];
  for(var i=1;i<=n;i++) out.push('Contender '+i);
  return out;
}

function normalizeSpec(raw,sourceText,origin){
  raw=raw||{};
  var contenders=cleanList(raw.contenders,6);
  /* a d20 is a legitimate outcome set - only people are capped at six */
  var options=cleanList(raw.options,20);

  var scoring = SCORINGS.indexOf(raw.scoring)>-1 ? raw.scoring : 'single_event';
  var target  = raw.target==null ? null : clampInt(raw.target,1,999,null);
  if(scoring==='first_to' && target==null) target=10;
  if(scoring!=='first_to') target=null;

  /* a contest needs contenders; if the model named none, invent them */
  var wantsContenders = !isMeasure && (scoring==='count'||scoring==='first_to'||scoring==='fastest'||
                        raw.layout==='multi_contender'||raw.layout==='head_to_head'||raw.layout==='race');
  if(wantsContenders && contenders.length<2 && options.length<2){
    var n=clampInt(raw.contenderCount,2,6,2);
    contenders=genericNames(n);
  }
  if(wantsContenders && contenders.length===1) contenders=contenders.concat(genericNames(2).slice(1));
  if(!isMeasure && !wantsContenders && contenders.length<2 && options.length<2) options=['YES','NO'];

  /* a measured result: the outcome is a number, viewers pick the band it lands in */
  var UNITS={
    m:{label:'metres',max:80,step:0.5,dec:1}, ft:{label:'feet',max:260,step:1,dec:0},
    yd:{label:'yards',max:90,step:1,dec:0},   cm:{label:'cm',max:300,step:1,dec:0},
    s:{label:'seconds',max:180,step:0.1,dec:1}, min:{label:'minutes',max:60,step:0.5,dec:1},
    kg:{label:'kg',max:220,step:2.5,dec:1},   lb:{label:'lb',max:480,step:5,dec:0},
    pts:{label:'points',max:100,step:1,dec:0},reps:{label:'reps',max:150,step:1,dec:0}
  };
  var isMeasure = raw.mode==='measure' || (!!raw.unit && UNITS[raw.unit]);
  var unit='', unitLabel='', minValue=0, maxValue=0, step=1, decimals=0, bands=[], line=null, guessRule='';
  if(isMeasure){
    unit = UNITS[raw.unit] ? raw.unit : 'm';
    var u=UNITS[unit];
    unitLabel = String(raw.unitLabel||u.label).slice(0,12);
    minValue = raw.minValue!=null ? Math.max(0,Number(raw.minValue)||0) : 0;
    maxValue = raw.maxValue!=null ? Number(raw.maxValue) : u.max;
    if(!(maxValue>minValue)) maxValue=minValue+u.max;
    step = Number(raw.step)>0 ? Number(raw.step) : u.step;
    decimals = u.dec;

    line = raw.line!=null && !isNaN(Number(raw.line)) ? Number(raw.line) : null;
    /* default rule: everyone types a number, closest without going over takes it */
    guessRule = line!=null ? 'over_under'
              : (raw.guessRule==='bands' ? 'bands'
              : (raw.guessRule==='closest' ? 'closest' : 'closest_under'));
    if(line!=null){
      bands=[{label:'OVER '+line+unit, min:line, max:null},
             {label:'UNDER '+line+unit, min:null, max:line}];
    } else if(guessRule!=='bands'){
      bands=[];
    } else if(Array.isArray(raw.bands) && raw.bands.length>=2){
      bands=raw.bands.slice(0,4).map(function(b){
        return {label:String(b.label||'').slice(0,14),
                min:(b.min==null?null:Number(b.min)),
                max:(b.max==null?null:Number(b.max))};
      }).filter(function(b){return b.label;});
    }
    if(bands.length<2 && guessRule==='bands'){
      var span=maxValue-minValue, q=span/4, r=function(v){return Math.round(v/step)*step;};
      var a=r(minValue+q), b2=r(minValue+2*q), c=r(minValue+3*q);
      bands=[{label:'UNDER '+a+unit,min:null,max:a},
             {label:a+'-'+b2+unit,min:a,max:b2},
             {label:b2+'-'+c+unit,min:b2,max:c},
             {label:c+unit+'+',min:c,max:null}];
    }
    contenders=[];
    options=bands.map(function(b){return b.label;});
    scoring='measure';
  }

  /* an attempt run: one performer, N tries, viewers call whether the run succeeds */
  var attempts = raw.attempts ? clampInt(raw.attempts,2,10,3) : 0;
  var isRun = !isMeasure && attempts>0 && (raw.mode==='attempt_run' || raw.successRule || raw.performer);
  var performer='', successRule='all', successTarget=attempts, repeats=false, hitLabel='HIT', missLabel='MISS';
  if(isRun){
    contenders=[];
    options=['YES','NO'];
    scoring='attempt_run';
    performer=String(raw.performer||'Performer').trim().replace(/\s+/g,' ').slice(0,18) || 'Performer';
    successRule = (raw.successRule==='at_least') ? 'at_least' : 'all';
    successTarget = successRule==='all' ? attempts : clampInt(raw.successTarget,1,attempts,attempts);
    repeats = raw.repeats!==false;
    hitLabel=String(raw.hitLabel||'HIT').toUpperCase().slice(0,10);
    missLabel=String(raw.missLabel||'MISS').toUpperCase().slice(0,10);
  }

  /* layout is DERIVED from what actually exists, so it can never disagree with the data */
  var layout;
  if(isMeasure){
    layout='measure';
  } else if(isRun){
    layout='attempt_run';
  } else if(contenders.length>=2){
    layout = scoring==='first_to' ? 'race' : (contenders.length===2?'head_to_head':'multi_contender');
  } else {
    layout = options.length===2 ? 'binary' : 'multi_choice';
  }
  if(!isRun && !isMeasure && LAYOUTS.indexOf(raw.layout)>-1 && raw.layout===layout) layout=raw.layout;

  if(!isRun && !isMeasure && contenders.length>=2 && scoring==='single_event') scoring='count';

  /* 0 / null / undefined all mean "not specified" - never clamp them up into a real value */
  /* may a viewer back more than one outcome, at a dollar each? */
  var pickLayout = layout==='binary'||layout==='multi_choice'||layout==='head_to_head'||
                   layout==='multi_contender'||layout==='race';
  var multiPick = pickLayout && raw.multiPick===true;
  var poolSize = (contenders.length?contenders.length:options.length);
  var maxPicks = multiPick
    ? (raw.maxPicks ? clampInt(raw.maxPicks,1,poolSize,poolSize) : poolSize)
    : 1;

  var lockSeconds = raw.lockSeconds ? clampInt(raw.lockSeconds,2,60,5) : 5;
  var defDuration = layout==='measure' ? 8
                  : layout==='attempt_run' ? attempts*3
                  : (layout==='binary'||layout==='multi_choice') ? 6
                  : (scoring==='first_to'?30:20);
  var durationSeconds = raw.durationSeconds ? clampInt(raw.durationSeconds,3,300,defDuration) : defDuration;

  var title=String(raw.title||'Challenge').trim().replace(/\s+/g,' ');
  if(title.length>32) title=title.slice(0,32).replace(/\s+\S*$/,'');
  title=title.toUpperCase();

  var subtitle=raw.subtitle && String(raw.subtitle).trim();
  if(!subtitle){
    if(layout==='measure'){
      var NOUN={m:'DISTANCE',ft:'DISTANCE',yd:'DISTANCE',cm:'HEIGHT',s:'TIME',min:'TIME',
                kg:'WEIGHT',lb:'WEIGHT',pts:'SCORE',reps:'COUNT'};
      subtitle = line!=null ? ('OVER OR UNDER '+line+unit)
               : guessRule==='bands' ? ('CALL THE '+(NOUN[unit]||'RESULT'))
               : 'CLOSEST WITHOUT GOING OVER';
    }
    else if(layout==='attempt_run') subtitle = successRule==='all'
        ? ('ALL '+attempts+' MUST '+hitLabel)
        : (successTarget+' OF '+attempts+' TO WIN');
    else if(scoring==='first_to') subtitle='FIRST TO '+target;
    /* only mention a clock the creator actually asked for - the default is not a rule */
    else if(scoring==='count') subtitle=raw.durationSeconds?('MOST IN '+durationSeconds+'S'):'MOST WINS';
    else if(scoring==='fastest') subtitle='FASTEST TIME';
    else subtitle='CALL THE OUTCOME';
  }
  subtitle=String(subtitle).toUpperCase().slice(0,26);

  return {
    title:title, subtitle:subtitle, layout:layout, scoring:scoring, target:target,
    lockSeconds:lockSeconds, durationSeconds:durationSeconds,
    contenders:contenders.map(function(n,i){return {id:'p'+i,name:n,color:PALETTE[i%PALETTE.length]};}),
    options:options.map(function(o,i){
      /* a preset may carry its own brand colours; otherwise fall back to the palette */
      var col = (Array.isArray(raw.optionColors) && raw.optionColors[i]) ? raw.optionColors[i]
              : layout==='attempt_run' ? (i===0?'--good':'--bad')
              : PALETTE[i%PALETTE.length];
      return {id:'o'+i,label:String(o).toUpperCase(),color:col};
    }),
    attempts:attempts, performer:performer, successRule:successRule, successTarget:successTarget,
    repeats:repeats, hitLabel:hitLabel, missLabel:missLabel,
    multiPick:multiPick, maxPicks:maxPicks,
    unit:unit, unitLabel:unitLabel, minValue:minValue, maxValue:maxValue, step:step,
    decimals:decimals, bands:bands, line:line, guessRule:guessRule,
    source:sourceText||'', origin:origin||'rules'
  };
}

/* ---------- brain A: local rules ---------- */
function rulesParse(raw){
  var text=(raw||'').trim();
  if(!text) return null;
  var out={ contenders:[], options:[], lockSeconds:5, durationSeconds:0, target:null, scoring:'single_event' };

  var mLock=/\b(?:locks?|lock in|starts?|closing|closes)\s+(?:in\s+)?(\w+)\s*(?:second|sec|s)?\b/i.exec(text);
  if(mLock && num(mLock[1])!=null) out.lockSeconds=num(mLock[1]);

  var mFirst=/\bfirst\s+to\s+(\w+)\b/i.exec(text);
  var scrubbed=text;
  if(mFirst && num(mFirst[1])!=null){ out.scoring='first_to'; out.target=num(mFirst[1]); scrubbed=text.replace(mFirst[0],' '); }
  else if(/\b(most|highest|max)\b/i.test(text) || /\bhighest count\b/i.test(text)) out.scoring='count';
  else if(/\b(fastest|quickest|shortest time|best time|longest)\b/i.test(text)) out.scoring='fastest';

  var mDur=/\b(?:in|for|within)\s+(\w+)\s*(?:seconds|second|secs|sec)\b/i.exec(text);
  if(mDur && num(mDur[1])!=null) out.durationSeconds=num(mDur[1]);
  var mMin=/\b(\w+)\s*(?:minute|minutes|min)\b/i.exec(text);
  if(mMin && num(mMin[1])!=null) out.durationSeconds=num(mMin[1])*60;

  if(/\b(more\s+than\s+one|multiple|several|as\s+many\s+as|any\s+number\s+of|pick\s+more|back\s+more)\b/i.test(text))
    out.multiPick=true;
  var mMax2=/\b(?:up\s+to|max(?:imum)?(?:\s+of)?)\s*(\d+|two|three|four|five|six)\s*(?:picks?|options?|numbers?|choices?|bets?)\b/i.exec(text);
  if(mMax2 && num(mMax2[1])!=null){ out.multiPick=true; out.maxPicks=num(mMax2[1]); }

  var bin=null;
  for(var i=0;i<BINARY.length;i++){ if(BINARY[i].k.test(text)){ bin=BINARY[i]; break; } }
  if(!bin && /^\s*(will|does|is|can|are|did)\b/i.test(text) && !/\bor\b/i.test(text.toLowerCase())) bin={a:'YES',b:'NO'};

  var found=findNamedList(text);
  var names=found?found.names:null;
  var opts=findOrList(text);

  /* does the subject carry its own answer set? a coin has faces, a die has numbers */
  var known = matchOutcomes(text);
  if(known){
    out.options=known.options.slice();
    out.optionColors=known.colors.slice();
    out.title=known.title;
    out.subtitle=known.subtitle;
    out.scoring='single_event';
    if(known.multiPick) out.multiPick=true;
    if(/\b(more\s+than\s+one|multiple|several|as\s+many\s+as|pick\s+more|back\s+more)\b/i.test(text)) out.multiPick=true;
    var mMaxK=/\b(?:up\s+to|max(?:imum)?(?:\s+of)?)\s*(\d+|two|three|four|five|six)\s*(?:picks?|options?|numbers?|choices?|bets?|\w+s)\b/i.exec(text);
    if(mMaxK && num(mMaxK[1])!=null){ out.multiPick=true; out.maxPicks=num(mMaxK[1]); }
    var mLockK=/\b(?:locks?|lock in|starts?|closing|closes)\s+(?:in\s+)?(\w+)\s*(?:second|sec|s)?\b/i.exec(text);
    if(mLockK && num(mLockK[1])!=null) out.lockSeconds=num(mLockK[1]);
    return normalizeSpec(out,text,'known');
  }

  /* a measured outcome: how far / how long / how heavy / how high */
  var UNIT_HINTS=[
    {u:'m',  re:/\b(met(?:re|er)s?|\bm\b)\b/i},
    {u:'ft', re:/\b(feet|foot|ft)\b/i},
    {u:'yd', re:/\b(yards?|yds?)\b/i},
    {u:'cm', re:/\b(centimet(?:re|er)s?|cm)\b/i},
    {u:'s',  re:/\b(seconds?|secs?)\b/i},
    {u:'min',re:/\b(minutes?|mins?)\b/i},
    {u:'kg', re:/\b(kilos?|kilograms?|kg)\b/i},
    {u:'lb', re:/\b(pounds?|lbs?)\b/i},
    {u:'pts',re:/\b(points?|score)\b/i}
  ];
  var MEASURE_VERBS=/\b(how\s+(?:far|long|high|heavy|fast|many|much)|distance|throws?\s+(?:it|the)|farthest|furthest|longest\s+throw|how\s+deep)\b/i;
  var mUnit=null, ui;
  for(ui=0;ui<UNIT_HINTS.length;ui++){ if(UNIT_HINTS[ui].re.test(text)){ mUnit=UNIT_HINTS[ui].u; break; } }
  var wantsMeasure = MEASURE_VERBS.test(text) ||
    (mUnit && /\b(guess|call|predict|bet|estimate|over|under|closest)\b/i.test(text));
  if(wantsMeasure){
    out.mode='measure';
    if(!mUnit){
      if(/\b(how\s+long|hold|plank|time)\b/i.test(text)) mUnit='s';
      else if(/\b(how\s+heavy|lift|deadlift|bench)\b/i.test(text)) mUnit='kg';
      else mUnit='m';
    }
    out.unit=mUnit;
    var mLine=/\b(?:over|under|above|below|more\s+than|less\s+than)\s+(\d+(?:\.\d+)?)\b/i.exec(text);
    if(mLine) out.line=parseFloat(mLine[1]);
    var mMax=/\b(?:up\s+to|max(?:imum)?(?:\s+of)?)\s*(\d+(?:\.\d+)?)\b/i.exec(text);
    if(mMax) out.maxValue=parseFloat(mMax[1]);
    out.scoring='measure';
  }

  /* an attempt run: "three times in a row", "resets every 3 shots", "2 out of 5" */
  var mRow=/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:[\w-]+\s+){0,3}?in\s+a\s+row\b/i.exec(text);
  var mReset=/\bresets?\s+(?:every|after)\s+(\d+|two|three|four|five|six|seven|eight|nine|ten)\s*(?:shots|attempts|tries|kicks|throws|rounds)?\b/i.exec(text);
  var mOutOf=/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+out\s+of\s+(\d+|two|three|four|five|six|seven|eight|nine|ten)\b/i.exec(text);
  var mTries=/\b(\d+|two|three|four|five|six|seven|eight|nine|ten)\s+(?:shots|attempts|tries|kicks|throws|swings|pitches)\b/i.exec(text);

  if(out.mode==='measure'){ /* skip attempt-run detection */ }
  else if(mOutOf && num(mOutOf[1])!=null && num(mOutOf[2])!=null){
    out.attempts=num(mOutOf[2]); out.successTarget=num(mOutOf[1]); out.successRule='at_least'; out.mode='attempt_run';
  } else if(mRow && num(mRow[1])!=null){
    out.attempts=num(mRow[1]); out.successRule='all'; out.mode='attempt_run';
  } else if(mReset && num(mReset[1])!=null){
    out.attempts=num(mReset[1]); out.successRule='all'; out.mode='attempt_run';
  } else if(mTries && num(mTries[1])!=null && /\b(yes\s*(?:or|\/)\s*no|can\s+(?:he|she|they|it)|will\s+(?:he|she|they|it))\b/i.test(text)){
    out.attempts=num(mTries[1]); out.successRule='all'; out.mode='attempt_run';
  }
  if(out.mode==='attempt_run'){
    if(mReset && num(mReset[1])!=null) out.attempts=num(mReset[1]);
    out.repeats = !!mReset || /\brepeats?\b|\bloops?\b|\bagain\b/i.test(text);
    var mWho=/\b(?:a|the|this\s+)?\s*((?:\w+\s+)?(?:player|shooter|kicker|striker|golfer|athlete|kid|guy|girl|woman|man|dancer|juggler|bowler|pitcher))\b/i.exec(text);
    var mSolo=/\b([A-Z][a-z]{2,14})\b(?=\s+(?:needs?|has|must|will|tries|shoots|throws|is\s+going))/.exec(text);
    out.performer = mSolo ? mSolo[1] : (mWho ? titleCase(mWho[1]) : 'Performer');
    var mHit=/\bhit\s+the\s+([\w\s]{2,18}?)(?=\s+\d|\s+(?:three|two|four|five)|[.,]|$)/i.exec(text);
    if(mHit){ out.hitLabel='HIT'; out.missLabel='MISS'; }
    out.scoring='attempt_run';
  }

  /* an implied headcount with no names - "three contenders", "4 players", "3-way" */
  var mCount=/\b(\d+|two|three|four|five|six)[\s-]*(?:way\b|contenders?\b|players?\b|people\b|competitors?\b|guys\b|teams?\b|entrants?\b|of\s+us\b)/i.exec(scrubbed);
  var impliedCount=mCount?num(mCount[1]):null;

  if(out.mode==='measure'){
    /* bands are generated in normalizeSpec */
  } else if(out.mode==='attempt_run'){
    out.options=['YES','NO'];
  } else if(bin && !names){
    out.options=[bin.a,bin.b];
    out.scoring='single_event';
  } else if(names && names.length>=2){
    out.contenders=names;
    if(out.scoring==='single_event') out.scoring='count';
  } else if(impliedCount && impliedCount>=2 && !bin){
    out.contenderCount=Math.min(6,impliedCount);
    if(out.scoring==='single_event') out.scoring='count';
  } else if(opts && opts.length>=2){
    out.options=opts;
    out.scoring='single_event';
  } else if(out.scoring!=='single_event'){
    out.contenderCount=2;                 /* a scored contest with nobody named */
  } else {
    out.options=['YES','NO'];
  }

  var first=text.split(/[.!?\n]/)[0];
  if(found && first.indexOf(found.span)>-1){
    var seg=first.split(found.span), pre=(seg[0]||'').trim(), post=(seg[1]||'').trim();
    first = pre.replace(/[^A-Za-z0-9]/g,'').length>=3 ? pre : post;
  }
  if(mCount) first=first.replace(mCount[0],' ');        /* drop "with three contenders" from the name */
  if(out.mode==='measure'){
    first=text.split(/[.,!?\n]/)[0]
      .replace(/^\s*(?:this\s+is\s+)?(?:a\s+)?challenge\s+(?:of|where|is)\s*/i,'')
      .replace(/\s*\b(?:how\s+(?:far|long|high|heavy|fast))\b[\s\S]*$/i,'')
      .replace(/^\s*(?:a|the|this)\s+/i,'').trim();
    if(first.replace(/[^A-Za-z0-9]/g,'').length<5)
      first=text.split(/[.,!?\n]/)[0].replace(/^\s*(?:a|the|this)\s+/i,'');
    first=first.replace(/[,;:\s]+$/,'');
  }
  if(out.mode==='attempt_run'){
    var t2=text.replace(/^\s*(?:this\s+is\s+)?(?:a\s+)?challenge\s+(?:of|where|is)\s*/i,'');
    var cands=[
      t2.split(/[.,!?\n]/)[0].replace(/^\s*(?:a|the|this)\s+/i,'')
        .replace(/\s+(?:who\s+)?(?:needs?|has|must|will|is\s+going)[\s\S]*$/i,''),
      t2.split(/[.!?\n]/)[0].replace(/^[\s\S]*?\b(?:needs?\s+to|has\s+to|must|will|can)\s+/i,''),
      t2.split(/[.!?\n]/)[0]
    ];
    first=cands[cands.length-1];
    for(var ci=0;ci<cands.length;ci++){
      if(cands[ci].replace(/[^A-Za-z0-9]/g,'').length>=8){ first=cands[ci]; break; }
    }
  }
  first=first.split(/\s+[-–—]\s+/)[0].split(/:/)[0];
  var trimmed=first
    .replace(/,?\s*\b(first\s+to\b|most\b|highest\b|fastest\b|best\s+of\b|locks?\b|starts?\b)[\s\S]*$/i,'')
    .replace(/,?\s*\b\w+\s+or\s+\w+\s*\??\s*$/i,'');
  if(trimmed.replace(/[^A-Za-z0-9]/g,'').length>=3) first=trimmed;
  first=first
    .replace(/\s+\b(between|among|with|for|of|and|vs\.?|versus|is|are|the|a|an)\b\s*$/i,'')
    .replace(/[,\s]+$/,'').trim();
  out.title=first||'Challenge';

  return normalizeSpec(out,text,'rules');
}

module.exports = { normalizeSpec: normalizeSpec, rulesParse: rulesParse, PALETTE: PALETTE };
