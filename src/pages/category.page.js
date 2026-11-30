(() => {
  /**
   * 分类独立页：category.html?id=<分类ID>&page=<页码>
   *
   * - 有效分类：标题 / 副标题填充分类名与计数，卡片列表按 content.sort 展示序分页
   * - 无效 / 缺失分类：显示"分类不存在"空态，并提供返回首页入口
   * - 分页：与首页共用 BlogPagination（路径单一）；URL 保留 id 并同步 page
   */
  const PAGE_SIZE_FALLBACK = 10;

  Blog.runPage({
    needIndex: true,
    needPathMap: false,
    task: async () => {
      const params = new URLSearchParams(window.location.search);
      const categoryId = (params.get('id') || '').trim();
      const category = Blog.index?.categories?.[categoryId];
      const listEl = document.getElementById('category-list');
      const titleEl = document.getElementById('category-title');
      const subtitleEl = document.getElementById('category-subtitle');
      const paginationEl = document.getElementById('category-pagination');

      if (!category) {
        const notFound = Blog.t('category.notFound');
        Blog.setPageTitle(notFound);
        Blog.setNavSiteName();
        if (titleEl) titleEl.textContent = notFound;
        if (subtitleEl) subtitleEl.textContent = Blog.t('category.notFoundHint');
        if (listEl) {
          listEl.className = '';
          listEl.innerHTML = `<div class="empty-state"><p>${Blog.t('category.notFoundHint')}</p>
            <a class="btn" href="./index.html">${Blog.t('nav.home')}</a></div>`;
        }
        return;
      }

      const categoryName = category.name || categoryId;
      const posts = Blog.getAllPosts().filter((post) => post.category === categoryId);
      const pageSize = Math.max(1, parseInt(Blog.config?.display?.postsPerPage, 10) || PAGE_SIZE_FALLBACK);
      const totalPages = Math.max(1, Math.ceil(posts.length / pageSize));

      Blog.setPageTitle(categoryName);
      Blog.setNavSiteName();
      document.title = `${categoryName} | ${Blog.config?.site?.name || ''}`;

      if (titleEl) titleEl.textContent = categoryName;
      if (subtitleEl) {
        const countText = Blog.t('category.postsCount').replace('{count}', String(posts.length));
        subtitleEl.textContent = category.description
          ? `${category.description} · ${countText}`
          : countText;
      }

      if (!listEl) return;
      if (posts.length === 0) {
        listEl.className = '';
        listEl.innerHTML = `<div class="empty-state"><p>${Blog.t('index.noPostsInDir')}</p></div>`;
        return;
      }

      /**
       * 同步 URL：保留分类 id，仅第 2 页起携带 page（可分享 / 刷新保持位置）。
       *
       * @param {number} page
       */
      function syncUrl(page) {
        const next = new URLSearchParams();
        next.set('id', categoryId);
        if (page > 1) next.set('page', String(page));
        window.history.replaceState(null, '', `${window.location.pathname}?${next.toString()}`);
      }

      /**
       * 渲染指定页并同步分页 UI / URL。
       *
       * @param {number} page
       * @param {{ scroll?: boolean }} [options] - 初始渲染不滚动
       */
      function renderPage(page, { scroll = true } = {}) {
        const safePage = Math.min(Math.max(1, page), totalPages);
        const startIndex = (safePage - 1) * pageSize;
        const pagePosts = posts.slice(startIndex, startIndex + pageSize);

        listEl.className = 'posts-grid';
        listEl.innerHTML = pagePosts.map((post) => Blog.renderPostCard(post)).join('');
        Blog.setupCardAnimations();

        pager.render(posts.length, safePage);
        syncUrl(safePage);
        if (scroll) window.scrollTo({ top: listEl.offsetTop - 100, behavior: 'smooth' });
      }

      const pager = BlogPagination.create({
        el: paginationEl,
        pageSize,
        windowSize: Blog.config?.display?.paginationWindow,
        onGo: (page) => renderPage(page)
      });

      // 初始页：URL ?page=（renderPage 内统一钳制）
      const initialPage = Number(params.get('page') || '1') || 1;
      renderPage(initialPage, { scroll: false });
    }
  });
})();
