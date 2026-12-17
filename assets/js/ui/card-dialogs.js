export function createCardDialogs({els,state,matchesQuery,getAllNeighborCount,applyFiltersAndRender,stripLeadingTitleHeading,getBodyAfterMeta,escapeHtml,selectNode}) {
    function performTopbarSearch() {
      const query = String(els.topbarSearchInput?.value || '').trim();
      if (!query) {
        els.searchModalSummary.textContent = '請先輸入關鍵字。';
        els.searchModalResults.innerHTML = '<div class="empty">請先輸入關鍵字。</div>';
        els.searchModal.classList.add('show');
        return;
      }

      const q = query.toLowerCase();
      const results = (state.nodes || []).filter(node => matchesQuery(node, q));
      results.sort((a, b) => {
        const aTitle = a.title.toLowerCase().includes(q) ? 1 : 0;
        const bTitle = b.title.toLowerCase().includes(q) ? 1 : 0;
        if (aTitle !== bTitle) return bTitle - aTitle;
        return getAllNeighborCount(b) - getAllNeighborCount(a);
      });

      state.searchQuery = query;
      if (els.searchInput) els.searchInput.value = query;
      applyFiltersAndRender();

      els.searchModalSummary.textContent = `「${query}」共找到 ${results.length} 筆結果。`;
      if (!results.length) {
        els.searchModalResults.innerHTML = '<div class="empty">找不到符合內容。</div>';
      } else {
        els.searchModalResults.innerHTML = results.slice(0, 80).map(node => {
          const rawText = stripLeadingTitleHeading(getBodyAfterMeta(node.rawContent || node.content || ''), node.title)
            .replace(/\s+/g, ' ')
            .trim();
          const snippet = escapeHtml(rawText.slice(0, 140) || '（無內容）');
          const typeLabel = escapeHtml(state.typeConfig[node.type]?.label || '卡片');
          return `
            <div class="search-result-item" data-node-id="${escapeHtml(node.id)}">
              <div class="search-result-title">${escapeHtml(node.title)}</div>
              <div class="search-result-meta">${typeLabel} ・ ${escapeHtml(node.folder || 'root')}</div>
              <div class="search-result-snippet">${snippet}${rawText.length > 140 ? '…' : ''}</div>
            </div>
          `;
        }).join('');

        els.searchModalResults.querySelectorAll('[data-node-id]').forEach(el => {
          el.addEventListener('click', () => {
            const nodeId = el.getAttribute('data-node-id');
            if (!nodeId) return;
            selectNode(nodeId, false);
            closeSearchModal();
          });
        });
      }

      els.searchModal.classList.add('show');
    }

    function closeSearchModal() {
      els.searchModal?.classList.remove('show');
    }

    function getTypeLabel(type) {
      return state.typeConfig[type]?.label || type || '—';
    }

    function openCardListModal() {
      const nodes = [...state.nodes].sort((a, b) => {
        const aTitle = String(a.title || '');
        const bTitle = String(b.title || '');
        return aTitle.localeCompare(bTitle, 'zh-Hant');
      });

      els.cardListSummary.textContent = nodes.length
        ? `目前共讀取 ${nodes.length} 張卡片。點擊任一卡片可選取並在右欄顯示。`
        : '尚未讀取卡片。';

      if (!nodes.length) {
        els.cardListResults.innerHTML = '<div class="empty">尚未讀取卡片。請先從設定面板選取 Markdown 資料夾。</div>';
      } else {
        els.cardListResults.innerHTML = `
          <div class="card-list-table-wrap">
            <table class="card-list-table">
              <thead>
                <tr>
                  <th style="width: 28%;">ID</th>
                  <th>標題</th>
                  <th style="width: 18%;">類型</th>
                </tr>
              </thead>
              <tbody>
                ${nodes.map(node => `
                  <tr data-card-id="${escapeHtml(node.id)}">
                    <td class="card-list-id">${escapeHtml(node.id || '—')}</td>
                    <td>${escapeHtml(node.title || '未命名卡片')}</td>
                    <td>${escapeHtml(getTypeLabel(node.type))}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        `;

        els.cardListResults.querySelectorAll('[data-card-id]').forEach(row => {
          row.addEventListener('click', () => {
            const nodeId = row.getAttribute('data-card-id');
            if (nodeId && state.nodeMap.has(nodeId)) {
              selectNode(nodeId, false);
              closeCardListModal();
            }
          });
        });
      }

      els.cardListModal.classList.add('show');
    }

    function closeCardListModal() {
      els.cardListModal?.classList.remove('show');
    }


    function getCardTotalLinkCount(node) {
      const outgoingCount = Array.isArray(node.outgoing) ? node.outgoing.length : Number(node.refCount || 0);
      const incomingCount = Array.isArray(node.incoming) ? node.incoming.length : Number(node.citeCount || 0);
      return outgoingCount + incomingCount;
    }

    function openLinkStatsModal() {
      const totalCards = state.nodes.length;
      const linkCounts = state.nodes.map(node => getCardTotalLinkCount(node));
      const denseCards = linkCounts.filter(count => count > 5).length;
      const linkedCards = linkCounts.filter(count => count > 0).length;
      const unlinkedCards = Math.max(0, totalCards - linkedCards);
      const completionRate = totalCards ? linkedCards / totalCards : 0;
      const completionText = `${(completionRate * 100).toFixed(1)}%`;

      els.linkStatsSummary.textContent = totalCards
        ? `目前共讀取 ${totalCards} 張卡片；完成率為 ${completionText}。`
        : '尚未讀取卡片。';

      if (!totalCards) {
        els.linkStatsResults.innerHTML = '<div class="empty">尚未讀取卡片。請先從設定面板選取 Markdown 資料夾。</div>';
      } else {
        els.linkStatsResults.innerHTML = `
          <div class="link-stats-grid">
            <div class="link-stat-box">
              <div class="value">${denseCards}</div>
              <div class="label">密集連結卡片數<br>總連結 &gt; 5</div>
            </div>
            <div class="link-stat-box">
              <div class="value">${linkedCards}</div>
              <div class="label">有連結卡片數<br>至少有 1 個入鏈或出鏈</div>
            </div>
            <div class="link-stat-box">
              <div class="value">${unlinkedCards}</div>
              <div class="label">未連結卡片數<br>沒有入鏈也沒有出鏈</div>
            </div>
            <div class="link-stat-box">
              <div class="value">${completionText}</div>
              <div class="label">完成率<br>有連結卡片數 ÷ 總卡片數</div>
            </div>
          </div>
          <div class="link-stats-note">此處的「總連結」以每張卡片的出鏈數加上被引用數計算；互相引用會計為兩個方向的連結。</div>
        `;
      }

      els.linkStatsModal.classList.add('show');
    }

    function closeLinkStatsModal() {
      els.linkStatsModal?.classList.remove('show');
    }


return {performTopbarSearch,closeSearchModal,getTypeLabel,openCardListModal,closeCardListModal,getCardTotalLinkCount,openLinkStatsModal,closeLinkStatsModal};
}
