import {
  DEFAULT_RULES, LIMITS, REARRANGE_KEYS, applyMove, canRearrange, initialLeft, keyOf, rateMoves, solve,
} from './engine.js';
import { LEVELS, buildPlan, verdict } from './plan.js';
import { handSvg, miniHand } from './hand.js';

const $ = (id) => document.getElementById(id);
const ME = 0;
const OP = 1;
const MARK = { win: '◎', draw: '△', lose: '×' };
const MARK_TEXT = { win: '勝ち', draw: '引き分け', lose: '負け' };
const FLIP = { win: 'lose', lose: 'win', draw: 'draw' };
const calm = matchMedia('(prefers-reduced-motion: reduce)');
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });

// ---------------------------------------------------------------- rules: text and storage

const RULE_TEXT = {
  split: { name: '指を分けなおす', from: [1, 3], to: [2, 2] },
  revive: { name: '下げた手を復活させる', from: [0, 2], to: [1, 1] },
  merge: { name: '片手にまとめる', from: [1, 2], to: [0, 3] },
  swapLive: { name: '両手を入れかえてパス', from: [2, 3], to: [3, 2] },
  swapDead: { name: '片手を持ちかえてパス', from: [1, 0], to: [0, 1] },
};
const LIMIT_TEXT = { none: '何度でも', noconsec: '2回つづけてはダメ', 1: '1局に1回だけ', 2: '1局に2回まで', 3: '1局に3回まで' };

const encodeRules = (r) =>
  [r.overflow, ...REARRANGE_KEYS.filter((k) => r[k]), ...(r.selfHit ? ['selfHit'] : []), ...(r.limit === 'none' ? [] : [`limit-${r.limit}`])].join('.');

function decodeRules(text) {
  const parts = new Set(text.split('.'));
  if (!parts.has('out') && !parts.has('wrap')) return null;
  const rules = { ...DEFAULT_RULES, overflow: parts.has('wrap') ? 'wrap' : 'out', selfHit: parts.has('selfHit') };
  for (const k of REARRANGE_KEYS) rules[k] = parts.has(k);
  rules.limit = LIMITS.find((l) => parts.has(`limit-${l}`)) ?? 'none';
  return normalise(rules);
}
const normalise = (r) => (canRearrange(r) ? r : { ...r, limit: 'none' });

const store = {
  read() {
    try { return JSON.parse(localStorage.getItem('ichitoichi')) ?? {}; } catch { return {}; }
  },
  write(patch) {
    try { localStorage.setItem('ichitoichi', JSON.stringify({ ...this.read(), ...patch })); } catch { /* private mode */ }
  },
};

// ---------------------------------------------------------------- state

let rules;
let solution;
let plan;
let progress = new Map(); // pattern key -> 1 (seen with help) | 2 (done alone)
let seat = 'second';
let opponent = 'auto';
let level = 'normal'; // how strong the automatic opponent plays
let guide = true;

let history = []; // [{ state, by, result, dist, mistake }]
let selected = null; // { side, index }
let started = false; // false while the start card is up
let busy = false;
let hint = false; // one-off help while the guide is off
let paused = false; // waiting for the player to take a mistake back
let ended = null; // null | 'win' | 'lose' | 'draw'
let fresh = 0; // patterns newly learned in this game
let round = 0; // invalidates animations and timers of an abandoned game

const state = () => history.at(-1).state;
const toPos = (s) => ({
  me: s.hands[s.turn], op: s.hands[1 - s.turn], meLeft: s.left[s.turn], opLeft: s.left[1 - s.turn],
});
function toState(pos, turn) {
  return turn === ME
    ? { hands: [pos.me, pos.op], left: [pos.meLeft, pos.opLeft], turn }
    : { hands: [pos.op, pos.me], left: [pos.opLeft, pos.meLeft], turn };
}
/** Outcome seen from the player's chair, whoever is to move. */
function outlook(s) {
  const { result, dist } = solution.lookup(toPos(s));
  return { result: s.turn === ME ? result : FLIP[result], dist };
}
const controls = (side) => started && !busy && !paused && !ended && state().turn === side && (side === ME || opponent === 'manual');
const helping = () => guide || hint;
const facingStrong = () => opponent === 'auto' && level === 'strong';
const recommended = () => (state().turn === ME ? plan.answer(toPos(state())) : null);

// ---------------------------------------------------------------- game flow

