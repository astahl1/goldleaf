import test from 'node:test'; import assert from 'node:assert';
import { robotsAllows } from '../crawl.mjs';
const sw = 'User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php\n';
test('allows COA page under Sunwalker robots', () => assert.ok(robotsAllows(sw, 'https://sunwalkerfarms.com/coa/')));
test('blocks disallowed path', () => assert.ok(!robotsAllows(sw, 'https://x.com/wp-admin/edit.php')));
test('longest match allow wins', () => assert.ok(robotsAllows(sw, 'https://x.com/wp-admin/admin-ajax.php')));
test('bot-specific group overrides *', () => assert.ok(!robotsAllows('User-agent: *\nAllow: /\n\nUser-agent: GoldLeafStandardBot\nDisallow: /\n', 'https://x.com/coa/')));
test('empty robots allows', () => assert.ok(robotsAllows('', 'https://x.com/a')));
