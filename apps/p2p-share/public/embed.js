/*!
 * M4OS Share embed loader.
 *
 *   <div data-m4os-share data-theme="dark" data-receive-base="https://m4os.com/share"></div>
 *   <script src="https://share.m4os.com/embed.js" async></script>
 *
 * Attributes (all optional)
 *   data-theme          "dark" (default) | "light"
 *   data-accent         hex colour without "#", e.g. "fc6464"
 *   data-receive-base   https URL on your site that also hosts this widget. Share
 *                       links then open there (key stays in the #fragment) instead
 *                       of on the share service's own domain. Its origin must be
 *                       listed in the service's EMBED_ALLOWED_ORIGINS.
 *   data-min-height     initial iframe height in px (default 320)
 *
 * Events: the container element dispatches DOM CustomEvents
 *   m4os-share:share-created   { url, files }
 *   m4os-share:peer-connected  {}
 *   m4os-share:files-offered   { files }
 *   m4os-share:transfer-complete { role, name?, size? }
 *   m4os-share:error           { message }
 *
 * Programmatic: var h = window.M4OSShare.mount(element, options);
 *   h.setTheme('light' | 'dark');  h.destroy();
 */
(function () {
  'use strict';
  var script = document.currentScript;
  var ORIGIN = script ? new URL(script.src).origin : 'https://share.m4os.com';
  var frames = [];

  function mount(el, opts) {
    if (!el || el.__m4osShare) return el && el.__m4osShare;
    opts = opts || {};
    var d = el.dataset || {};
    var theme = opts.theme || d.theme;
    var accent = opts.accent || d.accent;
    var receiveBase = opts.receiveBase || d.receiveBase;
    var minHeight = Number(opts.minHeight || d.minHeight) || 320;

    var q = new URLSearchParams({ embed: '1' });
    if (theme) q.set('theme', theme);
    if (accent) q.set('accent', String(accent).replace(/^#/, ''));
    if (receiveBase) q.set('rb', receiveBase);

    // A share link that points at this host page carries "#m4s=<room>.<key>".
    var src = ORIGIN + '/?' + q;
    var m = /(?:^#|&)m4s=([A-Za-z0-9_-]{8,64})\.([A-Za-z0-9_-]+)/.exec(location.hash);
    if (m) {
      src = ORIGIN + '/r/' + m[1] + '?' + q + '#' + m[2];
      // Remove the key from the host page's URL bar and history.
      history.replaceState(null, '', location.pathname + location.search);
    }

    var iframe = document.createElement('iframe');
    iframe.src = src;
    iframe.title = 'M4OS Share: send files directly';
    iframe.allow = 'clipboard-write';
    iframe.referrerPolicy = 'no-referrer';
    iframe.loading = 'eager';
    iframe.style.cssText = 'width:100%;border:0;display:block;color-scheme:normal;height:' + minHeight + 'px';
    el.appendChild(iframe);
    var handle = {
      element: el,
      iframe: iframe,
      setTheme: function (t) {
        if (iframe.contentWindow) iframe.contentWindow.postMessage({ source: 'm4os-share-host', type: 'theme', theme: t }, ORIGIN);
      },
      destroy: function () {
        iframe.remove();
        el.__m4osShare = null;
        var i = frames.indexOf(handle);
        if (i >= 0) frames.splice(i, 1);
      },
    };
    el.__m4osShare = handle;
    frames.push(handle);
    return handle;
  }

  window.addEventListener('message', function (e) {
    if (e.origin !== ORIGIN || !e.data || e.data.source !== 'm4os-share') return;
    for (var i = 0; i < frames.length; i++) {
      var f = frames[i];
      if (f.iframe.contentWindow !== e.source) continue;
      if (e.data.type === 'resize' && e.data.detail && e.data.detail.height) {
        f.iframe.style.height = Math.ceil(e.data.detail.height) + 'px';
      } else {
        f.element.dispatchEvent(new CustomEvent('m4os-share:' + e.data.type, { detail: e.data.detail, bubbles: true }));
      }
    }
  });

  function scan() {
    var nodes = document.querySelectorAll('[data-m4os-share]');
    for (var i = 0; i < nodes.length; i++) mount(nodes[i]);
  }

  window.M4OSShare = { mount: mount, origin: ORIGIN };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', scan);
  else scan();
})();