function setRules(next, { keepUrl = false } = {}) {
  rules = normalise(next);
  solution = solve(rules);
  const { winner } = verdict(solution);
  seat = winner ?? seat;
  if (!keepUrl) window.history.replaceState(null, '', `#r=${encodeRules(rules)}`);
  store.write({ rules: encodeRules(rules) });
  loadPlan();
  newGame(null, { standby: true });
  renderRules();
}

function loadPlan() {
  plan = buildPlan(solution, seat);
  const saved = store.read().progress?.[`${encodeRules(rules)}:${seat}`] ?? {};
  progress = new Map(Object.entries(saved).map(([k, v]) => [Number(k), v]).filter(([k]) => plan.patternKeys.has(k)));
}

function saveProgress() {
  const all = store.read().progress ?? {};
  all[`${encodeRules(rules)}:${seat}`] = Object.fromEntries(progress);
  store.write({ progress: all });
}

/** With standby the table is laid out, but nobody moves until the start button is pressed. */
function newGame(from = null, { standby = false } = {}) {
  round++;
  started = !standby;
  const left = initialLeft(rules);
  const first = from ?? { hands: [[1, 1], [1, 1]], left: [left, left], turn: seat === 'first' ? ME : OP };
  history = [{ state: first, by: null, ...outlook(first) }];
  Object.assign(document.documentElement.dataset, { ready: '' });
  resetTurn();
  ended = null;
  fresh = 0;
  render();
  opponentTurn();
}

function start() {
  started = true;
  render();
  handEl(ME, 0).focus({ preventScroll: true }); // the start button is gone, keep the keyboard at the table
  opponentTurn();
}

function resetTurn() {
  selected = null;
  busy = false;
  paused = false;
  hint = false;
}

function rewind(index) {
  round++;
  history.length = index + 1;
  resetTurn();
  ended = null;
  render();
  opponentTurn();
}

function undoIndex() {
  for (let i = history.length - 2; i >= 0; i--) {
    if (opponent === 'manual' || history[i].state.turn === ME) return i;
  }
  return -1;
}

async function opponentTurn() {
  if (!started || ended || paused || opponent !== 'auto' || state().turn !== OP) return;
  const token = round;
  busy = true;
  render();
  await wait(history.length === 1 ? 900 : 1300);
  if (token !== round) return;
  const goal = guide ? 1 : 2;
  const done = new Set([...progress].filter(([, reached]) => reached >= goal).map(([k]) => k));
  const { move } = plan.reply(toPos(state()), done, { level });
  busy = false;
  await play(move);
}

async function play(move, { dragged = false } = {}) {
  const token = round;
  const before = history.at(-1);
  const side = before.state.turn;
  const pos = toPos(before.state);
  const next = toState(applyMove(rules, pos, move), 1 - side);
  const after = outlook(next);

  if (side === ME && after.result === 'win' && plan.patternKeys.has(keyOf(pos))) learn(keyOf(pos), helping() ? 1 : 2);

  busy = true;
  selected = null;
  render();
  await animate(side, move, dragged);
  if (token !== round) return;

  busy = false;
  hint = false;
  const rank = { win: 2, draw: 1, lose: 0 };
  const mistake = side === ME && rank[after.result] < rank[before.result];
  history.push({ state: next, by: side, mistake, ...after });
  if (next.hands[OP].every((n) => !n)) ended = 'win';
  else if (next.hands[ME].every((n) => !n)) ended = 'lose';
  else if (repeats() >= 3) ended = 'draw';
  paused = mistake && !ended;
  render();
  if (!ended) opponentTurn();
}

function repeats() {
  const id = (s) => `${s.turn}:${keyOf(toPos(s))}`;
  const now = id(state());
  return history.filter((h) => id(h.state) === now).length;
}

function learn(key, level) {
  if ((progress.get(key) ?? 0) >= level) return;
  progress.set(key, level);
  fresh++;
  saveProgress();
}

// ---------------------------------------------------------------- animation

