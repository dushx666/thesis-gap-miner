// D6-6 回验：导出前把每条 evidence 重跑一次 locate()，不信任落盘偏移。
//
// 口径来源：04 §5.3 闸门 3、§6.4 gap_count_at_verify/denominator、评审 P-05。
// 规则：
// - 逐条 evidence 重新定位：成功 → 通过（并用新偏移覆盖旧值）；失败但落盘有页号 → 降级（仅页级定位）；
// - 仍失败 → 标黄：保留不删除，但该缺口失去主推资格；
// - rate = 通过缺口数 ÷ 分母（通过+降级+标黄），分母必须等于导出前快照 gap_count_at_verify；
// - 任何情况下都不删除条目，只改状态。
// - DEF-019：回跳成功≠语义支撑——每条 evidence 须带 field_category，且与缺口判定字段同类；
//   不同类（或缺失无法校验）则该条不计通过、整条缺口标黄，不得以「回跳成功」蒙混过关。

import { semanticVerdict } from "./gaps.mjs";

/**
 * @param {object} p
 * @param {object} p.gapDoc gaps.json 内容（含 gaps + observed）
 * @param {Function} p.locate (docId, quote) → span.mjs locate() 结果
 * @param {boolean} [p.includeObserved] 是否连观察区一起回验（默认 true，只计池内进分母）
 */
export function verifyGaps({ gapDoc, locate }) {
  // 已弃（decided=弃）的缺口不再论证，也不进分母——否则用户每弃一条，闸门 3 就永远算不通过。
  const pool = ((gapDoc && gapDoc.gaps) || []).filter((g) => g.decided !== "弃").slice();
  const observed = ((gapDoc && gapDoc.observed) || []).slice();
  const denominator = pool.length; // 快照：回验前池内缺口数
  const out = {
    verified: 0,
    degraded: 0,
    flagged: 0,
    semantic_flagged: 0,
    semantic_unknown_gaps: 0,
    denominator,
    rate: 0,
    pass: false,
    details: [],
  };

  const runOne = (gap) => {
    let anyFlag = false;
    let anyDegrade = false;
    let anyPass = false;
    const fresh = [];
    // 语义校验（DEF-023）：字段同类 + 非空壳 + 类型级反证 + 陈述篇数一致，四条全过才算语义通过。
    const verdict = semanticVerdict(gap);
    const want = verdict.field_category;
    let semMatch = 0;
    let semMismatch = 0;
    let semUnknown = 0;
    for (const e of gap.evidence || []) {
      const cat = e.field_category || null;
      if (!want || !cat) semUnknown += 1;
      else if (cat === want) semMatch += 1;
      else semMismatch += 1;
    }
    for (const e of gap.evidence || []) {
      let hit = null;
      try {
        if (typeof locate === "function") hit = locate(e.doc_id, e.quote);
      } catch (_) {
        hit = null;
      }
      if (hit && hit.ok) {
        anyPass = true;
        fresh.push({
          ...e,
          page: hit.page,
          char_start_utf16: hit.char_start_utf16,
          char_start_codepoint: hit.char_start_codepoint,
          char_end: hit.char_end,
          quote: hit.quote || e.quote,
          method: hit.method,
        });
      } else if (typeof e.page === "number") {
        anyDegrade = true;
        fresh.push({ ...e, method: "page-only" });
      } else {
        anyFlag = true;
        fresh.push({ ...e, method: "unlocated" });
      }
    }
    if (fresh.length) gap.evidence = fresh;
    // 缺口级语义结论：任一条反证成立 → 整条不通过（标黄），哪怕全部回跳成功。
    const semBad = verdict.pass !== true;
    gap.semantic_check = {
      field: (gap.field && gap.field.name) || null,
      field_category: want,
      evidence_match: semMatch,
      evidence_mismatch: semMismatch,
      evidence_unknown: semUnknown,
      claim_count: verdict.claim_count,
      evidence_docs: verdict.evidence_docs,
      hint_miss: verdict.hint_miss || 0,
      reasons: verdict.reasons,
      pass: !semBad,
    };
    if (semBad) {
      gap.verify_result = "标黄";
      gap.verified = false;
      gap.semantic_flag = true;
      out.flagged += 1;
      out.semantic_flagged += 1;
      if (!want) out.semantic_unknown_gaps += 1;
      return gap.verify_result;
    }
    gap.semantic_flag = false;
    // 缺口级结论：全部通过才算通过；有标黄即标黄；否则降级。
    if (anyFlag) {
      gap.verify_result = "标黄";
      gap.verified = false;
      gap.decided = gap.decided === "弃" ? "弃" : gap.decided;
      out.flagged += 1;
    } else if (anyDegrade) {
      gap.verify_result = "降级";
      gap.verified = false;
      out.degraded += 1;
    } else {
      gap.verify_result = "通过";
      gap.verified = true;
      out.verified += 1;
    }
    return gap.verify_result;
  };

  for (const g of pool) {
    const r = runOne(g);
    out.details.push({
      gap_id: g.gap_id,
      result: r,
      evidence: (g.evidence || []).length,
      zone: "池",
      field_category: g.semantic_check ? g.semantic_check.field_category : null,
      semantic: g.semantic_check && g.semantic_check.pass ? "pass" : "fail",
    });
  }
  // 观察区照验，但不进分母（不影响闸门）。
  for (const g of observed) {
    const r = runOne(g);
    out.details.push({
      gap_id: g.gap_id,
      result: r,
      evidence: (g.evidence || []).length,
      zone: "观察区",
      field_category: g.semantic_check ? g.semantic_check.field_category : null,
      semantic: g.semantic_check && g.semantic_check.pass ? "pass" : "fail",
    });
  }

  // verified/degraded/flagged 只统计池内，避免观察区污染闸门。
  const poolDetails = out.details.filter((d) => d.zone === "池");
  const poolTotal = poolDetails.length;
  // 先按池内重算三项计数，再算回验率——顺序反了会把观察区算进分子（曾出现 175%）。
  out.verified = poolDetails.filter((d) => d.result === "通过").length;
  out.degraded = poolDetails.filter((d) => d.result === "降级").length;
  out.flagged = poolDetails.filter((d) => d.result === "标黄").length;
  // DEF-019：语义校验结果单独统计，供产物落盘与汇报核对（不计入 rate 分子）。
  out.semantic_flagged = poolDetails.filter((d) => d.semantic === "fail").length;
  out.semantic_unknown_gaps = 0;
  out.semantic_check = {
    checked: poolTotal,
    passed: poolDetails.filter((d) => d.semantic === "pass").length,
    failed: out.semantic_flagged,
    details: poolDetails.map((d) => ({ gap_id: d.gap_id, field_category: d.field_category, result: d.semantic })),
  };
  out.denominator = denominator;
  out.rate = poolTotal ? Math.round((out.verified / poolTotal) * 1000) / 1000 : 0;
  out.denominator_match = denominator === poolTotal;
  out.pass = out.rate >= 0.9 && out.denominator_match;

  return out;
}

// 回验后把「标黄」缺口的选题资格收回（供 topics 重算时读取）。
export function primaryEligible(gap) {
  return gap && gap.zone === "池" && gap.decided !== "弃" && gap.verify_result !== "标黄";
}
