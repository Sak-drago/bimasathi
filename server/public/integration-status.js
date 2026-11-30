'use strict';
// Shows which optional integrations are off because their key is not set,
// so a missing key reads as "not set" instead of a silent failure.
(() => {
    const box = document.getElementById('integration-status');
    if (!box) return;
    fetch('/api/demo-info').then(r => r.json()).then(info => {
        const off = (info.integrations || []).filter(item => !item.enabled);
        if (!off.length) return;
        const title = document.createElement('strong');
        title.textContent = 'Running without some keys. Everything else works.';
        const list = document.createElement('ul');
        for (const item of off) {
            const row = document.createElement('li');
            row.dataset.integration = item.id;
            row.textContent = `${item.label}: key not set (${item.needs.join(', ')})`;
            list.append(row);
        }
        box.replaceChildren(title, list);
        box.hidden = false;
    }).catch(() => {});
})();