const handEl = (side, index) => document.querySelector(`[data-side="${side}"][data-index="${index}"]`);
const centre = (el) => {
  const r = el.getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

async function animate(side, move, dragged) {
  if (move.type === 'rearrange') {
    if (calm.matches) return;
    const pair = [handEl(side, 0), handEl(side, 1)];
    await Promise.all(pair.map((el, i) => el.animate(
      [{ translate: '0 0' }, { translate: `${i ? -46 : 46}px 0` }, { translate: '0 0' }],
      { duration: 420, easing: 'ease-in-out' },
    ).finished.catch(() => {})));
    return;
  }
  const attacker = handEl(side, move.from);
  const target = handEl(move.type === 'self' ? side : 1 - side, move.to);
  if (calm.matches) { attacker.style.translate = ''; return; }
  const a = centre(attacker);
  const b = centre(target);
  const towards = move.type === 'self' ? 0.45 : 0.62;
  const hit = `${(b.x - a.x) * (move.type === 'self' ? towards : 0.92)}px ${(b.y - a.y) * towards}px`;
  if (!dragged) {
    attacker.classList.add('flying');
    await attacker.animate([{ translate: '0 0' }, { translate: hit }], { duration: 260, easing: 'cubic-bezier(.5,0,.9,.6)' }).finished.catch(() => {});
  }
  const spark = document.createElement('span');
  spark.className = 'spark';
  const box = $('field').getBoundingClientRect();
  const tipY = side === ME && move.type !== 'self' ? 0.32 : -0.32;
  spark.style.left = `${b.x - box.left}px`;
  spark.style.top = `${b.y - box.top + target.offsetHeight * tipY * (move.type === 'self' && side === ME ? 0.6 : 1)}px`;
  $('field').append(spark);
  setTimeout(() => spark.remove(), 450);
  target.animate([{ translate: '0 0' }, { translate: '9px 0' }, { translate: '-7px 0' }, { translate: '0 0' }], { duration: 220 });
  const start = dragged ? attacker.style.translate : hit;
  attacker.style.translate = '';
  attacker.animate([{ translate: start }, { translate: '0 0' }], { duration: 300, easing: 'cubic-bezier(.2,.8,.3,1)' })
    .finished.catch(() => {}).then(() => attacker.classList.remove('flying'));
}

// ---------------------------------------------------------------- input

function ratedFor(side, from) {
  return rateMoves(solution, toPos(state())).filter((m) => m.move.type !== 'rearrange' && m.move.from === from && side === state().turn);
}
/** The hit that goes from the selected hand to the given one, if it is legal. */
function hitOn(side, index) {
  if (!selected) return null;
  const type = side === selected.side ? 'self' : 'hit';
  return ratedFor(selected.side, selected.index).find(({ move }) => move.type === type && move.to === index) ?? null;
}

let drag = null;
let swallowClick = false;

function onHandClick(side, index) {
  if (swallowClick) { swallowClick = false; return; }
  const option = hitOn(side, index);
  if (option && controls(selected.side)) { play(option.move); return; }
  if (!controls(side) || !state().hands[side][index]) return;
  selected = selected?.side === side && selected.index === index ? null : { side, index };
  render();
}

function onPointerDown(event, side, index) {
  swallowClick = false;
  if (event.button || !controls(side) || !state().hands[side][index]) return;
  drag = { id: event.pointerId, side, index, x: event.clientX, y: event.clientY, moved: false, el: handEl(side, index) };
}
addEventListener('pointermove', (event) => {
  if (drag?.id !== event.pointerId) return;
  const dx = event.clientX - drag.x;
  const dy = event.clientY - drag.y;
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 8) return;
    drag.moved = true;
    drag.el.classList.add('flying');
    selected = { side: drag.side, index: drag.index };
    render();
  }
  drag.el.style.translate = `${dx}px ${dy}px`;
  const over = dropTarget(event);
  document.querySelectorAll('.hand').forEach((el) => el.classList.toggle('over', el === over?.el));
});
function endDrag(event) {
  if (drag?.id !== event.pointerId) return;
  const { el, moved } = drag;
  const drop = moved && event.type === 'pointerup' ? dropTarget(event) : null;
  drag = null;
  if (!moved) return;
  swallowClick = true;
  setTimeout(() => { swallowClick = false; }, 0);
  document.querySelectorAll('.over').forEach((n) => n.classList.remove('over'));
  if (drop) { play(drop.option.move, { dragged: true }); return; }
  el.classList.remove('flying');
  if (!calm.matches) el.animate([{ translate: el.style.translate }, { translate: '0 0' }], { duration: 200, easing: 'ease-out' });
  el.style.translate = '';
  selected = null;
  render();
}
addEventListener('pointerup', endDrag);
addEventListener('pointercancel', endDrag);

