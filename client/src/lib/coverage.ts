// "How many" lines that say what the number covers. A list served from a stored
// top-N must not call N the size of the universe: the creators header read
// "1,848 creators ranked" over 8 pages (400 rows), and every product category
// read "400 products" whatever it held.

/** "400 products" when the list is everything, "Top 400 of 56,046 products ranked" when it is a slice. */
export function coverageText(served: number, ranked: number | null | undefined, noun: string): string {
  const fmt = (n: number) => n.toLocaleString('en-US');
  if (ranked && ranked > served) return `Top ${fmt(served)} of ${fmt(ranked)} ${noun} ranked`;
  return `${fmt(served)} ${noun}`;
}
