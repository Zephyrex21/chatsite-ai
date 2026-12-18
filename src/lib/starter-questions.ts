// Use short, plain headings only. Never submit scraped text as a user prompt automatically.
export function starterQuestions(markdown: string, title: string | null) {
  const topics = [...markdown.slice(0, 40000).matchAll(/^#{1,4}\s+([^\n]{4,64})$/gm)]
    .map((m) => m[1]!.trim())
    .filter(
      (t) =>
        /^[\p{L}\p{N} ,.'-]+$/u.test(t) &&
        !/(menu|navigation|cookie|sign in|privacy|subscribe|footer|related links)/i.test(t),
    );
  if (title && !topics.length && title.length <= 64) topics.push(title);
  return [...new Set(topics)]
    .slice(0, 2)
    .map((t) => 'What does the page say about “' + t + '”?')
    .concat(['Which details are most important, and why?', 'What evidence does the page provide?']);
}