function dropTarget(event) {
  let best = null;
  for (const el of document.querySelectorAll('.hand')) {
    if (el === drag.el) continue;
    const option = hitOn(Number(el.dataset.side), Number(el.dataset.index));
    if (!option) continue;
    const r = el.getBoundingClientRect();
    const gapX = Math.max(r.left - event.clientX, event.clientX - r.right, 0);
    const gapY = Math.max(r.top - event.clientY, event.clientY - r.bottom, 0);
    const gap = Math.hypot(gapX, gapY);
    if (gap < 28 && (!best || gap < best.gap)) best = { el, option, gap };
  }
  return best;
}

// ---------------------------------------------------------------- words

const who = (side) => (side === ME ? '自分' : '相手');
const ownMoves = (dist) => Math.ceil(dist / 2);

function moveWords(move, pos, side) {
  if (move.type === 'hit') return `${who(side)}の${pos.me[move.from]}で、${who(1 - side)}の${pos.op[move.to]}をたたく`;
  if (move.type === 'self') return `${who(side)}の${pos.me[move.from]}で、自分の${pos.me[move.to]}をたたく`;
  const verb = { split: 'に分ける', revive: 'で復活する', merge: 'にまとめる', swapLive: 'に入れかえる', swapDead: 'に入れかえる' }[move.kind];
  return `手を${move.hands.join('と')}${verb}`;
}

function coach() {
  const s = state();
  const now = history.at(-1);
  const pos = toPos(s);
  const left = plan.patterns.filter((p) => (progress.get(p.key) ?? 0) < (guide ? 1 : 2)).length;

  if (ended) {
    const news = fresh ? `新しい形を${fresh}こ${guide ? '見ました' : '解きました'}。` : '';
    const again = { text: 'もう一局', run: () => newGame(), main: true };
    if (ended === 'draw') return { head: '引き分け', sub: `同じ形が3回つづきました。${news}`, actions: [again] };
    if (ended === 'lose') return { head: '負け', sub: '下の◎△×をたどると、分かれ目に戻れます。', actions: [again] };
    if (!plan.patterns.length || left) {
      const rest = !left ? '' : guide ? `まだ見ていない形は、あと${left}こ。` : `お手本なしで解いていない形は、あと${left}こ。`;
      return { head: '勝ち！', sub: news + rest, actions: [again] };
    }
    if (guide) return { head: '勝ち！ 全部の形を見ました', sub: 'こんどはお手本なしで、同じように勝てるか。', actions: [{ text: 'お手本なしで挑戦', run: () => { setGuide(false); newGame(); }, main: true }] };
    return { head: '勝ち！ 必勝法をおぼえました', sub: 'お手本なしで全部の形に答えました。もう本番で使えます。', actions: [again] };
  }

  if (paused) {
    const lost = history.at(-2).result === 'win' ? '必勝を手ばなす手' : '負けになる手';
    return {
      head: `いまのは${lost}`,
      sub: now.result === 'draw' ? '相手が間違えないかぎり、もう勝ちきれません。' : `ここからは、相手が正しく動くと${ownMoves(now.dist)}手で負けます。`,
      actions: [
        { text: '戻してやりなおす', run: () => rewind(history.length - 2), main: true },
        { text: 'このまま続ける', run: () => { paused = false; render(); opponentTurn(); } },
      ],
    };
  }

  if (s.turn === OP) {
    if (opponent === 'manual') return { head: '相手の番', sub: '目の前の相手が動かしたとおりに、上の手を動かしてください。' };
    const replies = new Set(rateMoves(solution, pos).map((m) => m.key)).size;
    let sub = history.length === 1 ? '先に動くのは相手です。' : '';
    if (helping() && history.length > 1) {
      if (now.result === 'win') sub = replies === 1 ? `相手の動きは1通りだけ。あと${ownMoves(now.dist)}手で勝てます。` : `相手の動きは${replies}通り。どれを選んでも、あと${ownMoves(now.dist)}手までに勝てます。`;
      else if (now.result === 'draw') sub = facingStrong() ? 'まだ五分。この相手は間違えません。' : 'まだ五分。相手の間違いを待ちます。';
    }
    return { head: '相手の番', sub };
  }

  if (!helping()) {
    return {
      head: 'あなたの番',
      sub: selected ? '相手のどちらの手をたたく？' : '動かす手を選んで、相手の手をたたいてください。',
      actions: [{ text: '答えを見る', run: () => { hint = true; render(); } }],
    };
  }
  const best = recommended();
  const head = moveWords(best.move, pos, ME);
  if (best.result === 'win') {
    if (best.dist === 0) return { head, sub: 'これで相手は両手とも下がります。' };
    const chance = !plan.winner && history.at(-2)?.result === 'draw' ? '相手が間違えました！ ' : '';
    return { head, sub: `${chance}これをふくめて、あなたがあと${ownMoves(best.dist + 1)}手動けば勝ち。` };
  }
  if (best.result === 'draw') {
    const replies = new Map(rateMoves(solution, best.next).map((m) => [m.key, m]));
    const traps = [...replies.values()].filter((m) => m.result === 'lose').length;
    return { head, sub: traps ? `負けない手。相手の返し${replies.size}通りのうち${traps}通りは間違いです。` : '負けない手。ここでは相手も間違えようがありません。' };
  }
  return { head, sub: facingStrong() ? 'いまは負けの形。いちばん長くねばる手です。' : 'いまは負けの形。いちばん長くねばる手で、相手の間違いを待ちます。' };
}

