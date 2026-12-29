import {buildAliasIndex,normalizeLinkKey,extractInternalLinks,extractDerivationLinks} from '../core/card-index.js';
import {exposeLegacyReferences} from '../core/legacy-references.js';
import {replaceMeta,editableBody} from '../markdown-editor.js?v=1.3.7';
import {list} from '../exchange/schema.js';
import {importMeta} from './candidate-source.js';
import {relationsFor,adoptedLinks,withRelationBody} from './relationship-review.js';

// Convert only already-adopted legacy links. AI suggestions are not adopted
// merely by opening, saving or batch moving a candidate.
export function candidateBody(row, nodes, relations = relationsFor(row)) {
  const source=importMeta(row);
  const adopted=adoptedLinks(relations);
  const derived=list(source?.meta||'', 'noteDerivations');
  if(!adopted.length&&!derived.length)return row.content||'';
  const aliases=buildAliasIndex([...nodes.values()]);
  const canonical=id=>nodes.has(id)?id:aliases.get(normalizeLinkKey(id))||id;
  const reviewedBody=withRelationBody(row.content||'',relations.map(r=>({...r,title:String(nodes.get(canonical(r.id))?.title||r.title||r.id).replace(/[\r\n]+/g,' ').slice(0,200)})));
  let raw='# '+row.title.replace(/[\r\n]/g,' ')+'\n\n'+reviewedBody;
  raw=replaceMeta(raw,'noteLinks',JSON.stringify(adopted));
  raw=replaceMeta(raw,'noteDerivations',JSON.stringify(derived));
  const node={id:source?.id||'',title:row.title,rawContent:raw};
  exposeLegacyReferences(node,nodes,aliases);
  return editableBody(node.rawContent,node.title);
}
export const advisoryRelations = relations => relations.map(r=>({...r,mode:'none'}));
export function bodyTargets(body, nodes) {
  const aliases=buildAliasIndex([...nodes.values()]);
  return [...new Set([...extractInternalLinks(body),...extractDerivationLinks(body)].map(id=>nodes.has(id)?id:aliases.get(normalizeLinkKey(id))||id))];
}
