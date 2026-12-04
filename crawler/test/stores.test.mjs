import test from 'node:test'; import assert from 'node:assert';
import { addressKey, nameKey, matchStores, parseCensusCsv, findWtbLink, isRetail, deliveryFromText, findDeliveryLink, stateDelivery, siteUrl } from '../stores.mjs';
test('normalizes street addresses', () => {
  assert.equal(addressKey('1027 6th Avenue, Suite 2'), '1027 6th ave');
  assert.equal(addressKey('815 West State Street'), '815 w state st');
  assert.equal(addressKey('PO Box 4'), '');
});
test('generic store names do not match', () => {
  assert.equal(nameKey('Cannabis Dispensary LLC'), '');
  assert.ok(nameKey('Housing Works Cannabis Co'));
});
const stores = [
  { license: 'A', name: 'Housing Works Cannabis Co', entity: 'Housing Works Cannabis LLC', city: 'New York', addressKey: addressKey('750 Broadway') },
  { license: 'B', name: 'Green Leaf', entity: 'GL Inc', city: 'Olean', addressKey: addressKey('815 W State St') },
  { license: 'C', name: 'The Cannabis Shop', entity: 'The Cannabis Shop LLC', city: 'Albany', addressKey: addressKey('1 Main St') },
];
test('matches stores by address or distinctive name', () => {
  const page = 'Find us at: Housing Works Cannabis Co. — New York, NY\nGreenleaf Olean: 815 West State Street, Olean NY 14760\nAny cannabis shop near you';
  const m = matchStores(page, stores);
  assert.equal(m.get('A'), 'name'); assert.equal(m.get('B'), 'address'); assert.equal(m.has('C'), false);
});
test('reads Census batch results', () => {
  const csv = '"0","815 W State St, Olean, NY, 14760","Match","Exact","815 W STATE ST, OLEAN, NY, 14760","-78.44,42.08","123","L"\n"1","x","No_Match"';
  const r = parseCensusCsv(csv);
  assert.deepEqual([r.get('0').lat, r.get('0').lng], [42.08, -78.44]); assert.equal(r.get('1'), null);
});
test('finds a where-to-buy link', () => {
  const l = [{ href: '/shop', text: 'Shop' }, { href: '/where-to-buy', text: 'Where to Buy' }, { href: '/wholesale', text: 'Become a retailer' }];
  assert.equal(findWtbLink(l, 'https://brand.example/').href, 'https://brand.example/where-to-buy');
  assert.equal(findWtbLink([{ href: '/about', text: 'About' }], 'https://brand.example/'), null);
});
test('keeps storefront licenses only', () => {
  assert.ok(isRetail({ license_type_code: 'OCMRETL', license_type: 'Adult-Use Retail Dispensary License' }));
  assert.ok(!isRetail({ license_type_code: 'OCMCULT', license_type: 'Adult-Use Cultivator License' }));
  assert.ok(isRetail({ license_type_code: 'OCMMICR', retail_activities_sales_with: '1' }));
});
test('reads delivery from a dispensary website', () => {
  assert.equal(deliveryFromText('Shop online for in-store pickup or delivery. Same-day delivery across Brooklyn!'), 'yes');
  assert.equal(deliveryFromText('Order ahead. Pickup only. Delivery coming soon.'), 'no');
  assert.equal(deliveryFromText('Visit our store on Main St. Open 10-9.'), null);
  assert.equal(deliveryFromText('We deliver to Manhattan and Queens'), 'yes');
});
test('finds a delivery page link on the same site', () => {
  assert.equal(findDeliveryLink([{ href: 'https://other.example/delivery', text: 'Delivery' }, { href: '/menu', text: 'Menu' }, { href: '/delivery-info', text: 'Info' }], 'https://store.example/'), 'https://store.example/delivery-info');
  assert.equal(findDeliveryLink([{ href: '/menu', text: 'Menu' }], 'https://store.example/'), null);
});
test('state delivery flag and website URLs', () => {
  assert.ok(stateDelivery({ retail_delivery: '1' })); assert.ok(!stateDelivery({ retail_delivery: '0', city: 'Albany' }));
  assert.equal(siteUrl('www.altadispensary.nyc'), 'https://www.altadispensary.nyc/'); assert.equal(siteUrl('n/a'), '');
});
