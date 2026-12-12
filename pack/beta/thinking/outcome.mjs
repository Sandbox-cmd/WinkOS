// The thinking page, a beta: what came out of one session on the page, as a short page kept in the
// idea's folder beside the session's recording (thinking-page/<time>-outcome.md). It is the page's
// account, never the person's words: its header says it came from the thinking page, and every
// line typed or clicked on the page is quoted under a label saying Wink does not count it as theirs
// (only a line typed in Claude counts). Pure: it shapes the session it is handed and writes
// nothing.
//
//   outcome(session, { id, idea, name, ended, at }) -> text

const quote = (s) => JSON.stringify(String(s ?? ''));
const list = (rows, none) => (rows.length ? rows.map((r) => `- ${r}`).join('\n') : none);

// The pieces of one type on the board, in the order they came.
const pieces = (s, type) => s.order.map((id) => s.board.get(id)).filter((p) => p?.type === type);

// Who made a mark, from the events: a hand on the page, a line typed on the page, or a voice.
function byWhom(s, type, id) {
  const ev = s.events.findLast((e) => e.type === type && e.id === id);
  if (!ev) return '';
  if (ev.by !== 'you') return ` (by Wink's ${ev.voice ?? 'voices'})`;
  return ev.from === 'hand' ? ' (clicked on the page)' : ' (from a line typed on the page)';
}

function picked(s, type) {
  const p = pieces(s, type).find((x) => x.picked);
  return p ? `${quote(p.name)}${byWhom(s, 'pick', p.id)}` : 'none';
}

function struck(s) {
  return pieces(s, 'direction').filter((p) => p.struck).map((p) => `${quote(p.name)}` +
    `${p.struckWhy ? `, ${p.struckWhy}` : ''}${byWhom(s, 'strike', p.id)}`);
}

function evidence(s) {
  const rows = [];
  for (const id of s.order) {
    const p = s.board.get(id);
    if (!['clip', 'number'].includes(p?.type) || !p.checked) continue;
    const what = p.type === 'clip' ? quote(p.quote) : `${p.value}: ${p.what} (${quote(p.quote)})`;
    rows.push(`${what}, ${p.site}, ${p.url}`);
  }
  return rows;
}

// The person's lines typed on the page (the first is the spark, which came from Claude), and
// their hand's marks.
const typed = (s) => s.says.slice(1).map((x) => quote(x.text));
const clicked = (s) => s.events.filter((e) => e.by === 'you' && e.from === 'hand')
  .map((e) => `${e.type} ${quote(s.board.get(e.id)?.name ?? s.board.get(e.id)?.text ?? e.id)}`);

const ENDED = {
  go: 'A go was typed on the page, which ended the page.',
  stopped: 'Stopped by wink think stop in a terminal.',
  'the session ended': 'The Claude session that started it ended.',
  idle: 'Nothing happened on it for ten minutes.',
  fault: 'The page met a fault and ended.',
};

export function outcome(s, { id, idea, name, ended, at, recording }) {
  return [
    '---',
    `id: ${id}`,
    'type: thinking-page',
    'format: 1',
    `created: ${at}`,
    'source: the thinking page (a beta)',
    `idea: ${idea}`,
    `recording: ${recording}`,
    '---',
    `# What came out of the thinking page: ${name}`,
    '',
    'Written by the thinking page, a beta, from what its voices and the page put down. None of ' +
      'it is your words to Wink: only a line you type in Claude counts as yours.',
    '',
    '## Direction picked',
    picked(s, 'direction'),
    '',
    '## Version picked',
    picked(s, 'rough'),
    '',
    '## Directions struck',
    list(struck(s), 'none'),
    '',
    '## Checked evidence',
    'Quotes and figures the page opened their pages for and found there, with their addresses.',
    list(evidence(s), 'none'),
    '',
    '## Typed on the page, not counted as your words by Wink',
    list(typed(s), 'nothing'),
    '',
    '## Clicked on the page, not counted as your words by Wink',
    list(clicked(s), 'nothing'),
    '',
    '## How it ended',
    `${ENDED[ended] ?? ended} The thinking on this idea stays open: Wink makes nothing for it ` +
      'until you type go in Claude.',
    '',
  ].join('\n');
}
