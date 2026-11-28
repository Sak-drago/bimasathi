'use strict';
// Shows the demo password on the operator login page, only when no real password is configured.
fetch('/api/demo-info').then(r => r.json()).then(info => {
    const hint = document.getElementById('demo-hint');
    if (!hint || !info.demoMode) return;
    hint.textContent = `Demo mode. Leave email blank. Password: ${info.demoPassword}`;
    hint.hidden = false;
}).catch(() => {});
