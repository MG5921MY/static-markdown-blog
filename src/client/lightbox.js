/**
 * 通用图片灯箱（文章正文 / 自定义页面共用）。
 *
 * 契约：
 * - 只接管「容器内未被 <a> 包裹」的图片点击（链接图片保留原语义）；
 * - 打开：遮罩 + 舞台 + 关闭 / 上一张 / 下一张 + 计数器；
 * - 键盘：ESC 关闭、←/→ 切换（与资源库灯箱同语义）；
 * - 关闭后焦点返回触发图片；打开期间锁定 body 滚动；
 * - 复用 base.css 的 .lightbox 全局样式（结构与资源库灯箱一致）。
 */
(() => {
  const instances = new WeakMap();

  function text(key, fallback) {
    return window.Blog && typeof Blog.t === 'function' ? Blog.t(key) : fallback;
  }

  function create(container) {
    const images = Array.from(container.querySelectorAll('img')).filter((img) => !img.closest('a'));
    if (images.length === 0) return null;

    const modal = document.createElement('div');
    modal.className = 'lightbox';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-hidden', 'true');
    modal.innerHTML = `
      <div class="lightbox-stage">
        <button class="lightbox-close" type="button" aria-label="${text('ui.close', '关闭')}">×</button>
        <button class="lightbox-nav prev" type="button" aria-label="${text('ui.prevImage', '上一张')}">‹</button>
        <div class="lightbox-media"><img alt="" /></div>
        <button class="lightbox-nav next" type="button" aria-label="${text('ui.nextImage', '下一张')}">›</button>
      </div>
      <div class="lightbox-bar"><span class="lightbox-counter"></span></div>`;
    document.body.appendChild(modal);

    const mediaImg = modal.querySelector('.lightbox-media img');
    const counter = modal.querySelector('.lightbox-counter');
    const closeBtn = modal.querySelector('.lightbox-close');
    const prevBtn = modal.querySelector('.lightbox-nav.prev');
    const nextBtn = modal.querySelector('.lightbox-nav.next');
    const hasMany = images.length > 1;
    if (!hasMany) {
      prevBtn.style.display = 'none';
      nextBtn.style.display = 'none';
    }

    let index = 0;
    let lastFocused = null;

    function show(i) {
      index = (i + images.length) % images.length;
      const source = images[index];
      mediaImg.src = source.currentSrc || source.src;
      mediaImg.alt = source.alt || '';
      counter.textContent = `${index + 1} / ${images.length}`;
    }

    function open(i) {
      lastFocused = images[i];
      show(i);
      modal.classList.add('active');
      modal.setAttribute('aria-hidden', 'false');
      document.body.style.overflow = 'hidden';
      closeBtn.focus();
    }

    function close() {
      modal.classList.remove('active');
      modal.setAttribute('aria-hidden', 'true');
      document.body.style.overflow = '';
      if (lastFocused && typeof lastFocused.focus === 'function') lastFocused.focus();
    }

    function nav(dir) {
      if (hasMany) show(index + dir);
    }

    // 图片点击：容器级委托（内容渲染后仍有效）
    container.addEventListener('click', (event) => {
      const img = event.target.closest('img');
      if (!img || !container.contains(img)) return;
      const idx = images.indexOf(img);
      if (idx >= 0) open(idx);
    });

    closeBtn.addEventListener('click', close);
    prevBtn.addEventListener('click', () => nav(-1));
    nextBtn.addEventListener('click', () => nav(1));

    // 遮罩 / 舞台空白处关闭（控件与媒体内容不触发）
    modal.addEventListener('click', (event) => {
      if (event.target === modal || event.target.classList.contains('lightbox-stage')) close();
    });

    document.addEventListener('keydown', (event) => {
      if (!modal.classList.contains('active')) return;
      if (event.key === 'Escape') {
        close();
        return;
      }
      if (event.key === 'ArrowLeft') nav(-1);
      if (event.key === 'ArrowRight') nav(1);
    });

    return { open, close };
  }

  /**
   * 为容器内的图片启用灯箱。
   *
   * @param {string|HTMLElement} container - 选择器或容器元素
   * @returns {{ open: function(number): void, close: function(): void } | null}
   */
  function attach(container) {
    const root = typeof container === 'string' ? document.querySelector(container) : container;
    if (!root) return null;
    if (instances.has(root)) return instances.get(root);
    const controller = create(root);
    instances.set(root, controller);
    return controller;
  }

  window.BlogLightbox = { attach };
})();
