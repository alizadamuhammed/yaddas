'use strict';
// Review: a fact with an answer (or with [[hidden]] parts) is a card.
// The question shows, a tap shows the answer, then "Bilirdim" / "Bilmirdim".
// "Bilmirdim" puts the card in "Bilmədiklərim" until it is known.

const hasCloze = t => /\[\[.+?\]\]/.test(t || '');
const isCard = it => it.type === 'fact' && !it.deleted && (!!it.answer?.trim() || hasCloze(it.text));

let rv = null; // current session: { queue, i, revealed, known, missed: [] }
const rvOpts = { tag: '', star: false };

function cardPool() {
  return live().filter(isCard)
    .filter(it => !rvOpts.tag || it.tags?.includes(rvOpts.tag))
    .filter(it => !rvOpts.star || it.star);
}

function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function startReview(list) {
  if (!list.length) return;
  rv = { queue: shuffle(list).map(i => i.id), i: 0, revealed: false, known: 0, missed: [] };
  render();
  window.scrollTo(0, 0);
}

function endReview() {
  rv = null;
  render();
}

function revealCard() {
  if (!rv || rv.revealed || rv.i >= rv.queue.length) return;
  rv.revealed = true;
  render();
}

function answerCard(knew) {
  if (!rv?.revealed) return;
  const it = byId(rv.queue[rv.i]);
  if (it && !it.deleted) {
    if (knew) {
      rv.known++;
      if (it.learn) touch(it, { learn: false });
    } else {
      rv.missed.push(it.id);
      touch(it, { learn: true, misses: (it.misses || 0) + 1 });
    }
  }
  rv.i++;
  rv.revealed = false;
  changed();
}

function reviewKey(e) {
  if (!rv) return;
  if (rv.i >= rv.queue.length) { if (e.key === 'Escape') endReview(); return; }
  if (e.key === 'Escape') { endReview(); return; }
  if (!rv.revealed && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); revealCard(); return; }
  if (rv.revealed && (e.key === '1' || e.key === 'ArrowLeft')) answerCard(false);
  if (rv.revealed && (e.key === '2' || e.key === 'ArrowRight' || e.key === ' ')) { e.preventDefault(); answerCard(true); }
}

// Question side: hidden parts become blanks.
function cardFront(it) {
  const frag = document.createDocumentFragment();
  String(it.text).split(/(\[\[.+?\]\])/).forEach(part => {
    frag.append(/^\[\[.+\]\]$/.test(part) ? el('span', { className: 'blank', textContent: '______' }) : part);
  });
  return frag;
}

function renderReview() {
  const box = $('#review');
  if (rv) { box.replaceChildren(...(rv.i < rv.queue.length ? reviewCardView() : reviewSummaryView())); return; }
  box.replaceChildren(...reviewHomeView());
}

function reviewHomeView() {
  const all = live().filter(isCard);
  const pool = cardPool();
  const learn = pool.filter(i => i.learn);

  const tagSel = el('select', { ariaLabel: 'Teq' },
    el('option', { value: '', textContent: 'Bütün teqlər' }),
    ...tagCounts('fact').filter(([t]) => all.some(i => i.tags?.includes(t)))
      .map(([t]) => el('option', { value: t, textContent: '#' + t, selected: t === rvOpts.tag })));
  tagSel.addEventListener('change', () => { rvOpts.tag = tagSel.value; render(); });

  const starBox = el('label', { className: 'check' },
    el('input', { type: 'checkbox', checked: rvOpts.star, onchange: e => { rvOpts.star = e.target.checked; render(); } }),
    ' Yalnız ulduzlular');

  const out = [];
  out.push(el('div', { className: 'review-head' },
    el('div', { className: 'stat' }, el('b', { textContent: all.length }), el('span', { textContent: 'kart' })),
    el('div', { className: 'stat learn' }, el('b', { textContent: all.filter(i => i.learn).length }), el('span', { textContent: 'bilmədiklərim' })),
  ));

  if (!all.length) {
    out.push(el('div', { className: 'help' },
      el('p', {}, el('b', { textContent: 'Hələ kart yoxdur.' }), ' Faktı karta çevirməyin iki yolu var:'),
      el('p', {}, '1. Faktı əlavə edəndə ', el('b', { textContent: 'Cavab' }), ' sahəsini doldurun. Məsələn: “22 noyabr 1963-cü ildə Kennedini öldürən şəxs” → cavab “Li Harvi Osvald”.'),
      el('p', {}, '2. Mətndə gizlədiləcək hissəni ', el('code', { textContent: '[[ ]]' }), ' içinə alın: “Qız qalası [[XII]] əsrə aid edilir”.'),
    ));
    return out;
  }

  out.push(el('div', { className: 'review-opts' }, tagSel, starBox));
  out.push(el('div', { className: 'review-start' },
    el('button', { type: 'button', className: 'primary big', disabled: !learn.length, textContent: `↻ Bilmədiklərimi təkrarla (${learn.length})`, onclick: () => startReview(learn) }),
    el('button', { type: 'button', className: 'big', disabled: !pool.length, textContent: `▶ Bütün kartlar (${pool.length})`, onclick: () => startReview(pool) }),
  ));

  out.push(el('h3', { textContent: 'Bilmədiklərim' }));
  if (learn.length) {
    out.push(el('ul', { className: 'list' }, ...learn.sort((a, b) => (b.misses || 0) - (a.misses || 0)).map(it => renderItem(it))));
  } else {
    out.push(el('p', { className: 'muted', textContent: 'Burada “Bilmirdim” dediyiniz kartlar görünəcək.' }));
  }
  return out;
}

