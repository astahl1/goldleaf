import test from 'node:test'; import assert from 'node:assert';
import { normalizeSite, findCoaLink } from '../directory.mjs';
test('normalizes bare domains', () => assert.equal(normalizeSite('www.SunwalkerFarms.com/'), 'https://www.sunwalkerfarms.com'));
test('rejects placeholders', () => { assert.equal(normalizeSite('N/A'), ''); assert.equal(normalizeSite(''), '') });
test('finds a COA nav link', () => {
  const html = '<a href="/shop">Shop</a><a href="/coa/">COAs</a><a href="/blog/coa-explained">Blog</a>';
  assert.equal(findCoaLink(html, 'https://sunwalkerfarms.com/').href, 'https://sunwalkerfarms.com/coa/');
});
test('finds lab results by text', () => {
  const html = '<a class="x" href="https://magicalweeds.com/lab-results"><span>Lab Results</span></a>';
  assert.equal(findCoaLink(html, 'https://magicalweeds.com/').href, 'https://magicalweeds.com/lab-results');
});
test('ignores unrelated links', () => assert.equal(findCoaLink('<a href="/about">About us</a>', 'https://x.com/'), null));