// ---------------------------------------------------------------- rendering

function buildField() {
  for (const side of [ME, OP]) {
    const row = $(`row-${side}`);
    row.innerHTML = `
      <button type="button" class="hand" data-side="${side}" data-index="0"></button>
      <div class="moves" id="moves-${side}"></div>
      <button type="button" class="hand" data-side="${side}" data-index="1"></button>`;
    for (const index of [0, 1]) {
      const el = handEl(side, index);
      el.innerHTML = `${handSvg()}<span class="count" aria-hidden="true"></span><span class="tag" aria-hidden="true"></span>`;
      el.addEventListener('click', () => onHandClick(side, index));
      el.addEventListener('pointerdown', (event) => onPointerDown(event, side, index));
    }
  }
}

function render() {
  const s = state();
  const best = helping() && controls(ME) ? recommended() : null;

  for (const side of [ME, OP]) for (const index of [0, 1]) {
    const el = handEl(side, index);
    const n = s.hands[side][index];
    el.dataset.n = n;
    el.querySelectorAll('.finger').forEach((f, i) => f.classList.toggle('up', i < n));
    el.querySelector('.count').textContent = n || '';

    const option = hitOn(side, index);
    const canTake = controls(side) && n > 0;
    const isSelected = selected?.side === side && selected.index === index;
    const isSource = best && !selected && side === ME && best.move.from === index;
    const isTarget = best && best.move.type !== 'rearrange' && best.move.to === index
      && side === (best.move.type === 'self' ? ME : OP) && (!selected || selected.index === best.move.from);
    el.classList.toggle('ready', canTake || Boolean(option));
    el.classList.toggle('selected', isSelected);
    el.classList.toggle('source', Boolean(isSource));
    el.classList.toggle('target', Boolean(isTarget));
    el.setAttribute('aria-disabled', String(!(canTake || option)));
    if (side === state().turn) el.setAttribute('aria-pressed', String(isSelected));
    else el.removeAttribute('aria-pressed');

    let tag = '';
    if (option && helping() && selected.side === ME) tag = `${MARK[option.result]} ${MARK_TEXT[option.result]}`;
    else if (isSource) tag = 'この手で';
    else if (isTarget) tag = 'ここをたたく';
    el.querySelector('.tag').textContent = tag;
    el.setAttribute('aria-label', `${who(side)}の${index ? '右' : '左'}側の手、${n ? `${n}本` : '下げている'}${tag ? `、${tag}` : ''}`);
  }
  for (const side of [ME, OP]) renderRearrange(side, best);
  $('start').hidden = started;
  $('coach').hidden = !started;
  renderCoach();
  renderTimeline();
  renderPatterns();

  const now = history.at(-1);
  let edge = 50;
  if (ended) edge = { win: 0, lose: 100, draw: 50 }[ended];
  else if (guide && now.result !== 'draw') {
    const lead = 10 + 16 * (1 - Math.min(now.dist, 12) / 12);
    edge = now.result === 'win' ? 50 - lead : 50 + lead;
  }
  $('field').style.setProperty('--edge', `${edge}%`);
  $('undo').disabled = undoIndex() < 0;
  $('restart').disabled = history.length < 2;
  $('guide').checked = guide;
}

