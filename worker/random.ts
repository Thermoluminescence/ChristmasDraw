export function randomBelow(bound: number) {
  const ceiling = 0x100000000 - (0x100000000 % bound);
  const word = new Uint32Array(1);
  do { crypto.getRandomValues(word); } while (word[0] >= ceiling);
  return word[0] % bound;
}

export function derangement<T>(participants: readonly T[]): T[] {
  if (participants.length < 2) throw new RangeError('At least two participants are required');
  while (true) {
    const shuffled = participants.slice();
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = randomBelow(i + 1);
      [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    if (shuffled.every((value, i) => value !== participants[i])) return shuffled;
  }
}
