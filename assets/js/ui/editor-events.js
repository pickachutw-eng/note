export function bindEditorTitle({root,state,currentNodeId,displayH1Title,updateDetailField}) {
  const h1TitleInput = root.querySelector('[data-editor-id="detailH1TitleInput"]');
  const commitH1Title = () => {
    if (!h1TitleInput) return;
    const nextTitle = String(h1TitleInput.value || '').trim();
    if (!nextTitle) {
      h1TitleInput.value = state.nodeMap.get(currentNodeId)?.title || displayH1Title;
      return;
    }
    if (nextTitle !== state.nodeMap.get(currentNodeId)?.title) updateDetailField(currentNodeId, 'title', nextTitle);
  };
  h1TitleInput?.addEventListener('blur', commitH1Title);
  h1TitleInput?.addEventListener('keydown', e => {
    if (e.key === 'Enter') {
      e.preventDefault();
      h1TitleInput.blur();
    }
    if (e.key === 'Escape') {
      h1TitleInput.value = state.nodeMap.get(currentNodeId)?.title || displayH1Title;
      h1TitleInput.blur();
    }
  });


return h1TitleInput;
}
export function rankMentionCards(nodes,currentNodeId,q,parseMetaValue) {
return nodes.filter(card=>card?.title&&card.id!==currentNodeId).map(card=>{
      const title=card.title.toLowerCase(),aliases=[card.id,card.path?.split('/').pop(),parseMetaValue(card.rawContent||'','aliases')].join(' ').toLowerCase();
      const score=!q?1:title===q?6:title.startsWith(q)?5:title.includes(q)?4:aliases.includes(q)?3:String(card.content||'').toLowerCase().includes(q)?2:0;
      return {card,score};
    }).filter(item=>item.score).sort((a,b)=>b.score-a.score).slice(0,8).map(item=>item.card);
}
