/**
 * 分页组件（首页 / 分类页共用，路径单一）。
 *
 * 职责边界（契约）：
 * - 本组件只负责「分页 UI 渲染 + 交互 → 回调」，不持有列表 / 筛选 / URL 状态；
 *   数据切片、页码钳制、URL 同步由调用方负责（各页筛选语义不同）。
 * - onGo(page)：用户请求跳转（首 / 末页、上一页 / 下一页、页码、跳页输入）；
 *   调用方负责重渲染与滚动。
 * - render(totalItems, page)：按总数与当前页重建 UI（幂等，可重复调用）。
 *
 * 首 / 末页采用「窗口未覆盖时出现」的条件渲染，避免总页数少时按钮冗余。
 */
(() => {
  const DEFAULT_WINDOW = 5;
  const DEFAULT_PAGE_SIZE = 10;

  function resolveWindowSize(raw) {
    const n = Number(raw);
    return Number.isFinite(n) ? Math.max(3, Math.min(9, Math.round(n))) : DEFAULT_WINDOW;
  }

  function text(key, fallback) {
    return window.Blog && typeof Blog.t === 'function' ? Blog.t(key) : fallback;
  }

  /**
   * 创建分页控制器。
   *
   * @param {object} options
   * @param {HTMLElement|null} options.el - 分页容器（.posts-pagination）
   * @param {number} options.pageSize - 每页条数
   * @param {number} [options.windowSize] - 页码窗口大小（3-9，默认 5）
   * @param {function(number): void} [options.onGo] - 跳页回调
   * @returns {{ render(totalItems: number, page: number): void }}
   */
  function create({ el, pageSize, windowSize, onGo }) {
    if (!el) return { render() {} };

    const size = resolveWindowSize(windowSize);
    const perPage = Math.max(1, Math.round(Number(pageSize) || DEFAULT_PAGE_SIZE));

    const go = (page) => {
      if (typeof onGo === 'function') onGo(page);
    };

    // 事件委托：重渲染 innerHTML 后监听依然有效（按钮 / 跳页输入 + 回车）
    el.addEventListener('click', (event) => {
      const jumpBtn = event.target.closest('.page-jump-btn');
      if (jumpBtn) {
        const input = el.querySelector('.page-jump-input');
        go(Number(input ? input.value : ''));
        return;
      }
      const btn = event.target.closest('.page-btn');
      if (!btn || btn.disabled) return;
      const page = Number(btn.dataset.page || '1');
      if (!Number.isFinite(page) || page < 1) return;
      go(page);
    });

    el.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const input = event.target.closest('.page-jump-input');
      if (!input) return;
      event.preventDefault();
      go(Number(input.value));
    });

    function button(page, label, { disabled = false, className = 'page-btn' } = {}) {
      return `<button class="${className}" data-page="${page}" ${disabled ? 'disabled' : ''}>${label}</button>`;
    }

    function render(totalItems, page) {
      const totalPages = Math.max(1, Math.ceil(Math.max(0, totalItems) / perPage));
      if (totalItems === 0 || totalPages <= 1) {
        el.innerHTML = '';
        el.style.display = 'none';
        return;
      }

      const safePage = Math.min(Math.max(1, page), totalPages);
      const start = Math.max(1, safePage - Math.floor(size / 2));
      const end = Math.min(totalPages, start + size - 1);
      const windowStart = Math.max(1, end - size + 1);

      const controls = [];
      if (windowStart > 1) {
        controls.push(button(1, text('ui.firstPage', '首页'), { className: 'page-btn page-first' }));
      }
      controls.push(button(safePage - 1, text('ui.prevPage', '上一页'), { disabled: safePage === 1 }));
      for (let i = windowStart; i <= end; i += 1) {
        controls.push(button(i, String(i), { className: i === safePage ? 'page-btn active' : 'page-btn' }));
      }
      controls.push(button(safePage + 1, text('ui.nextPage', '下一页'), { disabled: safePage === totalPages }));
      if (end < totalPages) {
        controls.push(button(totalPages, text('ui.lastPage', '末页'), { className: 'page-btn page-last' }));
      }

      const jumpLabel = text('ui.jumpToPage', '页码');
      const jumpGo = text('ui.jumpGo', '跳转');
      const jumpHtml = `<span class="page-jump"><input type="number" class="page-jump-input" min="1" max="${totalPages}" inputmode="numeric" placeholder="${jumpLabel}" aria-label="${jumpLabel}" /><button type="button" class="page-btn page-jump-btn">${jumpGo}</button></span>`;

      const info = window.Blog && typeof Blog.t === 'function'
        ? Blog.t('ui.pagination', { current: safePage, total: totalPages, count: totalItems })
        : `第 ${safePage} / ${totalPages} 页，共 ${totalItems} 篇`;

      el.innerHTML = `<span class="page-info">${info}</span>${controls.join('')}${jumpHtml}`;
      el.style.display = 'flex';
    }

    return { render };
  }

  window.BlogPagination = { create };
})();
