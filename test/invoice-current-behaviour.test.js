'use strict';

var test = require('node:test');
var assert = require('node:assert/strict');
var invoice = require('../lib/invoice');
var pricing = require('../lib/pricing');
var reports = require('../lib/reports');
var tax = require('../lib/tax');

function makePersistedOrder(items, coupon) {
  var totals = pricing.computeTotals(items, coupon || '');
  return {
    id: 7001,
    date: '2026-11-29',
    customer: 'Test Customer',
    paymentMode: 'cash',
    status: 'completed',
    items: items,
    coupon: coupon || '',
    subtotal: totals.subtotal,
    discount: totals.discount,
    tax: totals.tax,
    total: totals.total
  };
}

test('REGRESSION: invoice uses the saved HSN slab and matches the billed GST and total', function () {
  var items = [{
    id: 1,
    sku: 'RICE-1',
    name: 'Rice',
    hsn: '1006',
    price: 100,
    qty: 1
  }];
  var ledgerFigures = pricing.computeTotals(items, '');
  var order = makePersistedOrder(items, '');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    tax: ledgerFigures.tax,
    cgst: ledgerFigures.cgst,
    sgst: ledgerFigures.sgst,
    total: ledgerFigures.total
  }, { tax: 5, cgst: 2.5, sgst: 2.5, total: 105 });
  assert.deepEqual({
    tax: invoiceFigures.tax,
    cgst: invoiceFigures.cgst,
    sgst: invoiceFigures.sgst,
    total: invoiceFigures.total,
    rowGstPercent: invoiceFigures.rows[0].gstPercent
  }, { tax: 5, cgst: 2.5, sgst: 2.5, total: 105, rowGstPercent: 5 });

  var reconciliation = reports.getGstReconciliation({ orders: [order] });
  assert.deepEqual({
    mismatchCount: reconciliation.mismatchCount,
    delta: reconciliation.rows[0].delta,
    matched: reconciliation.rows[0].matched
  }, { mismatchCount: 0, delta: 0, matched: true });
});

test('REGRESSION: WELCOME invoice figures use the same pre-GST discount and tax split as billing', function () {
  var items = [{
    id: 2,
    sku: 'TEA-1',
    name: 'Packaged tea',
    hsn: '0902',
    price: 100,
    qty: 1
  }];
  var ledgerFigures = pricing.computeTotals(items, 'WELCOME');
  var order = makePersistedOrder(items, 'WELCOME');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    discount: ledgerFigures.discount,
    tax: ledgerFigures.tax,
    total: ledgerFigures.total
  }, { discount: 5, tax: 17.1, total: 112.1 });
  assert.deepEqual({
    discount: invoiceFigures.discount,
    tax: invoiceFigures.tax,
    cgst: invoiceFigures.cgst,
    sgst: invoiceFigures.sgst,
    total: invoiceFigures.total
  }, { discount: 5, tax: 17.1, cgst: 8.55, sgst: 8.55, total: 112.1 });

  var reconciliation = reports.getGstReconciliation({ orders: [order] });
  assert.deepEqual({
    delta: reconciliation.rows[0].delta,
    invoiceTax: reconciliation.rows[0].invoiceTax,
    ledgerTax: reconciliation.rows[0].ledgerTax,
    matched: reconciliation.rows[0].matched
  }, { delta: 0, invoiceTax: 17.1, ledgerTax: 17.1, matched: true });
});

test('REGRESSION: SAVE10 invoice discount respects the billed subtotal basis and cap', function () {
  var items = [{
    id: 3,
    sku: 'TEA-BULK',
    name: 'Bulk packaged tea',
    hsn: '0902',
    price: 2000,
    qty: 1
  }];
  var ledgerFigures = pricing.computeTotals(items, 'SAVE10');
  var order = makePersistedOrder(items, 'SAVE10');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.deepEqual({
    discount: ledgerFigures.discount,
    tax: ledgerFigures.tax,
    total: ledgerFigures.total
  }, { discount: 150, tax: 333, total: 2183 });
  assert.deepEqual({
    discount: invoiceFigures.discount,
    tax: invoiceFigures.tax,
    total: invoiceFigures.total
  }, { discount: 150, tax: 333, total: 2183 });
});

test('REGRESSION: invoice and billing resolve a decimal gstRate consistently', function () {
  var items = [{
    id: 4,
    sku: 'DAL-1',
    name: 'Dal',
    hsn: '0713',
    gstRate: 0.05,
    price: 100,
    qty: 1
  }];
  var ledgerFigures = pricing.computeTotals(items, '');
  var order = makePersistedOrder(items, '');
  var invoiceFigures = invoice.computeInvoiceFigures(order);

  assert.equal(tax.getRateForItem(items[0]), 0.05);
  assert.deepEqual({ tax: ledgerFigures.tax, total: ledgerFigures.total }, { tax: 5, total: 105 });
  assert.deepEqual({
    tax: invoiceFigures.tax,
    total: invoiceFigures.total,
    rowGstPercent: invoiceFigures.rows[0].gstPercent
  }, { tax: 5, total: 105, rowGstPercent: 5 });
});

test('REGRESSION: rendered invoice shows billed GST and total without a mismatch notice', function () {
  var items = [{
    id: 5,
    sku: 'RICE-2',
    name: 'Rice',
    hsn: '1006',
    price: 100,
    qty: 1
  }];
  var order = makePersistedOrder(items, '');
  var html = invoice.render(order);

  assert.match(html, /<tr><td>CGST \+ SGST \(Total GST\)<\/td><td class="r">₹5\.00<\/td><\/tr>/);
  assert.doesNotMatch(html, /<td>CGST<\/td>|<td>SGST<\/td>/);
  assert.match(html, /<tr class="grand"><td>Invoice Total<\/td><td class="r">₹105\.00<\/td><\/tr>/);
  assert.doesNotMatch(html, /Accountant Reconciliation Notice/);
});
