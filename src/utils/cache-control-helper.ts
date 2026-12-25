const MAX_INTERVAL_SECONDS = 2_147_483_647;

export const ttlForEveryIntervalOf = (seconds: number) => {
  if (typeof seconds !== "number" || !Number.isFinite(seconds) || seconds < 1 || seconds > MAX_INTERVAL_SECONDS) {
    throw new RangeError(`Interval seconds must be a finite number between 1 and ${MAX_INTERVAL_SECONDS}`);
  }
  const interval = Math.floor(seconds);
  const now = Math.floor(Date.now() / 1000);
  const modulus = now % interval;
  return interval - modulus;
};

export const MAX_AGE_1_YEAR = `public, max-age=31536000`;
export const MAX_AGE_10_MINUTES = `public, max-age=600`;
export const MAX_AGE_4_HOURS = `public, max-age=14400`;
