import assert from "node:assert/strict";
import { test } from "node:test";
import { metrics, aggregate, validateRanking } from "../qualification/discovery-metrics.mjs";

const historical = {tp:39, fp:14, unjudged:19, generatedPositive:60, positives:60, negatives:108};
const empty = {tp:0, fp:0, unjudged:0, generatedPositive:0, positives:0, negatives:0};
const candidate = {pair:["a","b"], score:0.7};
const generated = {...candidate, excluded:false};
const protocol = {budget:12, threshold:0.35};

test("held-out metrics expose exact denominators and uncertainty", () => {
  const m=metrics(historical);
  assert.equal(m.reviews,72);
  assert.equal(m.recall,39/60);
  assert.equal(m.precision,39/53);
  assert.equal(m.judgmentCoverage,53/72);
  assert.equal(m.precisionLowerBound,39/72);
  assert.equal(m.precisionUpperBound,58/72);
  assert.equal(m.reviewsPerHit,72/39);
  assert.ok(Math.abs(m.f1-0.6902654867256637)<1e-12);
});

test("undefined precision or recall is not a zero success rate", () => {
  const m=metrics(empty);
  for(const key of ["recall","precision","f1","candidateRecall","judgmentCoverage","precisionLowerBound","precisionUpperBound","reviewsPerHit"]) assert.equal(m[key],null);
  const none=metrics({...empty,positives:3,generatedPositive:3,unjudged:2});
  assert.equal(none.recall,0);
  assert.equal(none.precision,null);
  assert.equal(none.f1,null);
  assert.equal(none.precisionLowerBound,0);
  assert.equal(none.precisionUpperBound,1);
});

test("micro totals and macro contributor counts remain distinct", () => {
  const a=aggregate([historical,empty,{...empty,tp:1,generatedPositive:1,positives:1}]);
  assert.equal(a.micro.recall,40/61);
  assert.equal(a.micro.reviews,73);
  assert.equal(a.macro.recall,(39/60+1)/2);
  assert.equal(a.macroContributors.recall,2);
  assert.equal(a.macroContributors.precision,2);
});

test("invalid count relationships fail rather than fabricate rates", () => {
  assert.throws(()=>metrics({...historical,tp:61}),/positive counts/);
  assert.throws(()=>metrics({...historical,fp:109}),/negative counts/);
  assert.throws(()=>metrics({...historical,unjudged:-1}),/Invalid count/);
});

test("rank integrity accepts eligible unique generated pairs", () => {
  validateRanking([candidate],[generated],protocol);
  validateRanking([],[],protocol);
});

test("rank integrity refuses duplicate unordered pairs and self pairs", () => {
  assert.throws(()=>validateRanking([candidate,{...candidate,pair:["b","a"]}],[generated],protocol),/Duplicate ranked/);
  assert.throws(()=>validateRanking([],[generated,{...generated,pair:["b","a"]}],protocol),/Duplicate generated/);
  assert.throws(()=>validateRanking([],[{...generated,pair:["a","a"]}],protocol),/Invalid pair/);
});

test("rank integrity refuses suppression, missing generation, budget and invalid ordering", () => {
  assert.throws(()=>validateRanking([candidate],[{...generated,excluded:true}],protocol),/suppressed/);
  assert.throws(()=>validateRanking([candidate],[generated],{...protocol,suppressed:[["b","a"]]}),/suppressed/);
  assert.throws(()=>validateRanking([candidate],[],protocol),/ungenerated/);
  assert.throws(()=>validateRanking([candidate],[generated],{...protocol,budget:0}),/budget/);
  assert.throws(()=>validateRanking([candidate],[generated],{...protocol,threshold:0.8}),/floor/);
  const next={pair:["c","d"],score:0.9};
  assert.throws(()=>validateRanking([candidate,next],[generated,{...next,excluded:false}],protocol),/order/);
});

test("unavailable judgments and modified rankings remain explicit", () => {
  const result = aggregate([empty]);
  assert.equal(result.macro.recall, null);
  assert.equal(result.macroContributors.recall, 0);
  assert.throws(() => validateRanking([{...candidate,score:0.9}], [generated],protocol), /score/);
  assert.throws(() => validateRanking([candidate], [generated],{...protocol, suppressed:[["b","a"]]}), /suppressed/);
  assert.throws(() => metrics({...historical, generatedPositive:38}), /positive counts/);
});
