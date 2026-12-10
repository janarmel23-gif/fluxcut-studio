import { test } from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.mjs';
installDom();
const R = await import('../js/core/review.js');

const proj = () => ({ id: 'prj1', name: 'Cut', settings: { fps: 25, width: 1920, height: 1080 }, markers: [], comments: [] });

test('merge: new comments added, nothing duplicated, replies combined, newer edit wins', () => {
  const p = proj();
  const a = R.newComment({ t: 1, author: 'Editor', text: 'Trim this', now: 100 });
  p.comments.push(a);
  // the reviewer got a copy, replied, and added a note
  const theirs = structuredClone(p.comments);
  theirs[0].replies.push(R.newReply({ author: 'Client', text: 'Yes please', now: 200 }));
  theirs.push(R.newComment({ t: 4.5, author: 'Client', text: 'Logo too small', drawing: [{ color: '#f43f5e', width: 4, pts: [[0.1, 0.1], [0.2, 0.3]] }], now: 210 }));
  // meanwhile the editor replied too and resolved it
  p.comments[0].replies.push(R.newReply({ author: 'Editor', text: 'Done', now: 150 }));
  p.comments[0].resolved = true; p.comments[0].updated = 300;
  const r = R.mergeComments(p, theirs);
  assert.deepEqual(r, { added: 1, updated: 0, replies: 1 });
  assert.equal(p.comments.length, 2);
  assert.deepEqual(p.comments[0].replies.map((x) => x.text), ['Done', 'Yes please'], 'replies kept, in time order');
  assert.equal(p.comments[0].resolved, true, 'older copy does not undo the resolve');
  // merging the same file again changes nothing
  assert.deepEqual(R.mergeComments(p, theirs), { added: 0, updated: 0, replies: 0 });
  // a newer edit from the reviewer wins
  const edit = structuredClone(p.comments[1]); edit.text = 'Logo much too small'; edit.updated = 999;
  assert.equal(R.mergeComments(p, [edit]).updated, 1);
  assert.equal(p.comments[1].text, 'Logo much too small');
  assert.equal(p.comments[1].drawing[0].pts.length, 2);
});

test('merge: deleted stay deleted; junk from a file is cleaned', () => {
  const p = proj(); p.deletedComments = ['cmt_gone'];
  const r = R.mergeComments(p, [
    { id: 'cmt_gone', t: 1, text: 'old' }, null, { id: 5, t: 1 }, { id: 'x', t: 'nan' },
    { id: 'cmt_ok', t: -3, text: 'a'.repeat(5000), author: '', drawing: [{ color: 'javascript:alert(1)', width: 999, pts: [[0, 0], ['a', 1], [1, 1]] }], replies: [{ id: 'r', text: 'hi' }, 'bad'] },
  ]);
  assert.equal(r.added, 1);
  const c = p.comments[0];
  assert.equal(c.t, 0); assert.equal(c.text.length, 4000); assert.equal(c.author, 'Reviewer');
  assert.equal(c.drawing[0].color, '#f43f5e'); assert.equal(c.drawing[0].width, 40); assert.equal(c.drawing[0].pts.length, 2);
  assert.equal(c.replies.length, 1);
});

test('review package round trip and friendly errors', () => {
  const p = proj(); p.comments.push(R.newComment({ t: 2, text: 'hi' }));
  const text = JSON.stringify(R.reviewPackage(p, { author: 'Ed' }));
  const j = R.parseReview(text);
  assert.equal(j.project.id, 'prj1'); assert.equal(j.project.fps, 25); assert.equal(j.comments.length, 1);
  assert.throws(() => R.parseReview('nope'), /not a review file/);
  assert.throws(() => R.parseReview('{"a":1}'), /not a FluxCut review file/);
});

test('CSV and markers', () => {
  const p = proj();
  p.comments.push(R.newComment({ t: 61.48, author: 'Ann', text: 'Color, "too warm"', now: 1 }));
  const c2 = R.newComment({ t: 2, author: 'Bo', text: '=SUM(A1)', now: 2 }); c2.resolved = true; c2.replies.push(R.newReply({ author: 'Ed', text: 'fixed' })); p.comments.push(c2);
  const csv = R.commentsCSV(p).trim().split('\r\n');
  assert.equal(csv.length, 3);
  assert.equal(csv[1], `00:00:02:00,,Bo,"'=SUM(A1)",Resolved,Ed: fixed,`, 'formula injection is neutralised');
  assert.equal(csv[2], '00:01:01:12,,Ann,"Color, ""too warm""",Open,,');
  assert.equal(R.commentsToMarkers(p), 1, 'only open comments');
  assert.equal(p.markers[0].time, 61.48); assert.equal(p.markers[0].type, 'marker');
  assert.equal(R.commentsToMarkers(p), 0, 'no duplicates');
});

test('commentAt: frame or range', () => {
  assert.ok(R.commentAt({ t: 1, tEnd: null }, 1.01, 30));
  assert.ok(!R.commentAt({ t: 1, tEnd: null }, 1.05, 30));
  assert.ok(R.commentAt({ t: 1, tEnd: 3 }, 2.2, 30));
  assert.ok(!R.commentAt({ t: 1, tEnd: 3 }, 3.2, 30));
});

test('Ask AI: “comment: …” is a review comment, not something else', async () => {
  const { parseCommand } = await import('../js/ai/command.js');
  for (const s of ['comment: logo too small', 'add a comment, the cut is late', 'note - fix the color here']) assert.equal(parseCommand(s)[0]?.cmd?.id, 'comment', s);
  assert.notEqual(parseCommand('remove the comments section')[0]?.cmd?.id, 'comment');
});
