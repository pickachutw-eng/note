// Derivation direction is always source (premise) -> target (result).
// Store only the outgoing IDs on the source card; incoming is derived.
import { list } from '../exchange/schema.js';
import { replaceMeta } from '../markdown-editor.js?v=1.3.7';

export const derivationIds = raw => [...new Set(list(raw || '', 'noteDerivations').filter(Boolean))];

export function editDerivation(raw, targetId, remove = false) {
  const ids = derivationIds(raw);
  if (!targetId || (remove ? !ids.includes(targetId) : ids.includes(targetId))) return raw;
  return replaceMeta(raw, 'noteDerivations', JSON.stringify(
    remove ? ids.filter(id => id !== targetId) : [...ids, targetId]
  ));
}
