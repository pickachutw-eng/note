// External organization proposals are independent of the owner's card record.
// Only an exact revision can populate fields; saving or moving the card retires it.
import { cleanGroupPath } from '../graph/group-colors.js';
import { relationsFor, normalizeReview, relationLimit } from './relationship-review.js';
const strings = v => Object.values(v || {}).filter(x => typeof x === 'string' && x.trim());
const types = ['概念卡','資料卡','問題卡','判斷卡'];
export function latestOrganization(row, proposals) {
  if (row?.status !== 'pending' || row.organizationConfirmed) return null;
  return Object.entries(proposals || {}).filter(([,p]) => p && p.baseRevision === row.revision && p.baseCreatedAt === row.createdAt &&
    Number.isFinite(p.updatedAt)).sort((a,b) => b[1].updatedAt-a[1].updatedAt || a[0].localeCompare(b[0]))[0]?.[1] || null;
}
export function organizationFields(row, proposals, { groupExists=()=>true, outgoingExists=()=>true, incomingExists=()=>true, suggestionsOnly=false } = {}) {
  const review = latestOrganization(row, proposals);
  const existing = relationsFor(row);
  const groups = strings(row?.suggestedGroups);
  const incoming = strings(row?.incomingLinks);
  const aiGroups = [], aiOutgoing = [], aiIncoming = [];
  let skipped = 0;
  if (review) {
    for (const path of strings(review.groups).map(cleanGroupPath)) {
      if (groups.includes(path)) continue;
      if (!path || !groupExists(path) || groups.length >= 32) { skipped++; continue; }
      groups.push(path); aiGroups.push(path);
    }
    for (const p of Object.values(review.outgoing || {})) {
      if (!p?.id) continue;
      if (suggestionsOnly) {
        if (outgoingExists(p.id)) aiOutgoing.push(p.id); else skipped++;
        continue;
      }
      const old = existing.find(r=>r.id===p.id);
      if (old) {
        // Legacy model proposals that nobody reviewed may now be prefilled;
        // an explicit owner rejection (relationReview) always wins.
        if (old.mode==='none' && !Object.values(row.relationReview || {}).some(r=>r.id===p.id) && outgoingExists(p.id)) {
          old.mode='link'; old.reason=p.reason; aiOutgoing.push(p.id);
        }
        continue;
      }
      if (!outgoingExists(p.id) || existing.length >= relationLimit) { skipped++; continue; }
      existing.push({id:p.id,reason:p.reason,mode:'link'}); aiOutgoing.push(p.id);
    }
    for (const p of Object.values(review.incoming || {})) {
      if (!p?.id) continue;
      if (suggestionsOnly) {
        if (incomingExists(p.id)) aiIncoming.push(p.id); else skipped++;
        continue;
      }
      if (incoming.includes(p.id)) continue;
      if (!incomingExists(p.id) || incoming.length >= relationLimit) { skipped++; continue; }
      incoming.push(p.id); aiIncoming.push(p.id);
    }
  }
  const aiType = !!review && types.includes(review.type) && review.type !== row.type;
  return {review,type:aiType?review.type:row?.type,groups,relations:normalizeReview(existing,{requireReason:false}),
    incoming,aiType,aiGroups,aiOutgoing,aiIncoming,skipped};
}
