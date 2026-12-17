/**
 * DOM-only workspace-tab construction for document labels and metadata.
 */
'use strict';

(function attachWorkspaceTabView(global) {
  function createWorkspaceTab(documentRef, options = {}) {
    if (!documentRef || typeof documentRef.createElement !== 'function') {
      throw new TypeError('A document with createElement is required to build a workspace tab.');
    }

    const isActive = options.active !== false;
    const tab = documentRef.createElement('div');
    tab.className = isActive ? 'workspace-tab active' : 'workspace-tab';
    tab.setAttribute('data-doc-id', String(options.docId ?? ''));
    tab.setAttribute('tabindex', '0');
    tab.setAttribute('role', 'tab');
    tab.setAttribute('aria-selected', String(isActive));
    if (typeof tab.addEventListener === 'function') {
      tab.addEventListener('keydown', (event) => {
        if (!event || (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar')) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof tab.click === 'function') tab.click();
      });
    }

    const icon = documentRef.createElement('span');
    icon.className = 'doc-icon icon-slot';
    icon.setAttribute('data-omni-icon', 'fileDoc');
    tab.appendChild(icon);

    const title = documentRef.createElement('span');
    title.className = 'doc-title';
    title.textContent = String(options.title ?? 'Untitled');
    tab.appendChild(title);

    const badge = documentRef.createElement('span');
    badge.className = 'doc-badge';
    badge.textContent = String(options.badge ?? '');
    tab.appendChild(badge);

    const closeButton = documentRef.createElement('span');
    closeButton.className = 'doc-close-btn';
    closeButton.setAttribute('role', 'button');
    closeButton.setAttribute('tabindex', '0');
    closeButton.setAttribute('aria-label', 'Close tab');
    closeButton.textContent = '×';
    if (typeof closeButton.addEventListener === 'function') {
      closeButton.addEventListener('keydown', (event) => {
        if (!event || (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar')) return;
        if (typeof event.preventDefault === 'function') event.preventDefault();
        if (typeof event.stopPropagation === 'function') event.stopPropagation();
        if (typeof closeButton.click === 'function') closeButton.click();
      });
    }
    tab.appendChild(closeButton);

    return tab;
  }

  const api = Object.freeze({ createWorkspaceTab });
  if (global) global.OmniWorkspaceTabView = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis === 'object' ? globalThis : window);
