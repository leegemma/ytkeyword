const { test } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { runInNewContext } = require('node:vm');
const { metrics, compare } = runInNewContext(
  readFileSync(require.resolve('../video-insights.js'), 'utf8') + '\nVideoInsights'
);
const published = '2026-01-01T00:00:00Z';
const at = Date.parse(published) + 1800000;
const channel = { subscriberCount: '1000', viewCount: '1000000', videoCount: '100' };
test('30분 된 영상의 시간당 환산, 100배 초과 성과, 참여율', () => {
  const m = metrics({ viewCount: '125000', likeCount: '5000', commentCount: '1250' }, channel, published, at);
  assert.equal(m.performance, 125);
  assert.equal(m.contribution, 12.5);
  assert.equal(m.recentPerformance, 125);
  assert.equal(m.vph, 250000);
  assert.equal(m.engagement, 5);
  assert.equal(m.likeRate, 4);
  assert.equal(m.commentRate, 1);
});
test('비공개와 0은 구분하고 분모가 0이면 비율을 계산하지 않는다', () => {
  const m = metrics({ viewCount: '50', likeCount: '0' }, { ...channel, hiddenSubscriberCount: true }, published, at);
  assert.equal(m.performance, null);
  assert.equal(m.likeRate, 0);
  assert.equal(m.commentRate, null);
  assert.equal(m.engagement, null);
  const zero = metrics({ viewCount: '0', likeCount: '0', commentCount: '0' }, channel, published, at);
  assert.equal(zero.performance, 0);
  assert.equal(zero.engagement, null);
  assert.equal(metrics({}, channel, published, at).vph, null);
  assert.equal(metrics({viewCount: '1'}, {}, published, Date.parse(published)).vph, null);
});
test('첫 기록과 측정 오류를 증감으로 해석하지 않는다', () => {
  const current = { at, views: 10 };
  assert.equal(compare(null, current), null);
  assert.equal(compare(current, current), null);
  assert.equal(compare({ at: at + 1, views: 0 }, current), null);
  assert.equal(compare({ at: at - 1, views: 100 }, { at, views: null }), null);
});
test('실측 구간 증가, 정체, 감소, 0회에서 시작한 증가', () => {
  const delta = (a, b) => compare({ at: at - 7200000, views: a }, { at, views: b });
  assert.equal(delta(200, 260).hourly, 30);
  assert.equal(delta(200, 260).percent, 30);
  assert.equal(delta(200, 200).delta, 0);
  assert.equal(delta(200, 100).percent, -50);
  assert.equal(delta(0, 40).delta, 40);
  assert.equal(delta(0, 40).percent, null);
});
