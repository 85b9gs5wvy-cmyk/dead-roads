// Chatter.js – v3.0.6 (Phase C5): the people with you talk.
//
// Your follower (when one is with you, alive and close) says a short line when something happens: night falling, fog,
// rain, a herd close by, you bleeding, them hurt, the car dying, the tank dry, a jam, a fight won, a story spot in the
// city, being tired – and now and then something about nothing, on a long quiet walk. Coming home, someone at base
// greets you. Lines show as subtitles (HUD.subtitle) with the speaker's first name.
//
// Rules (pure, see pickLine): one line at most every GAP seconds; each topic has its own cooldown; urgent topics jump
// the gap. Trait-flavoured lines where the survivor's trait has some. Nothing is saved.

export const CHAT = { gap: 35, idle: 150, near: 25, homeGap: 240 };

/** topic → { cd (s), urgent?, lines[] } – `{you}` becomes the active survivor's first name */
export const TOPICS = {
  night:     { cd: 600, lines: ['Getting dark. We shouldn\'t be out long.', 'Sun\'s going. They get bolder at night.', 'I hate this part. Let\'s find walls soon.'] },
  fog:       { cd: 500, lines: ['Can\'t see a thing in this. Neither can they — keep it quiet.', 'Fog\'s rolling in. Stay close to me.', 'Listen more than you look in this stuff.'] },
  rain:      { cd: 600, lines: ['Rain\'ll cover our footsteps at least.', 'Great. Wet socks and the end of the world.', 'Hear that? Neither can they. Rain\'s good for us.'] },
  herd:      { cd: 240, urgent: true, lines: ['Big group of them moving out there. Let them pass.', 'Herd. Get down, don\'t move.', 'That\'s a lot of them. We go around, okay?'] },
  hurtYou:   { cd: 180, urgent: true, lines: ['{you}, you\'re bleeding. We should head back.', 'You look bad. Patch up before we go on.', 'Hey — you okay? You don\'t look okay.'] },
  hurtMe:    { cd: 180, urgent: true, lines: ['I\'m hit… I\'m okay. I\'m okay.', 'I need a minute. Or a medic.', 'That one got me. Keep going, I\'ll keep up.'] },
  car:       { cd: 300, lines: ['This thing won\'t last much longer.', 'Is it supposed to smoke like that?', 'If it dies out here, we walk. Just saying.'] },
  fuel:      { cd: 300, lines: ['Needle\'s on empty, {you}.', 'We\'re running on fumes.', 'Find a gas can or we\'re walking home.'] },
  jam:       { cd: 90, urgent: true, lines: ['Clear it! Clear it!', 'Jammed? I\'ve got you, go!', 'Give it a smack — fast!'] },
  won:       { cd: 200, lines: ['That\'s the lot. I think.', 'Okay. Okay. Breathe.', 'Nice work. Let\'s not do that again soon.', 'Check yourself for bites.'] },
  tired:     { cd: 600, lines: ['I need to sleep. Real sleep.', 'My hands are shaking. We should rest.', 'You\'re dead on your feet, {you}. Me too.'] },
  checkpoint:{ cd: 1e9, lines: ['They said the buses would come back for them.', 'This was supposed to be the safe way out.'] },
  pileup:    { cd: 1e9, lines: ['Everyone had the same idea at once.', 'Look at all the keys still in them.'] },
  laststand: { cd: 1e9, lines: ['Three of them, it says. Should we knock?', 'Somebody held out in there. Wonder how long.'] },
  idle:      { cd: 300, lines: [
    'Do you think anyone\'s still on the radio up north?', 'I keep thinking I hear a phone ring.', 'First thing when this is over: a hot shower. Hour long.',
    'Weird how quiet it is without traffic.', 'I used to drive past here every day. Never looked at it.', 'You ever wonder where they\'re all walking to?',
    'We should plant something back home. Tomatoes. Something.', 'Remember pizza? Delivery pizza?', 'I\'m glad it\'s you out here with me.',
    'Keep your eyes on the windows. Always the windows.',
  ] },
  home:      { cd: CHAT.homeGap, lines: ['You\'re back! Find anything?', 'There they are. We were starting to worry.', 'Good to see you in one piece.', 'Welcome home. Kettle\'s on — well, a pot over a fire.'] },
};

