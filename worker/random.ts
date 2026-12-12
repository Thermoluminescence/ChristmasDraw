function randomWord() {
  return crypto.getRandomValues(new Uint32Array(1))[0];
}

export function randomBelow(bound: number, nextWord = randomWord) {
  const ceiling = 0x100000000 - (0x100000000 % bound);
  let word: number;
  do { word = nextWord(); } while (word >= ceiling);
  return word % bound;
}

export function derangement<T>(participants: readonly T[]): T[] {
  if (participants.length < 2) throw new RangeError('At least two participants are required');
  const words = new Uint32Array(128);
  let cursor = words.length;
  function nextWord() {
    if (cursor === words.length) {
      crypto.getRandomValues(words);
      cursor = 0;
    }
    return words[cursor++];
  }
  while (true) {
    const shuffled = participants.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomBelow(i + 1, nextWord);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled.every((value, i) => value !== participants[i])) return shuffled;
  }
}
