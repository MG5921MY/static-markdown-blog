/**
 * 正文 HTML 后处理（构建期唯一入口，无副作用）。
 *
 * 与 kernel/markdown 的渲染解耦：只做字符串变换，
 * 供文章渲染（markdown.js）与页面渲染（output.js）共用。
 */

/**
 * 为正文图片补充懒加载属性（幂等）。
 *
 * 只处理未声明 loading 的 <img>，避免重复注入；
 * decoding="async" 让图片解码不阻塞主文档解析。
 *
 * @param {string} html
 * @returns {string}
 */
function lazyImages(html) {
  return String(html).replace(/<img\s+(?![^>]*\bloading=)/gi, '<img loading="lazy" decoding="async" ');
}

module.exports = { lazyImages };