function renderRearrange(side, best) {
  const box = $(`moves-${side}`);
  const s = state();
  const options = controls(side) ? rateMoves(solution, toPos(s)).filter((m) => m.move.type === 'rearrange') : [];
  options.sort((a, b) => a.move.hands[0] - b.move.hands[0]);
  const label = { split: '分ける', revive: '復活', merge: 'まとめる', swapLive: 'パス', swapDead: 'パス' };
  box.replaceChildren(...options.map((option) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'rearrange';
    const isBest = best?.move.type === 'rearrange' && best.key === option.key;
    b.classList.toggle('best', isBest);
    const mark = helping() && side === ME ? `<i>${MARK[option.result]}</i>` : '';
    b.innerHTML = `<b>${option.move.hands.join('・')}</b><span>${mark}${label[option.move.kind]}</span>`;
    b.addEventListener('click', () => play(option.move));
    return b;
  }));
  if (canRearrange(rules) && rules.limit !== 'none') {
    const note = document.createElement('p');
    note.className = 'left';
    const n = s.left[side];
    note.textContent = rules.limit === 'noconsec' ? (n ? '' : '分けはお休み') : `分け あと${n}回`;
    box.append(note);
  }
}

function renderCoach() {
  const { head, sub = '', actions = [] } = coach();
  $('coach-head').textContent = head;
  $('coach-sub').textContent = sub;
  $('coach').classList.toggle('is-end', Boolean(ended));
  $('coach-actions').replaceChildren(...actions.map(({ text, run, main }) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = text;
    b.classList.toggle('main', Boolean(main));
    b.addEventListener('click', run);
    return b;
  }));
}

function renderTimeline() {
  $('timeline').replaceChildren(...history.map((h, i) => {
    const li = document.createElement('li');
    const b = document.createElement('button');
    b.type = 'button';
    b.className = h.by === ME ? 'by-me' : 'by-op';
    b.classList.toggle('mistake', Boolean(h.mistake));
    b.textContent = h.by === ME ? MARK[h.result] : '';
    const hands = `自分${h.state.hands[ME].join('と')}、相手${h.state.hands[OP].join('と')}`;
    b.title = `${i ? `${i}手目` : 'はじめ'}：${hands}`;
    b.setAttribute('aria-label', `${b.title}${h.by === ME ? `、${MARK_TEXT[h.result]}の形` : ''}に戻る`);
    if (i === history.length - 1) b.setAttribute('aria-current', 'step');
    b.addEventListener('click', () => { if (i < history.length - 1) rewind(i); });
    li.append(b);
    return li;
  }));
  $('timeline').scrollLeft = 1e6;
}

/** Under a counted rule the same hands can need different answers, so say what is left. */
function leftWords(pos) {
  if (!canRearrange(rules) || rules.limit === 'none') return '';
  if (rules.limit === 'noconsec') {
    const resting = [pos.meLeft ? '' : '自分', pos.opLeft ? '' : '相手'].filter(Boolean).join('・');
    return `<small>${resting ? `${resting}は分け不可` : '分けられる'}</small>`;
  }
  return `<small>分け 自${pos.meLeft} 相${pos.opLeft}</small>`;
}

