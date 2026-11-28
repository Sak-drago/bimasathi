'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { findTunnelUrl } = require('../../scripts/refresh-webhook');

test('tunnel refresh reads the latest official hostname and ignores unrelated URLs', () => {
    assert.equal(findTunnelUrl('https://example.com https://cloudflare.com'), null);
    assert.equal(findTunnelUrl('https://old-example.trycloudflare.com\nhttps://new-example.trycloudflare.com'), 'https://new-example.trycloudflare.com');
    assert.equal(findTunnelUrl('https://new-example.trycloudflare.com |'), 'https://new-example.trycloudflare.com');
});
