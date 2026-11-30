export function indexQuestions(documents) {
  return new Map([...documents].map(([id, doc]) => [id, doc.blocks
    .filter(([kind]) => kind === 'choice')
    .map(([, start, end, styles]) => {
      const reference = styles.find(([, , style]) => style === 'source-ref');
      const body = reference?.[1] ?? start;
      const answer = styles.find(([, , style]) => style.includes('choice-answer'))?.[0] ?? end;
      const title = doc.text.slice(body, answer).trim() || doc.text.slice(start, body).trim();
      return {id: `${id}-${start}`, document: id, start, body, end, answer, title, text: doc.text};
    })
  ]));
}

export function indexTemplateQuestions(documents) {
  return new Map([...documents].map(([id, doc]) => [id, doc.topics.flatMap(topic => {
    const blocks = doc.blocks.slice(topic.first, topic.last);
    const rows = blocks.filter(([kind]) => kind === 'question');
    const lastQuestion = rows.at(-1);
    if (!lastQuestion) return [];
    const answer = blocks.find(([, start]) => start > lastQuestion[2])?.[1] ?? lastQuestion[2];
    const answerEnd = blocks.at(-1)[2];
    return rows.map(([, start, end, , , body]) => ({
      id: `${id}-${start}`, document: id, start, body, end, answer, answerEnd,
      title: doc.text.slice(body, end), text: doc.text
    }));
  })]));
}

export function questionRanges(questions, range) {
  return (questions.get(range.document) ?? []).flatMap(question => {
    const start = Math.max(range.start, question.body);
    const end = Math.min(range.end, question.end);
    return start < end && question.text.slice(start, end).trim()
      ? [{document: range.document, start, end, question}]
      : [];
  });
}

export function groupQuestions(questions, excerpts) {
  const groups = new Map();
  for (const item of excerpts) {
    for (const range of questionRanges(questions, item)) {
      const {question} = range;
      if (!groups.has(question.id)) groups.set(question.id, {...question, ranges: [], created: 0});
      const group = groups.get(question.id);
      group.ranges.push({...item, start: range.start, end: range.end});
      group.created = Math.max(group.created, item.created);
    }
  }
  return [...groups.values()].sort((a, b) => b.created - a.created || a.start - b.start);
}

const punctuation = /\p{P}/u;
const openingPunctuation = /[\p{Ps}\p{Pi}]/u;

export function excerptText(question) {
  const ranges = [...question.ranges].sort((a, b) => a.start - b.start);
  const keepAnswerPunctuation = ranges.some(range => range.end > question.answer);
  let rangeIndex = 0;
  let result = '';
  let gap = false;
  for (let offset = question.body; offset < question.end; offset++) {
    const char = question.text[offset];
    while (ranges[rangeIndex]?.end <= offset) rangeIndex++;
    const selected = ranges[rangeIndex]?.start <= offset;
    if (/\s/u.test(char)) {
      gap = true;
    } else if ((selected || (keepAnswerPunctuation && offset >= question.answer)) && punctuation.test(char)) {
      if (openingPunctuation.test(char)) {
        if (gap && result) result += ' ';
        gap = false;
      }
      result += char;
    } else if (selected) {
      if (gap && result && !openingPunctuation.test(result.at(-1))) result += ' ';
      result += char;
      gap = false;
    } else {
      gap = true;
    }
  }
  return result;
}
