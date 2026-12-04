import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  classifyHook,
  extractHook,
  hookScore,
  parseVideoFacts,
  parseVtt,
  templateFor,
} from '../api/_lib/hook-extract.ts';

const vtt = readFileSync(new URL('./fixtures/hook-sample.vtt', import.meta.url), 'utf8');

test('parseVtt reads cues in order', () => {
  const cues = parseVtt(vtt);
  assert.ok(cues.length > 5);
  assert.equal(cues[0].start, 0);
  assert.ok(cues[0].text.startsWith('Well I guess shark'));
  for (let i = 1; i < cues.length; i++) assert.ok(cues[i].start >= cues[i - 1].start);
});

test('extractHook keeps only cues that start inside 3 seconds', () => {
  const hook = extractHook(parseVtt(vtt))!;
  assert.equal(hook.text, 'Well I guess shark wants everyone to get a new boneless vacuum cause now you can get Shark\'s best selling cordless vacuum on sale');
  assert.ok(!hook.text.includes('coupons on top'));
  assert.ok(hook.endSeconds <= 7);
});

test('extractHook returns null when nobody speaks early', () => {
  assert.equal(extractHook(parseVtt('WEBVTT\n\n00:00:05.000 --> 00:00:07.000\nso here is the thing about it')), null);
  assert.equal(extractHook([]), null);
});

test('extractHook trims long hooks on a word boundary', () => {
  const long = 'word '.repeat(80);
  const h = extractHook([{ start: 0, end: 2, text: long }])!;
  assert.ok(h.text.length <= 184);
  assert.ok(h.text.endsWith('...'));
  assert.ok(!/\bwor\.\.\.$/.test(h.text));
});

test('classifyHook by fixed rules', () => {
  assert.equal(classifyHook('I would never pay $230 for a Shark Air purifier.'), 'price-anchor');
  assert.equal(classifyHook('POV: you finally found the perfect gym bag'), 'pov');
  assert.equal(classifyHook('Why is nobody talking about this?'), 'secret');
  assert.equal(classifyHook('Why does my skin look like this?'), 'question');
  assert.equal(classifyHook('Stop buying cheap blenders'), 'warning');
  assert.equal(classifyHook('These coupons are insane right now'), 'deal');
  assert.equal(classifyHook('5 reasons you need this'), 'list');
  assert.equal(classifyHook('If you do 25 leg raises a day, your waist will get tighter.'), 'callout');
  assert.equal(classifyHook('Okay moms, let me put you on something.'), 'callout');
  assert.equal(classifyHook("I wanna show you something. Go like this."), 'demo');
  assert.equal(classifyHook("I get so many questions about the bras that I wear."), 'story');
  assert.equal(classifyHook('Not one, not two, not three, but six bags.'), 'deal');
  assert.equal(classifyHook('hello there friend'), 'other');
});

test('templateFor blanks dollars and percents, falls back to the type formula', () => {
  assert.equal(templateFor('I would never pay $230 for a purifier', 'price-anchor'), 'I would never pay [$X] for a purifier');
  assert.match(templateFor('Take 40% off today', 'deal'), /\[X%\]/);
  assert.equal(templateFor('hello there friend', 'other'), null);
  assert.match(templateFor('hello there friend', 'question')!, /\[product\]/i);
});

test('parseVideoFacts reads stats and the English caption link', () => {
  const item = {
    id: '7714844656600665374',
    desc: 'd',
    textLanguage: 'en',
    stats: { playCount: 6214, diggCount: 16, commentCount: 0, shareCount: 5 },
    video: {
      duration: 66,
      subtitleInfos: [
        { Format: 'webvtt', LanguageCodeName: 'spa-ES', Url: 'https://x.test/es', Source: 'ASR' },
        { Format: 'webvtt', LanguageCodeName: 'eng-US', Url: 'https://x.test/en', Source: 'ASR' },
      ],
    },
  };
  const html = `<html><script id="__UNIVERSAL_DATA_FOR_REHYDRATION__" type="application/json">${JSON.stringify({
    __DEFAULT_SCOPE__: { 'webapp.video-detail': { itemInfo: { itemStruct: item } } },
  })}</script></html>`;
  const f = parseVideoFacts(html)!;
  assert.equal(f.views, 6214);
  assert.equal(f.captions?.url, 'https://x.test/en');
  assert.equal(parseVideoFacts('<html></html>'), null);
});

test('hookScore: fresher and over-performing videos rank higher, outliers are capped', () => {
  const now = Date.parse('2026-12-04T00:00:00Z');
  const day = 86_400_000;
  const base = { views: 100_000, postedAt: new Date(now - 10 * day), now };
  assert.ok(hookScore({ ...base, postedAt: new Date(now - 5 * day) }) > hookScore(base));
  assert.ok(hookScore({ ...base, outlierRatio: 4 }) > hookScore({ ...base, outlierRatio: 1 }));
  assert.equal(hookScore({ ...base, outlierRatio: 50 }), hookScore({ ...base, outlierRatio: 5 }));
});
