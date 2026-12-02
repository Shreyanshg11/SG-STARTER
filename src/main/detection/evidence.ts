/** Collects the signals behind a detection so confidence is explainable: every point has a reason. */
export class Evidence {
  private items: { text: string; points: number }[] = [];

  add(text: string, points: number): this {
    this.items.push({ text, points });
    return this;
  }
  addIf(condition: unknown, text: string, points: number): this {
    return condition ? this.add(text, points) : this;
  }
  get confidence(): number {
    return Math.max(0, Math.min(99, this.items.reduce((sum, i) => sum + i.points, 0)));
  }
  get reasons(): string[] {
    return this.items.map((i) => `${i.text} (${i.points > 0 ? "+" : ""}${i.points})`);
  }
}