function renderPatterns() {
  const { patterns, winner } = plan;
  const alone = patterns.filter((p) => progress.get(p.key) === 2).length;
  const seen = patterns.filter((p) => progress.has(p.key)).length;
  const nowKey = started && !ended && state().turn === ME ? keyOf(toPos(state())) : null;
  let note;
  if (winner && winner !== seat) note = `このルールで必ず勝てるのは${winner === 'first' ? '先手' : '後手'}です。席をかわると、おぼえる形が出てきます。`;
  else if (!patterns.length) note = '相手が間違えたら、その場でとどめをさせます。とくにおぼえる形はありません。';
  else {
    const what = winner ? `この${patterns.length}この形で正しく動けば、必ず勝てます。` : `相手が間違えて、勝ちに変わる形が${patterns.length}こあります。`;
    const many = patterns.length > 40 ? 'とても多いので、まずはお手本を見ながら流れをつかみましょう。' : '遊ぶと開きます。';
    note = `${what}${many}いままでに${seen}こを見て、${alone}こをお手本なしで解きました。`;
  }
  $('patterns-note').textContent = note;
  $('patterns-legend').textContent = seen ? '開いた形を押すと、その場面から練習できます。' : '';

  const shown = [...patterns].sort((a, b) => progress.has(b.key) - progress.has(a.key)).slice(0, 60);
  $('patterns').replaceChildren(...shown.map((p) => {
    const li = document.createElement('li');
    const level = progress.get(p.key) ?? 0;
    li.className = `pattern level-${level}`;
    li.classList.toggle('now', p.key === nowKey);
    if (!level) {
      li.innerHTML = '<span aria-label="まだ見ていない形">？</span>';
      return li;
    }
    const best = plan.answer(p.pos).move;
    const xs = [19, 53];
    let arrow = '';
    if (best.type === 'hit') arrow = `<path class="aim" d="M${xs[best.from]} 62L${xs[best.to]} 46" marker-end="url(#tip)"/>`;
    const caption = best.type === 'hit' ? `${p.pos.me[best.from]}で${p.pos.op[best.to]}` : best.type === 'self' ? `${p.pos.me[best.from]}で自分の${p.pos.me[best.to]}` : `${best.hands.join('・')}に`;
    const b = document.createElement('button');
    b.type = 'button';
    b.innerHTML = `<svg viewBox="0 0 72 106" aria-hidden="true">
      <defs><marker id="tip" viewBox="0 0 6 6" refX="4" refY="3" markerWidth="4" markerHeight="4" orient="auto"><path d="M0 0L6 3L0 6Z"/></marker></defs>
      ${xs.map((x, i) => miniHand(x, 16, p.pos.op[i], true, best.type === 'hit' && best.to === i ? 'hot' : '')).join('')}
      ${xs.map((x, i) => miniHand(x, 90, p.pos.me[i], false, best.type !== 'rearrange' && best.from === i ? 'hot' : '')).join('')}
      ${arrow}</svg><span>${caption}</span>${leftWords(p.pos)}`;
    b.setAttribute('aria-label', `自分${p.pos.me.join('と')}、相手${p.pos.op.join('と')}のとき、${moveWords(best, p.pos, ME)}。この形から練習する`);
    b.addEventListener('click', () => {
      newGame(toState({ ...p.pos, me: [...p.pos.me], op: [...p.pos.op] }, ME));
      if (matchMedia('(max-width: 899px)').matches) $('field').scrollIntoView({ block: 'start' });
    });
    li.append(b);
    return li;
  }));
  if (patterns.length > shown.length) {
    const li = document.createElement('li');
    li.className = 'pattern more';
    li.textContent = `ほか${patterns.length - shown.length}`;
    $('patterns').append(li);
  }
}

const seatName = (winner) => (winner === 'first' ? '先手必勝' : winner === 'second' ? '後手必勝' : '引き分け');

function renderVerdict() {
  const { winner, dist } = verdict(solution);
  $('verdict').textContent = winner ? `${winner === 'first' ? '先手' : '後手'}なら、必ず勝てる` : '間違えなければ、引き分け';
  $('verdict-sub').textContent = winner
    ? `このルールでは、相手がどう動いても、自分が${ownMoves(dist)}手動くまでに勝てます。その道を指でおぼえましょう。`
    : 'このルールに必勝法はありません。負けない手を続けて、相手が間違えた瞬間をつかまえましょう。';
}

function renderRules() {
  const current = verdict(solution).winner;
  // Tell the player which switches would change the verdict.
  const effect = (patch) => {
    const other = verdict(solve(normalise({ ...rules, ...patch }))).winner;
    return other === current ? '' : `${seatName(other)}に変わる`;
  };
  const example = (from, to) => `<span class="eg">${from.join('・')} → ${to.join('・')}</span>`;
  const toggle = (key, name, eg) => {
    const change = effect({ [key]: !rules[key] });
    return `<label class="rule"><input type="checkbox" role="switch" data-rule="${key}" ${rules[key] ? 'checked' : ''}><span class="track" aria-hidden="true"></span>
      <span class="rule-name">${name}</span>${eg}<span class="effect">${change && `${rules[key] ? 'なくすと' : '入れると'}${change}`}</span></label>`;
  };
  const other = rules.overflow === 'out' ? 'wrap' : 'out';
  const change = effect({ overflow: other });
  const focused = document.activeElement?.dataset?.rule ? `[data-rule="${document.activeElement.dataset.rule}"]${document.activeElement.type === 'radio' ? ':checked' : ''}` : null;

  $('rule-list').innerHTML = `
    <fieldset class="seg wide"><legend>たして5をこえたら</legend>
      <label><input type="radio" name="overflow" data-rule="overflow" value="out" ${rules.overflow === 'out' ? 'checked' : ''}><span>5以上は下げる<small>3に4 → 下げる</small></span></label>
      <label><input type="radio" name="overflow" data-rule="overflow" value="wrap" ${rules.overflow === 'wrap' ? 'checked' : ''}><span>こえた分が残る<small>3に4 → 2</small></span></label>
      <p class="effect">${change && `「${other === 'out' ? '5以上は下げる' : 'こえた分が残る'}」にすると${change}`}</p>
    </fieldset>
    <h3>攻撃のかわりにできること</h3>
    ${REARRANGE_KEYS.map((k) => toggle(k, RULE_TEXT[k].name, example(RULE_TEXT[k].from, RULE_TEXT[k].to))).join('')}
    ${toggle('selfHit', '自分の手をたたく', example([1, 2], [1, 3]))}
    <label class="limit"><span>分けなおし・入れかえの回数</span>
      <select data-rule="limit" ${canRearrange(rules) ? '' : 'disabled'}>${LIMITS.map((l) => `<option value="${l}" ${rules.limit === l ? 'selected' : ''}>${LIMIT_TEXT[l]}</option>`).join('')}</select></label>`;
  if (focused) document.querySelector(focused)?.focus({ preventScroll: true });
  renderVerdict();
  renderSeat();
}

