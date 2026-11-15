// 트랙 A 계약 초안 context-routine-proposal 0.2.0의 예시 사본(2026-11-05, 합성 자료). 시험과 목업 확인에만 쓴다.
// 정본은 트랙 A 브랜치의 contracts/drafts/context-routine-proposal/examples.json이고, 모양이 바뀌면 여기도 맞춘다.
export const accumulationProposeExample = {
  proposalId: 'b9898845-6532-5ad7-a35e-b0f8628570e4', version: 1, status: 'proposed',
  place: { placeId: '1e36f671-3abb-5efd-9eaf-380f2fb69813', name: '합성 세차장', registeredCategory: null, category: null },
  explanation: { text: '합성 세차장에 보통 5주쯤마다 오셨어요(내 기록 기준 4회). 마지막 방문은 8월 1일이에요. 이 간격으로 챙겨 드릴까요?', source: 'template' },
  includesSynthetic: true, dataMode: 'test', createdAt: '2026-11-01T15:00:00.000Z', routineKind: 'accumulation', mode: 'propose',
  condition: { intervalDays: 35, thresholdSource: 'history', lastVisitAt: '2026-08-01T05:10:00.000Z', nextDueAt: '2026-09-05T05:10:00.000Z', choicesDays: null, timeZone: 'Asia/Seoul' },
  checkItems: ['interval_days'],
  basis: { registered: false, visitCount: 4, intervalsDays: [36, 34, 35], windowStart: '2026-04-18T05:05:00.000Z', windowEnd: '2026-11-01T15:00:00.000Z', evidenceCount: { primary: 6, supporting: 0 } },
};

export const accumulationAskExample = {
  proposalId: '5e7e4444-cfd0-576b-ac48-17de6b0e5737', version: 1, status: 'proposed',
  place: { placeId: 'cdd49bfc-4d89-5a7e-86e7-2b03fc649198', name: '합성 단골 마트', registeredCategory: 'DEFAULT', category: null },
  explanation: { text: '합성 단골 마트, 마지막 방문은 10월 17일이에요. 챙겨 드릴까요? 얼마마다 가시는지 골라 주세요.', source: 'template' },
  includesSynthetic: true, dataMode: 'test', createdAt: '2026-11-01T15:00:00.000Z', routineKind: 'accumulation', mode: 'ask',
  condition: { intervalDays: null, thresholdSource: null, lastVisitAt: '2026-10-17T02:00:00.000Z', nextDueAt: null, choicesDays: [14, 30, 90], timeZone: 'Asia/Seoul' },
  checkItems: ['interval_days'],
  basis: { registered: true, visitCount: 1, intervalsDays: [], windowStart: '2026-10-17T02:00:00.000Z', windowEnd: '2026-11-01T15:00:00.000Z', evidenceCount: { primary: 1, supporting: 1 } },
};

export const maintenanceProposeExample = {
  proposalId: '288ee5d8-8a46-5cb3-bc0e-aeb2f1e5ce36', version: 1, status: 'proposed',
  place: { placeId: '7bde3b94-654a-5239-8419-c6d11226560c', name: '합성 정비소', registeredCategory: null, category: 'maintenance' },
  explanation: { text: '지난 정비(5월 9일, 31,840km) 뒤 7,300km를 달렸어요. 기준(15,000km/12개월 중 먼저 오는 쪽)으로 보면 다음 엔진오일 교체는 2027년 5월쯤이에요. 챙겨 드릴까요? 출처: 현대자동차 취급설명서 일반 조건', source: 'template' },
  includesSynthetic: true, dataMode: 'test', createdAt: '2026-11-01T15:00:00.000Z', routineKind: 'maintenance', mode: 'propose',
  condition: { item: 'engine_oil', baselineAt: '2026-05-09T01:20:00.000Z', baselineOdometerKm: 31840.5, kmSinceBaseline: 7299.8, thresholdKm: 15000, thresholdMonths: 12, thresholdSource: 'official', source: '현대자동차 취급설명서 일반 조건', nextDueAt: '2027-05-09T01:20:00.000Z', dueBy: 'months', timeZone: 'Asia/Seoul' },
  checkItems: ['threshold'],
  basis: { answeredItem: 'engine_oil', windowStart: '2026-05-09T01:20:00.000Z', windowEnd: '2026-11-01T15:00:00.000Z', evidenceCount: { primary: 4, supporting: 3 } },
};