/** a few lines that sound like a given trait (Survivors.js trait ids) – used for idle and won when the trait has some */
export const TRAIT_LINES = {
  Medic:     { idle: ['Drink some water. Seriously.', 'Let me look at that cut when we\'re back.'], won: ['Anyone hurt? Show me.'], hurtMe: ['I can stitch this myself. Later.'] },
  Mechanic:  { idle: ['That engine sounded rough. I could fix it with the right parts.'], won: ['Grab anything metal — I can use it.'], car: ['Get me a toolkit and I\'ll have this running sweet.'] },
  Runner:    { idle: ['I know a back way home from here.', 'Tracks here. Fresh. Not ours.'], herd: ['I can lead them off if it comes to it.'] },
  Marksman:  { idle: ['Check your corners.', 'Stay off the skyline.'], won: ['Reload while you can.'] },
  Lookout:   { idle: ['Movement two blocks over. Just a dog, I think.', 'Windows. Always watch the windows.'] },
  Cook:      { idle: ['If we find spices, grab them. Please.', 'I could make something good with a can of beans and an onion.'] },
  Gardener:  { idle: ['Those are wild onions there. Worth picking.', 'We should plant beans at home. They grow fast.'] },
  Scrapper:  { idle: ['That car\'s still got a battery. Just saying.'], won: ['Strip them. Waste not.'] },
  'Radio Ham': { idle: ['Somebody was on 27 meg last night. Couldn\'t make it out.'] },
  Builder:   { idle: ['That fence would make good walls back home.'] },
};

/** pure: may `topic` be said now? S = { last: t of last line, cd: {topic: t said}, t } */
export function canSay(S, topic) {
  const T = TOPICS[topic]; if (!T) return false;
  if (S.t - (S.cd[topic] ?? -1e9) < T.cd) return false;
  if (!T.urgent && S.t - (S.last ?? -1e9) < CHAT.gap) return false;
  if (T.urgent && S.t - (S.last ?? -1e9) < 6) return false;   // even urgent lines don't talk over each other
  return true;
}

/** pure: a line for `topic` by `speaker` ({ name, trait }), with {you} filled in; marks it said in S */
export function pickLine(S, topic, speaker, you = 'you', rng = Math.random) {
  if (!canSay(S, topic)) return null;
  let pool = TOPICS[topic].lines;
  const extra = TRAIT_LINES[speaker?.trait]?.[topic];
  if (extra && rng() < 0.5) pool = extra;
  const line = pool[(rng() * pool.length) | 0].replaceAll('{you}', you);
  S.cd[topic] = S.t; S.last = S.t;
  return line;
}

export const first = (name) => (name ?? '').split(' ')[0] || 'Someone';

/** runtime: main.js calls update(dt, ctx) every frame and say(topic) for one-off moments (a jam, a fight won) */
export class Chatter {
  constructor({ hud, rng = Math.random } = {}) { this.hud = hud; this.rng = rng; this.S = { t: 0, last: -1e9, cd: {} }; this._quiet = 0; this.prev = {}; }

  /** speaker: the follower survivor ({ name, trait }) or null; you: the active survivor's name */
  say(topic, speaker, you) {
    if (!speaker) return false;
    const line = pickLine(this.S, topic, speaker, first(you), this.rng); if (!line) return false;
    this.hud?.subtitle?.(first(speaker.name), `“${line}”`, 4.5); this._quiet = 0;
    return true;
  }

  /** a one-off moment (a jam, a fight won) said by whoever is with you now */
  sayNow(topic) { return this.say(topic, this._f, this._you); }

  /**
   * ctx: { follower: { name, trait } | null, followerHp (0..1), you, hp (0..1), night (bool), weather ('clear'|'rain'|'fog'|…),
   *        herdNear (bool), driving, carHealth, fuel, fatigue, story ('checkpoint'|'pileup'|'laststand'|null), atBase (bool),
   *        greeter: { name, trait } | null, moving (bool), paused }
   */
  update(dt, ctx) {
    if (ctx.paused) return;
    this.S.t += dt;
    this._f = ctx.follower; this._you = ctx.you;
    const f = ctx.follower, P = this.prev, edge = (k, v) => { const was = P[k]; P[k] = v; return v && !was; };
    // coming home: someone at base says hello (also without a follower)
    if (edge('atBase', !!ctx.atBase) && ctx.greeter && this.S.t > 20) this.say('home', ctx.greeter, ctx.you);
    if (!f) { this._quiet = 0; return; }
    this._quiet += dt;
    if (ctx.herdNear && this.say('herd', f, ctx.you)) return;
    if (ctx.hp < 0.35 && this.say('hurtYou', f, ctx.you)) return;
    if (ctx.followerHp < 0.4 && this.say('hurtMe', f, ctx.you)) return;
    if (edge('night', !!ctx.night) && this.say('night', f, ctx.you)) return;
    if (edge('fog', ctx.weather === 'fog') && this.say('fog', f, ctx.you)) return;
    if (edge('rain', ctx.weather === 'rain' || ctx.weather === 'storm') && this.say('rain', f, ctx.you)) return;
    if (ctx.driving && ctx.carHealth < 25 && this.say('car', f, ctx.you)) return;
    if (ctx.driving && ctx.fuel < 12 && this.say('fuel', f, ctx.you)) return;
    if (ctx.story && this.say(ctx.story, f, ctx.you)) return;
    if (ctx.fatigue > 45 && this.say('tired', f, ctx.you)) return;
    if (ctx.moving && !ctx.atBase && this._quiet > CHAT.idle && this.say('idle', f, ctx.you)) return;
  }
}
