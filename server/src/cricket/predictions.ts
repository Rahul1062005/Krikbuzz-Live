import type { PredictionBucket } from '../types.js';

export const PREDICTION_BUCKETS: readonly PredictionBucket[] = ['0-5', '6-10', '11+'] as const;

const BUCKET_INDEX: Record<PredictionBucket, number> = {
  '0-5': 0,
  '6-10': 1,
  '11+': 2,
};

export function getBucketForRuns(runs: number): PredictionBucket {
  if (runs <= 5) return '0-5';
  if (runs <= 10) return '6-10';
  return '11+';
}

export function scorePrediction(
  predicted: PredictionBucket,
  actualRuns: number,
): { actualBucket: PredictionBucket; points: 0 | 3 | 10 } {
  const actualBucket = getBucketForRuns(Math.max(0, Math.floor(actualRuns)));
  const distance = Math.abs(BUCKET_INDEX[predicted] - BUCKET_INDEX[actualBucket]);
  const points: 0 | 3 | 10 = distance === 0 ? 10 : distance === 1 ? 3 : 0;
  return { actualBucket, points };
}
