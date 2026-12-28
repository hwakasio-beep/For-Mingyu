import test from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLanguage,
  detectQuestion,
  isQuestion,
} from '../src/core/question-detector.ts';

test('detectLanguage: accurately identifies en, ja, zh, ko', () => {
  assert.equal(detectLanguage('Hello, how are you?'), 'en');
  assert.equal(detectLanguage('こんにちは、元気ですか？'), 'ja');
  assert.equal(detectLanguage('これはテストです'), 'ja');
  assert.equal(detectLanguage('你好，这是测试'), 'zh');
  assert.equal(detectLanguage('请问这个多少钱？'), 'zh');
  assert.equal(detectLanguage('안녕하세요 반갑습니다'), 'ko');
  assert.equal(detectLanguage(''), 'unknown');
});

test('isQuestion: handles explicit punctuation question marks', () => {
  assert.equal(isQuestion('Really?'), true);
  assert.equal(isQuestion('本当に？'), true);
  assert.equal(isQuestion('真的吗？'), true);
  assert.equal(isQuestion('정말요?'), true);
  assert.equal(isQuestion('Statement with no mark'), false);
});

test('isQuestion (English): detects WH-questions and auxiliary inversions without question mark', () => {
  // WH-questions
  assert.equal(isQuestion('What is your plan for next week'), true);
  assert.equal(isQuestion('Where should we meet tomorrow'), true);
  assert.equal(isQuestion('When will the build finish'), true);
  assert.equal(isQuestion('Why did this test fail'), true);
  assert.equal(isQuestion('How can we reduce the latency'), true);
  assert.equal(isQuestion('Who is responsible for this task'), true);

  // Auxiliary inversions
  assert.equal(isQuestion('Can you see my screen'), true);
  assert.equal(isQuestion('Could we discuss this after the talk'), true);
  assert.equal(isQuestion('Do you have any comments'), true);
  assert.equal(isQuestion('Does it support 16kHz audio'), true);
  assert.equal(isQuestion('Is this the final release'), true);
  assert.equal(isQuestion('Are there any other questions'), true);
  assert.equal(isQuestion('Will you join the discussion'), true);
  assert.equal(isQuestion('Have you tested this feature'), true);

  // Tag questions
  assert.equal(isQuestion('We should start now, right'), true);
});

test('isQuestion (English): correctly identifies plain statements as non-questions', () => {
  assert.equal(isQuestion('Good morning team and welcome to the presentation'), false);
  assert.equal(isQuestion('We completed all milestones ahead of schedule'), false);
  assert.equal(isQuestion('The OLED display guarantees crystal clear readability'), false);
  assert.equal(isQuestion('I will now demonstrate the next feature'), false);
  assert.equal(isQuestion('Our team is happy to announce the release'), false);
  assert.equal(isQuestion('This was an unexpected error in production'), false);
});

test('isQuestion (Japanese): detects question particles and interrogatives', () => {
  assert.equal(isQuestion('大丈夫ですか'), true);
  assert.equal(isQuestion('これは何ですか'), true);
  assert.equal(isQuestion('次の予定はどうですか'), true);
  assert.equal(isQuestion('行きますか'), true);
  assert.equal(isQuestion('どこに行きますか'), true);
  assert.equal(isQuestion('誰が担当ですか'), true);

  // Plain statements
  assert.equal(isQuestion('今日は良い天気です'), false);
  assert.equal(isQuestion('発表を始めます'), false);
  assert.equal(isQuestion('資料を共有しました'), false);
});

test('isQuestion (Chinese): detects question particles and interrogatives', () => {
  assert.equal(isQuestion('你好吗'), true);
  assert.equal(isQuestion('这个多少钱'), true);
  assert.equal(isQuestion('什么时候开始'), true);
  assert.equal(isQuestion('是不是这样'), true);
  assert.equal(isQuestion('可以吗'), true);
  assert.equal(isQuestion('你在哪里'), true);

  // Plain statements
  assert.equal(isQuestion('今天天气很好'), false);
  assert.equal(isQuestion('我们开始汇报'), false);
  assert.equal(isQuestion('我已经提交了代码'), false);
});

test('isQuestion (Korean): detects interrogative endings and words', () => {
  assert.equal(isQuestion('회의 시작할까요'), true);
  assert.equal(isQuestion('어디로 가면 될까요'), true);
  assert.equal(isQuestion('이게 맞습니까'), true);
  assert.equal(isQuestion('지금 몇시인가요'), true);

  // Plain statements
  assert.equal(isQuestion('발표를 시작하겠습니다'), false);
  assert.equal(isQuestion('지금 바로 공유하겠습니다'), false);
  assert.equal(isQuestion('준비가 완료되었습니다'), false);
});

test('detectQuestion: returns detailed metadata and confidence', () => {
  const qResult = detectQuestion('Can you hear me clearly?');
  assert.equal(qResult.isQuestion, true);
  assert.equal(qResult.detectedLanguage, 'en');
  assert.equal(qResult.confidence, 'high');

  const emptyResult = detectQuestion('   ');
  assert.equal(emptyResult.isQuestion, false);
  assert.equal(emptyResult.detectedLanguage, 'unknown');
});
