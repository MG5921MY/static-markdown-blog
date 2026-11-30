window.BlogRender = {

  // 为指定容器内的 <pre><code> 块添加行号（保留 hljs 高亮标记）
  addLineNumbers(container) {
    const scope = container || document;
    scope.querySelectorAll('pre > code').forEach((codeEl) => {
      const pre = codeEl.parentElement;
      if (pre.classList.contains('hljs-ln')) return; // already processed
      // 使用 innerHTML 保留 hljs 高亮标记，textContent 会丢失 HTML
      const source = codeEl.innerHTML || '';
      const lines = source.split('\n');
      if (lines.length < 2) return;
      const padLen = String(lines.length).length;
      const numbered = lines.map((line, i) =>
        `<span class="hljs-ln-num" data-line="${i + 1}">${String(i + 1).padStart(padLen, ' ')}</span>${line}`
      ).join('\n');
      pre.classList.add('hljs-ln');
      codeEl.innerHTML = numbered;
    });
  },

  /**
   * Markdown 渲染管线，分四个阶段：
   * 1. 代码渲染：通过 highlight.js 高亮，mermaid 代码块替换为占位 div
   * 2. DOMPurify 消毒：在消毒前提取数学公式（$$、$）为占位 span，避免被过滤
   * 3. 数学公式调度：将提取的公式加入 _pendingMath 队列，异步调用 KaTeX 渲染
   * 4. Mermaid 调度：检测 mermaid 占位符，异步加载 mermaid 并渲染为 SVG
   */
  renderMarkdown(content) {
    if (!content) return '';
    let html = '';

    if (typeof marked !== 'undefined') {
      const self = this;
      const renderer = new marked.Renderer();
      renderer.code = function codeRenderer(codeBlock) {
        const code = typeof codeBlock === 'object' ? codeBlock.text : codeBlock;
        const lang = typeof codeBlock === 'object' ? codeBlock.lang : arguments[1];

        // Mermaid: store code in JS variable, use data-mermaid-id to reference
        if (lang === 'mermaid') {
          window._mermaidBlocks = window._mermaidBlocks || [];
          const id = window._mermaidBlocks.length;
          window._mermaidBlocks.push(code);
          return `<div class="mermaid-placeholder" data-mermaid-id="${id}"></div>`;
        }

        let highlighted = self.escapeHtml(code);

        if (typeof hljs !== 'undefined' && lang && hljs.getLanguage(lang)) {
          try {
            highlighted = hljs.highlight(code, { language: lang }).value;
          } catch (error) {
            highlighted = self.escapeHtml(code);
          }
        }

        // Add line numbers
        const lines = highlighted.split('\n');
        const numbered = lines.map((line, i) =>
          `<span class="hljs-ln-num" data-line="${i + 1}">${String(i + 1).padStart(String(lines.length).length, ' ')}</span>${line}`
        ).join('\n');

        return `<pre class="hljs-ln"><code class="hljs${lang ? ` language-${lang}` : ''}">${numbered}</code></pre>`;
      };

      marked.setOptions({ breaks: true, gfm: true, renderer });
      html = marked.parse(content);
    } else {
      html = this.escapeHtml(content)
        .replace(/```(\w*)\n([\s\S]*?)```/g, '<pre><code class="language-$1">$2</code></pre>')
        .replace(/`([^`]+)`/g, '<code>$1</code>')
        .replace(/^### (.*$)/gm, '<h3>$1</h3>')
        .replace(/^## (.*$)/gm, '<h2>$1</h2>')
        .replace(/^# (.*$)/gm, '<h1>$1</h1>')
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>')
        .replace(/\n/g, '<br>');
    }

    if (typeof DOMPurify !== 'undefined') {
      // Extract math expressions before sanitization
      const mathBlocks = [];
      html = html.replace(/\$\$([\s\S]+?)\$\$/g, (match, tex) => {
        mathBlocks.push({ tex: tex.trim(), display: true });
        return `<span data-math-block="${mathBlocks.length - 1}"></span>`;
      });
      html = html.replace(/\$([^\$\n]+?)\$/g, (match, tex) => {
        mathBlocks.push({ tex: tex.trim(), display: false });
        return `<span data-math-inline="${mathBlocks.length - 1}"></span>`;
      });

      html = DOMPurify.sanitize(html, {
        ALLOWED_TAGS: ['h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'p', 'br', 'hr', 'ul', 'ol', 'li', 'blockquote', 'pre', 'code', 'em', 'strong', 'a', 'img', 'table', 'thead', 'tbody', 'tr', 'th', 'td', 'span', 'div'],
        ALLOWED_ATTR: ['href', 'src', 'alt', 'title', 'class', 'id', 'target', 'rel', 'data-math-block', 'data-math-inline', 'data-mermaid-id'],
        ALLOW_DATA_ATTR: true
      });

      // Store math blocks for async rendering
      if (mathBlocks.length > 0) {
        this._pendingMath = this._pendingMath || [];
        this._pendingMath.push(...mathBlocks);
        this._scheduleMathRender();
      }

      // Schedule mermaid rendering
      if (html.includes('mermaid-placeholder')) {
        this._scheduleMermaidRender();
      }
      return html;
    }

    // fail-closed：无 DOMPurify 时不返回未过滤的 marked HTML
    console.warn('DOMPurify unavailable; markdown rendered as escaped text.');
    return this.escapeHtml(content).replace(/\n/g, '<br>');
  },

  /**
   * 对已渲染内容（SSG / 预渲染 HTML）补充公式渲染。
   *
   * 背景：renderMarkdown 只在动态渲染时提取 $...$ / $$...$$；
   * 构建期渲染的文章（post.rendered）不经过该路径，公式会以纯文本保留。
   * 本方法遍历文本节点（跳过 code/pre/script/style），将公式替换为占位符
   * 并入 _pendingMath 队列，复用同一套 KaTeX 渲染管线（路径单一、幂等）。
   *
   * @param {HTMLElement|null} root - 内容容器
   */
  renderMathInContent(root) {
    if (!root || typeof document === 'undefined') return;

    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const parent = node.parentElement;
        if (!parent) return NodeFilter.FILTER_REJECT;
        if (/^(SCRIPT|STYLE|CODE|PRE|TEXTAREA)$/.test(parent.tagName)) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.includes('$') ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      }
    });

    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);

    this._pendingMath = this._pendingMath || [];
    let added = 0;

    nodes.forEach((node) => {
      const text = node.nodeValue;
      const regex = /\$\$([\s\S]+?)\$\$|\$([^$\n]+?)\$/g;
      const fragment = document.createDocumentFragment();
      let lastIndex = 0;
      let match;

      while ((match = regex.exec(text)) !== null) {
        if (match.index > lastIndex) {
          fragment.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
        }

        const display = match[1] !== undefined;
        const tex = (display ? match[1] : match[2]).trim();
        if (tex) {
          const idx = this._pendingMath.length;
          this._pendingMath.push({ tex, display });
          const span = document.createElement('span');
          span.setAttribute(display ? 'data-math-block' : 'data-math-inline', String(idx));
          fragment.appendChild(span);
          added += 1;
        } else {
          fragment.appendChild(document.createTextNode(match[0]));
        }

        lastIndex = regex.lastIndex;
      }

      // 未匹配到公式：保留原文本节点
      if (lastIndex === 0) return;
      if (lastIndex < text.length) {
        fragment.appendChild(document.createTextNode(text.slice(lastIndex)));
      }
      node.replaceWith(fragment);
    });

    if (added > 0) this._scheduleMathRender();
  },

  _scheduleMathRender() {
    if (this._mathScheduled) return;
    this._mathScheduled = true;
    setTimeout(() => this._renderMath(), 50);
  },

  async _renderMath() {
    this._mathScheduled = false;
    const blocks = document.querySelectorAll('[data-math-block]');
    const inlines = document.querySelectorAll('[data-math-inline]');
    if (blocks.length === 0 && inlines.length === 0) return;

    if (typeof katex === 'undefined') {
      try {
        // Load KaTeX CSS
        if (!document.querySelector('link[href*="katex"]')) {
          const link = document.createElement('link');
          link.rel = 'stylesheet';
          link.href = Blog.resolveAsset('./vendor/katex.min.css');
          document.head.appendChild(link);
        }
        await Blog.loadScript('./vendor/katex.min.js');
      } catch (_) { return; }
    }

    blocks.forEach((el) => {
      const idx = parseInt(el.getAttribute('data-math-block'), 10);
      const item = this._pendingMath?.[idx];
      if (item) {
        try { katex.render(item.tex, el, { displayMode: true, throwOnError: false }); }
        catch (_) { el.textContent = item.tex; }
      }
    });
    inlines.forEach((el) => {
      const idx = parseInt(el.getAttribute('data-math-inline'), 10);
      const item = this._pendingMath?.[idx];
      if (item) {
        try { katex.render(item.tex, el, { displayMode: false, throwOnError: false }); }
        catch (_) { el.textContent = item.tex; }
      }
    });
  },

  _mermaidScheduled: false,

  _scheduleMermaidRender() {
    if (this._mermaidScheduled) return;
    this._mermaidScheduled = true;
    setTimeout(() => this._renderMermaid(), 80);
  },

  async _renderMermaid() {
    this._mermaidScheduled = false;
    const placeholders = document.querySelectorAll('.mermaid-placeholder[data-mermaid-id]');
    if (placeholders.length === 0) return;

    if (typeof mermaid === 'undefined') {
      try {
        await Blog.loadScript('./vendor/mermaid.min.js');
        mermaid.initialize({
          startOnLoad: false,
          theme: document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'default',
          securityLevel: 'strict',
          // 渲染失败由本模块 catch 回退为代码块；禁止 mermaid 再插入错误弹层
          suppressErrorRendering: true
        });
      } catch (_) {
        // CDN 加载失败，显示原始代码
        placeholders.forEach((el) => {
          const idx = parseInt(el.getAttribute('data-mermaid-id'), 10);
          const code = window._mermaidBlocks?.[idx];
          if (code) {
            el.innerHTML = `<pre><code>${this.escapeHtml(code)}</code></pre>`;
            el.classList.remove('mermaid-placeholder');
          }
        });
        console.warn('Mermaid CDN load failed. Diagrams rendered as code blocks.');
        return;
      }
    }

    for (let i = 0; i < placeholders.length; i++) {
      const el = placeholders[i];
      const idx = parseInt(el.getAttribute('data-mermaid-id'), 10);
      const code = window._mermaidBlocks?.[idx];
      if (!code) continue;
      try {
        const id = `mermaid-${Date.now()}-${i}`;
        const { svg } = await mermaid.render(id, code);
        el.innerHTML = svg;
        el.classList.remove('mermaid-placeholder');
        el.classList.add('mermaid');
        el.removeAttribute('data-mermaid-id');
      } catch (_) {
        el.innerHTML = `<pre><code>${this.escapeHtml(code)}</code></pre>`;
        el.classList.remove('mermaid-placeholder');
      }
    }
  },

  renderPostCard(post) {
    if (!post || !this.isValidId(post.id)) return '';
    // 标签渲染为链接：点击跳转首页并携带 ?tag= 过滤（可分享、支持中键打开）
    const tagsHtml = (post.tags || []).map((tag) => {
      const tagUrl = this.resolvePageUrl('index.html', { tag });
      return `<a class="post-tag" href="${this.escapeHtml(tagUrl)}">${this.escapeHtml(tag)}</a>`;
    }).join('');
    const postUrl = this.resolvePageUrl('post.html', { id: post.id });

    return `
      <article class="post-card" data-category="${this.escapeHtml(post.category || '')}">
        <div class="post-card-header">
          <a class="post-category" href="${this.escapeHtml(this.resolvePageUrl('category.html', { id: post.category || '' }))}">${this.escapeHtml(post.categoryIcon || '')} ${this.escapeHtml(post.categoryName || '')}</a>
          <span class="post-date">${this.formatDate(post.date)}</span>
        </div>
        <h3 class="post-card-title">${this.escapeHtml(post.title)}</h3>
        <p class="post-summary">${this.escapeHtml(post.summary || '')}</p>
        <div class="post-tags">${tagsHtml}</div>
        <a href="${this.escapeHtml(postUrl)}" class="post-link">${this.t ? this.t('ui.readMore') : '阅读全文'}</a>
      </article>
    `;
  },

  buildDirTree(categoryId) {
    const category = this.index?.categories?.[categoryId];
    if (!category || category.type !== 'tree') return null;

    const groups = category.groups || {};
    const tree = { children: {}, posts: (category.posts || []).filter((item) => !item.groupPath) };
    for (const [groupPath, groupData] of Object.entries(groups)) {
      const parts = groupPath.split('/');
      let current = tree;
      for (let i = 0; i < parts.length; i += 1) {
        const part = parts[i];
        if (!current.children[part]) {
          current.children[part] = { children: {}, posts: [], path: parts.slice(0, i + 1).join('/'), name: part };
        }
        current = current.children[part];
      }
      current.posts = groupData.posts || [];
    }
    return tree;
  },

  getPathContent(categoryId, currentPath = '') {
    const category = this.index?.categories?.[categoryId];
    if (!category) return { subDirs: [], posts: [], parentPath: null };

    const tree = this.buildDirTree(categoryId);
    if (!tree) return { subDirs: [], posts: [], parentPath: null };

    let node = tree;
    let parentPath = null;
    if (currentPath) {
      const parts = currentPath.split('/');
      parentPath = parts.length > 1 ? parts.slice(0, -1).join('/') : '';
      for (const part of parts) {
        if (!node.children[part]) return { subDirs: [], posts: [], parentPath };
        node = node.children[part];
      }
    }

    return {
      subDirs: Object.entries(node.children).map(([name, data]) => ({
        name,
        path: data.path,
        postCount: this.countPostsInTree(data)
      })),
      posts: node.posts || [],
      parentPath,
      currentName: currentPath ? currentPath.split('/').pop() : 'root'
    };
  },

  countPostsInTree(node) {
    let count = (node.posts || []).length;
    for (const child of Object.values(node.children || {})) count += this.countPostsInTree(child);
    return count;
  },

  renderDirNav(categoryId, currentPath = '') {
    const { subDirs, parentPath, currentName } = this.getPathContent(categoryId, currentPath);
    let html = '<div class="dir-nav">';

    if (currentPath) {
      html += `<button class="dir-nav-btn dir-nav-back" data-path="${this.escapeHtml(parentPath || '')}">${this.t ? this.t('ui.backToParent') : '返回上一级'}</button>`;
      html += `<span class="dir-nav-current">${this.escapeHtml(currentName)}</span>`;
    } else {
      html += `<span class="dir-nav-current">${this.t ? this.t('ui.rootDir') : '根目录'}</span>`;
    }

    if (subDirs.length > 0) {
      html += '<div class="dir-nav-children">';
      for (const dir of subDirs) {
        html += `<button class="dir-nav-btn" data-path="${this.escapeHtml(dir.path)}">${this.escapeHtml(dir.name)} <span class="dir-nav-count">${dir.postCount}</span></button>`;
      }
      html += '</div>';
    }

    html += `<button class="dir-tree-toggle" title="${this.t ? this.t('ui.showDirTree') : '显示目录树'}">${this.t ? this.t('ui.dirTree') : '目录树'}</button>`;
    html += '</div>';
    return html;
  },

  renderDirTreePanel(categoryId, currentPath = '') {
    const tree = this.buildDirTree(categoryId);
    if (!tree) return '';

    const renderNode = (node, path = '', depth = 0) => {
      let html = '';
      const isActive = path === currentPath;
      const indent = depth * 16;
      html += `<div class="tree-item ${isActive ? 'active' : ''}" style="padding-left:${indent}px" data-path="${this.escapeHtml(path)}">
        <span class="tree-name">${this.escapeHtml(node.name || 'root')}</span>
        <span class="tree-count">${this.countPostsInTree(node)}</span>
      </div>`;
      for (const child of Object.values(node.children || {})) html += renderNode(child, child.path, depth + 1);
      return html;
    };

    return `
      <div class="dir-tree-panel" style="display:none;">
        <div class="dir-tree-header">
          <span>${this.t ? this.t('ui.directory') : '目录'}</span>
          <button class="dir-tree-close">${this.t ? this.t('ui.close') : '关闭'}</button>
        </div>
        <div class="dir-tree-content">${renderNode(tree)}</div>
      </div>
    `;
  },

  renderCategoryContent(categoryId, currentPath = '') {
    const category = this.index?.categories?.[categoryId];
    if (!category) return { html: '', type: 'flat' };

    if ((category.type || 'flat') === 'tree') {
      const { posts } = this.getPathContent(categoryId, currentPath);
      return {
        html: posts.map((post) => this.renderPostCard({ ...post, category: categoryId, categoryName: category.name, categoryIcon: category.icon })).join(''),
        type: 'tree',
        dirNav: this.renderDirNav(categoryId, currentPath),
        dirTreePanel: this.renderDirTreePanel(categoryId, currentPath)
      };
    }

    return {
      html: (category.posts || []).map((post) => this.renderPostCard({ ...post, category: categoryId, categoryName: category.name, categoryIcon: category.icon })).join(''),
      type: 'flat'
    };
  },

  renderCategoryFilter() {
    let html = `<button class="filter-btn active" data-category="all">${this.escapeHtml(this.t ? this.t('index.all') : 'All')}</button>`;
    for (const [id, category] of Object.entries(this.index?.categories || {})) {
      if (!this.isValidId(id)) continue;
      html += `<button class="filter-btn" data-category="${this.escapeHtml(id)}">${this.escapeHtml(category.icon || '')} ${this.escapeHtml(category.name)} (${(category.posts || []).length})</button>`;
    }
    return html;
  },

  renderNavLinks() {
    const navEl = document.getElementById('nav-links');
    const footerEl = document.getElementById('footer-links');
    const current = `${window.location.pathname.split('/').pop()}${window.location.search}`;
    const rawNav = this.config?.nav || [];

    // Resolve page references to URLs
    const navItems = rawNav.map((item) => {
      if (item.url) return item;
      if (item.page) {
        // Special: page: index → ./index.html
        if (item.page === 'index') return { ...item, url: './index.html' };
        // Look up page config (pages can be array or object)
        const pages = this.config?.pages;
        let pageConfig = null;
        if (Array.isArray(pages)) {
          pageConfig = pages.find(p => p.id === item.page);
        } else if (pages && typeof pages === 'object') {
          pageConfig = pages[item.page];
        }
        if (pageConfig) {
          const url = this.resolvePageUrl('page.html', { id: item.page });
          return { ...item, url };
        }
      }
      return item;
    }).filter((item) => this.isSafeUrl(item.url));

    const linksHtml = navItems.map((item) => {
      const href = this.isSafeUrl(item.url) ? item.url : this.resolvePageUrl('index.html');
      const normalizedHref = href.replace(/^\.\//, '');
      const isActive = current === normalizedHref;
      return `<a href="${this.escapeHtml(href)}" class="nav-link${isActive ? ' active' : ''}">${this.escapeHtml(item.name)}</a>`;
    }).join('');

    const footerHtml = navItems.map((item) => `<a href="${this.escapeHtml(item.url)}" class="footer-link">${this.escapeHtml(item.name)}</a>`).join('');

    if (navEl) navEl.innerHTML = linksHtml;
    if (footerEl) footerEl.innerHTML = footerHtml;

    // Render nav.actions (icon buttons in nav bar)
    this.renderNavActions(navEl);

    this.setupMobileNav();
  },

  renderNavActions(navEl) {
    if (!navEl) return;
    const actions = this.config?.navActions || [];
    if (!actions.length) return;

    const actionsHtml = actions.map((action) => {
      const icon = this.escapeHtml(action.icon || '');
      const title = this.escapeHtml(action.title || '');

      if (action.type === 'link' && action.url && this.isSafeUrl(action.url)) {
        return `<a href="${this.escapeHtml(action.url)}" class="nav-action" title="${title}" target="_blank" rel="noopener">${icon}</a>`;
      }
      if (action.type === 'button' && action.action) {
        return `<button type="button" class="nav-action" title="${title}" data-action="${this.escapeHtml(action.action)}">${icon}</button>`;
      }
      return '';
    }).filter(Boolean).join('');

    if (actionsHtml) {
      navEl.insertAdjacentHTML('beforeend', actionsHtml);
    }
  }
};
