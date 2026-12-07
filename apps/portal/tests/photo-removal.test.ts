/** A photo added by mistake: the person who added it, until its step is finished. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mayRemovePhoto, photoStageOpen } from '../lib/workshop/photo-rules';

test('each stage stays open until its step is finished', () => {
  assert.equal(photoStageOpen('CHECK_IN', 'CHECKED_IN'), true);
  assert.equal(photoStageOpen('CHECK_IN', 'IN_PROGRESS'), false, 'check-in is finished once the work starts');
  assert.equal(photoStageOpen('WORK', 'AWAITING_PARTS'), true);
  assert.equal(photoStageOpen('WORK', 'COMPLETED'), false, 'the work is done');
  assert.equal(photoStageOpen('QUALITY', 'QUALITY_CHECK'), true);
  assert.equal(photoStageOpen('QUALITY', 'READY_FOR_COLLECTION'), false);
  assert.equal(photoStageOpen('COLLECTION', 'READY_FOR_COLLECTION'), true);
  assert.equal(photoStageOpen('COLLECTION', 'CHECKED_OUT'), false, 'collected: part of the record');
  for (const s of ['CHECK_IN', 'WORK', 'QUALITY', 'COLLECTION']) assert.equal(photoStageOpen(s, 'CANCELLED'), false, 'a cancelled job keeps its photos');
  assert.equal(photoStageOpen('SOMETHING', 'CHECKED_IN'), false);
});

test('only the person who added it', () => {
  const photo = { stage: 'CHECK_IN', takenById: 'u1' };
  assert.equal(mayRemovePhoto(photo, 'u1', 'CHECKED_IN'), true);
  assert.equal(mayRemovePhoto(photo, 'u2', 'CHECKED_IN'), false);
  assert.equal(mayRemovePhoto(photo, null, 'CHECKED_IN'), false);
  assert.equal(mayRemovePhoto({ stage: 'CHECK_IN', takenById: null }, 'u1', 'CHECKED_IN'), false);
  assert.equal(mayRemovePhoto(photo, 'u1', 'IN_PROGRESS'), false);
});
