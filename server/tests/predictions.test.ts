import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getBucketForRuns, scorePrediction } from '../src/cricket/predictions.js';

describe('prediction bucket classification and scoring', () => {
  it('maps runs to buckets accurately', () => {
    assert.equal(getBucketForRuns(0), '0-5');
    assert.equal(getBucketForRuns(5), '0-5');
    assert.equal(getBucketForRuns(6), '6-10');
    assert.equal(getBucketForRuns(10), '6-10');
    assert.equal(getBucketForRuns(11), '11+');
    assert.equal(getBucketForRuns(24), '11+');
  });

  it('awards 10 for exact, 3 for adjacent, 0 for opposite', () => {
    assert.deepEqual(scorePrediction('0-5', 4), { actualBucket: '0-5', points: 10 });
    assert.deepEqual(scorePrediction('6-10', 8), { actualBucket: '6-10', points: 10 });
    assert.deepEqual(scorePrediction('11+', 15), { actualBucket: '11+', points: 10 });

    assert.deepEqual(scorePrediction('0-5', 7), { actualBucket: '6-10', points: 3 });
    assert.deepEqual(scorePrediction('6-10', 2), { actualBucket: '0-5', points: 3 });
    assert.deepEqual(scorePrediction('6-10', 12), { actualBucket: '11+', points: 3 });
    assert.deepEqual(scorePrediction('11+', 9), { actualBucket: '6-10', points: 3 });

    assert.deepEqual(scorePrediction('0-5', 14), { actualBucket: '11+', points: 0 });
    assert.deepEqual(scorePrediction('11+', 3), { actualBucket: '0-5', points: 0 });
  });
});