function renderSeat() {
  document.querySelectorAll('[name="seat"]').forEach((el) => { el.checked = el.value === seat; });
  document.querySelectorAll('[name="opponent"]').forEach((el) => { el.checked = el.value === opponent; });
  document.querySelectorAll('[data-level]').forEach((el) => { el.checked = el.value === level; });
  $('panel-level').hidden = $('start-level').hidden = opponent === 'manual';
  $('start-sub').textContent = seat === 'first' ? 'あなたは先手。先に動くのはあなたです。' : 'あなたは後手。先に動くのは相手です。';
  $('opponent-note').textContent = opponentWords();
}

function opponentWords() {
  if (opponent === 'manual') return '目の前の人と対戦しながら、相手の動きをそのまま入れると、返し方がわかります。';
  if (level === 'weak') return '相手はでたらめに動きます。勝てる手も、よく見のがします。';
  const chair = !plan.winner ? 'even' : plan.winner === seat ? 'winning' : 'losing';
  if (level === 'strong') {
    return {
      winning: '相手は間違えません。いちばん長くねばり、こちらが間違えたら見のがしません。',
      losing: 'こちらは負ける側の席です。相手は間違えずに攻めてきます。',
      even: '相手は間違えません。引き分けにできれば上出来です。おぼえる形を集めるなら「普通」で。',
    }[chair];
  }
  return {
    winning: '相手は、まだおぼえていない形になるように動いてきます。こちらの間違いは、たまに見のがします。',
    losing: 'こちらは負ける側の席です。相手がときどき攻めどころを見のがすので、そこをつかまえましょう。',
    even: '相手はときどき、わざと間違えます。見のがさずに勝ちましょう。',
  }[chair];
}

function setGuide(on) {
  guide = on;
  store.write({ guide: on });
}

// ---------------------------------------------------------------- start

buildField();
$('undo').addEventListener('click', () => { const i = undoIndex(); if (i >= 0) rewind(i); });
$('restart').addEventListener('click', () => newGame());
$('start-button').addEventListener('click', start);
$('guide').addEventListener('change', (event) => { setGuide(event.target.checked); render(); });
document.addEventListener('keydown', (event) => { if (event.key === 'Escape' && selected && !drag) { selected = null; render(); } });
$('rule-list').addEventListener('change', ({ target }) => {
  const key = target.dataset.rule;
  if (key) setRules({ ...rules, [key]: target.type === 'checkbox' ? target.checked : target.value });
});
document.querySelectorAll('[name="seat"]').forEach((el) => el.addEventListener('change', () => {
  seat = el.value;
  loadPlan();
  newGame(null, { standby: true });
  renderSeat();
}));
document.querySelectorAll('[data-level]').forEach((el) => el.addEventListener('change', () => {
  level = el.value;
  store.write({ level });
  render();
  renderSeat();
}));
document.querySelectorAll('[name="opponent"]').forEach((el) => el.addEventListener('change', () => {
  opponent = el.value;
  round++;
  resetTurn();
  render();
  renderSeat();
  opponentTurn();
}));
const rulesFromUrl = () => (location.hash.startsWith('#r=') ? decodeRules(location.hash.slice(3)) : null);
addEventListener('hashchange', () => { const r = rulesFromUrl(); if (r && encodeRules(r) !== encodeRules(rules)) setRules(r, { keepUrl: true }); });

const saved = store.read();
guide = saved.guide ?? true;
level = LEVELS.includes(saved.level) ? saved.level : 'normal';
setRules(rulesFromUrl() ?? (saved.rules && decodeRules(saved.rules)) ?? DEFAULT_RULES, { keepUrl: true });
