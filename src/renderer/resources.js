function renderSearchResults(list, results, showSnippets = true) {
  list.replaceChildren(...results.map(({ title, url, snippet }) => {
    const item = document.createElement('li');
    const link = document.createElement('button');
    link.type = 'button';
    link.textContent = title;
    link.title = [title, url].filter(Boolean).join('\n');
    link.addEventListener('click', () => {
      void window.relayWeb.open(url).catch((error) => window.showToast(aiError(error), { kind: 'error' }));
    });
    item.append(link);
    if (showSnippets && snippet) {
      const description = document.createElement('p');
      description.textContent = snippet;
      item.append(description);
    }
    return item;
  }));
  list.hidden = !results.length;
}

(() => {
  const byId = (id) => document.getElementById(id);

  const searchForm = byId('search-form');
  const searchButton = byId('run-search');
  const searchStatus = byId('search-status');
  const searchList = byId('search-results');
  searchForm.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (searchButton.disabled) return;
    const query = byId('search-query').value.trim();
    if (!query) return;
    searchButton.disabled = true;
    searchStatus.hidden = false;
    searchStatus.textContent = 'Searching the web…';
    searchList.hidden = true;
    try {
      const results = await window.relayWeb.search(query);
      renderSearchResults(searchList, results);
      searchStatus.hidden = results.length > 0;
      searchStatus.textContent = results.length ? '' : 'No results found.';
    } catch (error) {
      searchStatus.textContent = aiError(error);
    } finally {
      searchButton.disabled = false;
    }
  });
})();