function reviewCardView() {
  const it = byId(rv.queue[rv.i]);
  if (!it || it.deleted || !isCard(it)) { rv.i++; return rv.i < rv.queue.length ? reviewCardView() : reviewSummaryView(); }

  const card = el('div', { className: 'card' + (rv.revealed ? ' revealed' : ''), tabIndex: 0, onclick: revealCard });
  card.append(el('p', { className: 'card-q' }, rv.revealed ? textWithCloze(it.text, []) : cardFront(it)));
  if (rv.revealed) {
    if (it.answer) card.append(el('p', { className: 'card-a', textContent: it.answer }));
    const meta = [it.source, ...(it.tags || []).map(t => '#' + t)].filter(Boolean).join(' · ');
    if (meta) card.append(el('p', { className: 'meta', textContent: meta }));
    if (it.note) card.append(el('p', { className: 'note', textContent: it.note }));
    if (it.images?.length) card.append(el('div', { className: 'thumbs' },
      ...it.images.map(p => thumb(p, { onclick: e => { e.stopPropagation(); openLightbox(p); } }))));
  } else {
    card.append(el('p', { className: 'tap-hint', textContent: 'Cavabı görmək üçün toxunun' }));
  }

  return [
    el('div', { className: 'review-bar' },
      el('span', { className: 'muted', textContent: `${rv.i + 1} / ${rv.queue.length}` }),
      el('div', { className: 'progress' }, el('div', { style: `width:${(rv.i / rv.queue.length) * 100}%` })),
      el('button', { type: 'button', className: 'small', textContent: 'Bitir', onclick: endReview }),
    ),
    card,
    rv.revealed
      ? el('div', { className: 'answer-btns' },
          el('button', { type: 'button', className: 'big no', textContent: '✗ Bilmirdim', onclick: () => answerCard(false) }),
          el('button', { type: 'button', className: 'big yes', textContent: '✓ Bilirdim', onclick: () => answerCard(true) }))
      : el('div', { className: 'answer-btns' },
          el('button', { type: 'button', className: 'big primary', textContent: 'Cavabı göstər', onclick: revealCard })),
  ];
}

function reviewSummaryView() {
  const missed = rv.missed.map(byId).filter(i => i && !i.deleted);
  return [el('div', { className: 'card summary' },
    el('h2', { textContent: 'Bitdi!' }),
    el('p', {}, el('span', { className: 'yes-text', textContent: `✓ Bildin: ${rv.known}` }), '   ',
      el('span', { className: 'no-text', textContent: `✗ Bilmədin: ${missed.length}` })),
    missed.length ? el('p', { className: 'muted', textContent: 'Bilmədikləriniz “Bilmədiklərim” bölməsinə düşdü.' }) : null,
    el('div', { className: 'review-start' },
      missed.length ? el('button', { type: 'button', className: 'primary big', textContent: `↻ Bilmədiklərimi yenidən (${missed.length})`, onclick: () => startReview(missed) }) : null,
      el('button', { type: 'button', className: 'big', textContent: 'Bağla', onclick: endReview }),
    ),
  )];
}
