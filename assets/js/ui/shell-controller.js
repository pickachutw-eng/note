export function createShellController({els,state,handleResize,scheduleDetailContentHeightAdjust,readFilesFromInput,performTopbarSearch,closeSearchModal,openCardListModal,closeCardListModal,openLinkStatsModal,closeLinkStatsModal,setGraphMode,loadFirebaseCards,exportFirebaseCardsZip,clearAll,applyFiltersAndRender,updateStats,renderDetail,syncLocalDepthInputs,rememberGraphView,applyForceSettings,resetForceSettings,getFirebaseLibraryLoaded}) {
    function clampDetailWidth(width) {
      const appWidth = els.app?.clientWidth || window.innerWidth;
      const minWidth = 280;
      const maxWidth = Math.max(minWidth, Math.min(720, appWidth - 240));
      return Math.max(minWidth, Math.min(maxWidth, width));
    }

    function setDetailWidth(width) {
      const safeWidth = clampDetailWidth(width);
      els.app?.style.setProperty('--detail-width', `${safeWidth}px`);
      try {
        localStorage.setItem('cardMapDetailWidth', String(Math.round(safeWidth)));
      } catch (err) {}
      handleResize();
      scheduleDetailContentHeightAdjust();
    }

    function restoreDetailWidth() {
      if (window.innerWidth <= 1024) return;
      let saved = null;
      try {
        saved = Number(localStorage.getItem('cardMapDetailWidth'));
      } catch (err) {}
      if (saved && Number.isFinite(saved)) {
        setDetailWidth(saved);
      }
    }

    function initColumnResizer() {
      const resizer = els.columnResizer;
      if (!resizer || !els.app) return;

      let dragging = false;

      const onMove = (clientX) => {
        const rect = els.app.getBoundingClientRect();
        const nextWidth = rect.right - clientX;
        setDetailWidth(nextWidth);
      };

      const stopDrag = () => {
        if (!dragging) return;
        dragging = false;
        resizer.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        window.removeEventListener('mousemove', handleMouseMove);
        window.removeEventListener('mouseup', stopDrag);
      };

      const handleMouseMove = (event) => {
        if (!dragging) return;
        onMove(event.clientX);
      };

      resizer.addEventListener('mousedown', (event) => {
        if (window.innerWidth <= 1024) return;
        dragging = true;
        resizer.classList.add('dragging');
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
        window.addEventListener('mousemove', handleMouseMove);
        window.addEventListener('mouseup', stopDrag);
        event.preventDefault();
      });

      window.addEventListener('resize', () => {
        if (window.innerWidth <= 1024) return;
        const current = parseFloat(getComputedStyle(els.app).getPropertyValue('--detail-width'));
        if (Number.isFinite(current)) setDetailWidth(current);
        scheduleDetailContentHeightAdjust();
      });
    }

    function openSidebar() {
      document.body.classList.add('sidebar-open');
    }

    function closeSidebar() {
      document.body.classList.remove('sidebar-open');
    }

    function toggleSidebar() {
      document.body.classList.toggle('sidebar-open');
    }

    function bindEvents() {
      let searchTimer;
      document.getElementById('mobileMap')?.addEventListener('click',()=>{
        for(const w of document.querySelectorAll('.card-editor-window:not([hidden])'))w.querySelector('button[aria-label="最小化"]')?.click();
      });
      document.getElementById('mobileWorkspace')?.addEventListener('click',()=>{
        const dock=document.getElementById('cardWindowDock');
        const tabs=[...dock.querySelectorAll('.card-window-dock-item')];
        if(tabs.length) (tabs.find(b=>b.getAttribute('aria-pressed')==='true')||tabs.at(-1)).click();
        else openCardListModal();
      });
      els.folderInput.addEventListener('change', async (e) => {
        if (!e.target.files?.length) return;
        await readFilesFromInput(e.target.files);
        e.target.value = '';
      });

      const settingsTabs=[...document.querySelectorAll('[data-settings-tab]')];
      const settingsPages=[...document.querySelectorAll('[data-settings-page]')];
      const selectSettingsPage=id=>{
        settingsTabs.forEach(tab=>tab.setAttribute('aria-pressed',String(tab.dataset.settingsTab===id)));
        settingsPages.forEach(page=>page.hidden=page.dataset.settingsPage!==id);
      };
      settingsTabs.forEach(tab=>tab.addEventListener('click',()=>selectSettingsPage(tab.dataset.settingsTab)));
      els.openSettingsBtn.addEventListener('click', ()=>{
        document.getElementById('settingsDataSource').textContent=getFirebaseLibraryLoaded()?'Firebase':state.nodes.length?'本機':'尚未載入';
        document.getElementById('settingsSyncSummary').textContent=document.getElementById('cloudSyncStatus').textContent;
        toggleSidebar();
      });
      els.closeSettingsBtn.addEventListener('click', closeSidebar);
      els.sidebarBackdrop.addEventListener('click', closeSidebar);
      const searchForm = els.topbarSearchInput.form;
      const searchButton = els.topbarSearchBtn;
      const clearSearch = searchForm.querySelector('[type=reset]');
      function setSearchOpen(open) {
        searchForm.hidden = !open;
        searchButton.setAttribute('aria-expanded', String(open));
        if (open) {
          clearSearch.hidden = !state.searchQuery;
          els.topbarSearchInput.focus();
          els.topbarSearchInput.select();
        }
      }
      searchButton.addEventListener('click', () => setSearchOpen(searchForm.hidden));
      searchForm.addEventListener('submit', (event) => {
        event.preventDefault();
        if (!els.topbarSearchInput.value.trim()) {
          searchForm.reset();
          return;
        }
        setSearchOpen(false);
        searchButton.classList.add('has-query');
        performTopbarSearch();
      });
      searchForm.addEventListener('reset', () => {
        els.searchInput.value = state.searchQuery = '';
        searchButton.classList.remove('has-query');
        setSearchOpen(false);
        searchButton.focus();
        applyFiltersAndRender();
      });
      document.addEventListener('pointerdown', (event) => {
        if (!searchForm.hidden && !searchButton.parentElement.contains(event.target)) setSearchOpen(false);
      });
      els.closeSearchModalBtn.addEventListener('click', closeSearchModal);
      els.cardListBtn.addEventListener('click', openCardListModal);
      els.closeCardListModalBtn.addEventListener('click', closeCardListModal);
      els.cardListModal.addEventListener('click', (e) => {
        if (e.target === els.cardListModal) closeCardListModal();
      });
      els.linkStatsBtn.addEventListener('click', openLinkStatsModal);
      els.closeLinkStatsModalBtn.addEventListener('click', closeLinkStatsModal);
      els.linkStatsModal.addEventListener('click', (e) => {
        if (e.target === els.linkStatsModal) closeLinkStatsModal();
      });
      els.searchModal.addEventListener('click', (e) => {
        if (e.target === els.searchModal) closeSearchModal();
      });

      els.graphModeSwitch?.addEventListener('change', (e) => {
        setGraphMode(e.target.checked ? 'local' : 'global', state.selectedNodeId);
      });

      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !e.isComposing) {
          if (!searchForm.hidden) {
            e.preventDefault();
            setSearchOpen(false);
            searchButton.focus();
            return;
          }
          closeSidebar();
          closeSearchModal();
          closeCardListModal();
        }
      });

      els.loadDemoBtn.addEventListener('click', loadFirebaseCards);
      els.exportFirebaseZipBtn?.addEventListener('click', exportFirebaseCardsZip);
      els.clearBtn.addEventListener('click', clearAll);

      els.searchInput.addEventListener('input', (e) => {
        state.searchQuery = e.target.value || '';
        clearTimeout(searchTimer);
        searchTimer = setTimeout(applyFiltersAndRender, 120);
      });

      els.filterMode.addEventListener('change', (e) => {
        state.filterMode = e.target.value;
        applyFiltersAndRender();
      });

      els.groupMode.addEventListener('change', (e) => {
        state.groupMode = e.target.value;
        applyFiltersAndRender();
        updateStats();
        if (state.selectedNodeId) renderDetail(state.selectedNodeId);
      });

      els.localDepth.addEventListener('input', () => {
        syncLocalDepthInputs(true);
        if (state.currentMode === 'local') applyFiltersAndRender();rememberGraphView();
      });
      els.localDepthValue.addEventListener('input', () => {
        syncLocalDepthInputs(false);
        if (state.currentMode === 'local') applyFiltersAndRender();rememberGraphView();
      });

      els.focusLocalBtn?.addEventListener('click', () => {
        setGraphMode('local', state.selectedNodeId);
      });

      els.showAllBtn?.addEventListener('click', () => {
        setGraphMode('global');
      });

      els.applyForceBtn.addEventListener('click', applyForceSettings);
      els.resetForceBtn.addEventListener('click', resetForceSettings);

    }


return {clampDetailWidth,setDetailWidth,restoreDetailWidth,initColumnResizer,openSidebar,closeSidebar,toggleSidebar,bindEvents};
}
