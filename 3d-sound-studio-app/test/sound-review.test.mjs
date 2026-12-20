import test from 'node:test';
import assert from 'node:assert/strict';
import { promptForAttempt, summariseReview, reviewPromptText } from '../src/agent/soundReview.ts';

const base = {
  name: 'Eule',
  prompt: 'owl hooting distant night',
  azimuth: -135,
  elevation: 25,
  distance: 6.4,
  gainDb: -18,
  spread: 20,
  attempt: 0,
};

test('a retry asks for a different take, not the same one', () => {
  const first = promptForAttempt(base.prompt, 0);
  const second = promptForAttempt(base.prompt, 1);
  assert.equal(first, base.prompt, 'the first attempt uses the plain prompt');
  assert.notEqual(second, first, 'a retry must differ, otherwise the owner hears the same clip');
  assert.ok(second.length <= 440, 'prompt must stay inside the API limit');
});

test('prompt length is capped even for long retries', () => {
  const long = 'x'.repeat(500);
  assert.ok(promptForAttempt(long, 3).length <= 440);
});

test('summary counts only accepted sounds as complete', () => {
  const candidates = [
    { ...base, id: 'a', status: 'accepted' },
    { ...base, id: 'b', status: 'accepted' },
    { ...base, id: 'c', status: 'failed', error: 'quota' },
  ];
  const summary = summariseReview(candidates);
  assert.equal(summary.accepted, 2);
  assert.equal(summary.failed, 1);
  assert.equal(summary.complete, true, 'decided + at least one accepted = complete');
  assert.deepEqual(summary.acceptedIds, ['a', 'b']);
});

test('an open candidate keeps the review incomplete', () => {
  const summary = summariseReview([
    { ...base, id: 'a', status: 'accepted' },
    { ...base, id: 'b', status: 'ready' },
  ]);
  assert.equal(summary.complete, false);
  assert.match(reviewPromptText(summary), /offen/);
});

test('nothing accepted is never complete', () => {
  const summary = summariseReview([{ ...base, id: 'a', status: 'failed' }]);
  assert.equal(summary.complete, false);
  assert.equal(summary.accepted, 0);
});

test('an empty review says so instead of pretending', () => {
  assert.match(reviewPromptText(summariseReview([])), /Keine/);
});
