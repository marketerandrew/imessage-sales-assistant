export type Clock = { now(): Date };

export function fixedClock(start: Date): Clock & { advance(milliseconds: number): void } {
  let time = start.getTime();
  if (!Number.isFinite(time)) throw new Error("Invalid clock start");
  return {
    now: () => new Date(time),
    advance(milliseconds: number) {
      const next = new Date(time + milliseconds).getTime();
      if (!Number.isSafeInteger(milliseconds) || milliseconds < 0 || !Number.isFinite(next)) {
        throw new Error("Invalid clock advance");
      }
      time = next;
    },
  };
}
