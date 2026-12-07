import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

function testPython() {
  if (process.env.REPORT_BUILDER_TEST_PYTHON) return process.env.REPORT_BUILDER_TEST_PYTHON;
  const windows = process.platform === 'win32';
  const profile = process.env.REPORT_BUILDER_HOME || (windows && join(process.env.LOCALAPPDATA, 'RDWDW', 'ReportBuilderPilot'));
  const python = profile && join(profile, 'venv', windows ? 'Scripts/python.exe' : 'bin/python');
  if (python && existsSync(python)) return python;
  return windows ? 'python' : 'python3';
}

async function openWorkspace(t, source) {
  const script = fileURLToPath(new URL('browser_fixture.py', import.meta.url));
  const server = spawn(testPython(), ['-B', '-u', script, source], { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const stopped = new Promise(resolve => server.once('close', resolve));
  t.after(async () => { server.stdin.end(); await stopped; });
  const lines = createInterface({ input: server.stdout });
  await once(server, 'spawn');
  const { done, value } = await lines[Symbol.asyncIterator]().next();
  assert.ok(!done, 'The isolated browser fixture must start');
  const { origin, launchFile } = JSON.parse(value);
  const token = readFileSync(launchFile, 'ascii');
  unlinkSync(launchFile);

  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  t.after(() => browser.close());
  const page = await browser.newPage({ baseURL: origin, viewport: { width: 1440, height: 960 }, reducedMotion: 'reduce' });
  page.setDefaultTimeout(15_000);
  try {
    await page.goto(`${origin}/#unlock=${encodeURIComponent(token)}`);
  } catch {
    throw new Error(`Chrome could not open the isolated builder at ${origin}.`);
  }
  await page.getByRole('heading', { name: 'Datasets', exact: true }).waitFor();
  return page;
}

async function objectField(page, name) {
  const objects = page.getByRole('complementary', { name: 'Objects' });
  await objects.getByRole('searchbox', { name: 'Find a field' }).fill(name);
  return objects.locator('label').filter({ has: page.getByRole('checkbox', { name, exact: true }) });
}

async function resultRows(table) {
  const numbered = await table.getByRole('columnheader', { name: 'Row number', exact: true }).count();
  const rows = await table.locator('tbody tr').evaluateAll(items => items.map(row =>
    Array.from(row.cells, cell => cell.textContent.trim())));
  return rows.map(row => numbered ? row.slice(1) : row).sort();
}

async function checkCompanySales(table, expected) {
  await table.getByRole('cell', { name: expected[0][0], exact: true }).waitFor();
  assert.deepEqual(await resultRows(table), expected, 'Both company totals must match the shipped warehouse controls');
}

async function api(page, path, body) {
  const result = await page.evaluate(async ({ path, body }) => {
    const options = body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
    const response = await fetch(path, options);
    return { status: response.status, data: await response.json() };
  }, { path, body });
  assert.equal(result.status, body ? 201 : 200, result.data.error || path);
  return result.data;
}

async function saveDataset(page, name) {
  const save = page.locator('.editor-header').getByRole('button', { name: 'Save Dataset', exact: true });
  assert.equal(await save.evaluate(button => button.nextElementSibling?.id), 'preview-heading');
  await save.click();
  const panel = page.getByRole('region', { name: 'Save Dataset', exact: true });
  if (name) await panel.getByRole('textbox', { name: 'Dataset name' }).fill(name);
  await panel.getByRole('button', { name: 'Save dataset', exact: true }).click();
  await panel.getByText('Dataset saved.', { exact: true }).waitFor();
  await panel.getByRole('button', { name: 'Close save form' }).click();
  assert.equal(await save.getAttribute('aria-expanded'), 'false');
}

test('the live object tree groups customers, products, and employees and searches their fields', async t => {
  const page = await openWorkspace(t, 'snapshot');
  const entities = { sales: 'Sales', customer: 'Customer', ship_to_customer: 'Ship-to Customer', product: 'Products',
    department: 'Departments', commodity: 'Commodities', class: 'Classes',
    reporting_date: 'Reporting Date', actual_ship_date: 'Actual Ship Date',
    customer_incentive_program: 'Incentive Programs', sales_category_1: 'Sales Category 1',
    subcustomer: 'Subcustomers', customer_category: 'Customer Produce Categories',
    ship_to_category: 'Ship-to Produce Categories', trip: 'Trip', second_trip: 'Second Trip',
    transaction: 'Transactions', lot: 'Lots', accounting_period: 'Accounting Periods' };
  const tables = { trip: 'dim_trips', second_trip: 'dim_trips', lot: 'dim_lots', accounting_period: 'dim_accounting_periods' };
  const fields = Object.entries(entities).map(([entity, name]) => ({
    id: entity + (entity.endsWith('date') ? '.date' : '.value'), entity,
    label: entity.endsWith('date') ? 'Date' : name, outputLabel: name,
    kind: entity.endsWith('date') ? 'date' : 'text', measure: false,
    ...(tables[entity] && { technical: { table: tables[entity], column: 'value' } }),
  }));
  for (const entity of ['reporting_date', 'actual_ship_date']) {
    fields.push({ id: entity + '.monthname', entity, label: 'Month', kind: 'text', measure: false });
  }
  const employeeRoles = {
    salesperson: 'Salesperson', buyer: 'Buyer', customer_salesperson_1: 'Customer Salesperson 1',
    customer_salesperson_2: 'Customer Salesperson 2', ship_to_salesperson_1: 'Ship-to Salesperson 1',
    ship_to_salesperson_2: 'Ship-to Salesperson 2', purchaser: 'Purchaser', entered_by: 'Entered By',
  };
  for (const [entity, label] of Object.entries(employeeRoles)) {
    entities[entity] = label;
    fields.push({ id: entity + '.employeename', entity, label: 'Employee Name',
      outputLabel: `${label} · Employee Name`, kind: 'text', measure: false });
  }
  fields.push({ id: 'product.productcategory18description', entity: 'product', label: 'Product Category 18', kind: 'text', measure: false });
  await page.route('**/api/catalog?model=*', route => route.fulfill({ json: {
    id: 'sales', sourceLabel: 'Live PPRODW', entities, fields,
    starter: { version: 3, source: 'sales', mode: 'summary', fields: [] },
  } }));
  await page.getByRole('button', { name: 'New dataset' }).click();
  const objects = page.getByRole('complementary', { name: 'Objects' });
  const facts = objects.getByRole('button', { name: 'Measures', exact: true });
  const dimensions = objects.getByRole('button', { name: 'Attributes', exact: true });
  await facts.waitFor();
  assert.equal(await facts.getAttribute('aria-pressed'), 'true');
  const rootGroups = objects.locator('.field-groups > .field-group > button');
  assert.deepEqual(await rootGroups.allTextContents(), ['Sales']);
  await dimensions.press('Enter');
  assert.equal(await dimensions.getAttribute('aria-pressed'), 'true');
  const dates = objects.getByRole('button', { name: 'Time', exact: true });
  await dates.waitFor();
  assert.deepEqual(await rootGroups.allTextContents(),
    ['Customers', 'Employees', 'Lots', 'Products', 'Time', 'Transactions', 'Trips']);
  const search = objects.getByRole('searchbox');
  await search.fill('accounting periods');
  await objects.getByText('No matching fields', { exact: true }).waitFor();
  await search.clear();
  const trips = rootGroups.filter({ hasText: /^Trips$/ });
  const tooltip = page.locator('.object-picker-hint');
  assert.equal(await trips.getAttribute('data-picker-hint'), null);
  await rootGroups.filter({ hasText: /^Lots$/ }).hover();
  await tooltip.getByText('Lot and sublot details, including lot identifiers, warehouse, and condition.', { exact: true }).waitFor();
  await tooltip.getByText('Used by Sales', { exact: true }).waitFor();
  assert.equal(await tooltip.getByText('dim_lots', { exact: true }).count(), 0);
  await trips.click();
  for (const name of ['Trip', 'Second Trip']) {
    const role = objects.getByRole('button', { name, exact: true });
    assert.equal(await role.getAttribute('data-picker-used-by'), 'Sales');
    assert.equal(await role.locator('.entity-icon path').getAttribute('d'), await trips.locator('.entity-icon path').getAttribute('d'));
  }
  const trip = objects.getByRole('button', { name: 'Trip', exact: true });
  await trip.hover();
  await tooltip.getByText('The trip recorded on the sales line.', { exact: true }).waitFor();
  await trip.click();
  const tripField = objects.getByRole('group', { name: 'Trips › Trip', exact: true }).getByRole('checkbox');
  await tripField.waitFor();
  await trip.press('Tab');
  await tooltip.getByText('The trip recorded on the sales line.', { exact: true }).waitFor();
  await tooltip.getByText('Used by Sales', { exact: true }).waitFor();
  assert.equal(await tooltip.getByText('dim_trips.value', { exact: true }).count(), 0);
  assert.match(await tripField.getAttribute('aria-description'), /Text · Trip/);
  assert.match(await tripField.getAttribute('aria-description'), /Used by Sales/);
  await page.keyboard.press('Escape');
  await tooltip.waitFor({ state: 'detached' });
  await trips.click();
  await search.fill('second trip');
  await objects.getByText('Trips › Second Trip', { exact: true }).hover();
  await tooltip.getByText('The separate second-trip reference on the sales line.', { exact: true }).waitFor();
  await tooltip.getByText('Used by Sales', { exact: true }).waitFor();
  await search.clear();
  const employees = rootGroups.filter({ hasText: /^Employees$/ });
  await employees.click();
  const employeeObjects = employees.locator('+ .object-branch > .object-roles > .field-group > button');
  assert.deepEqual(await employeeObjects.allTextContents(), Object.values(employeeRoles));
  await employeeObjects.filter({ hasText: /^Salesperson$/ }).click();
  await objects.getByRole('group', { name: 'Employees › Salesperson', exact: true })
    .getByRole('checkbox', { name: 'Employee Name', exact: true }).waitFor();
  await search.fill('employees ship-to salesperson 2 employee name');
  await objects.getByRole('group', { name: 'Employees › Ship-to Salesperson 2', exact: true })
    .getByRole('checkbox', { name: 'Employee Name', exact: true }).waitFor();
  await search.fill('');
  await employees.click();
  const products = rootGroups.filter({ hasText: /^Products$/ });
  await products.click();
  const productObjects = products.locator('+ .object-branch > .object-roles > .field-group > button');
  assert.deepEqual(await productObjects.allTextContents(), ['Products', 'Departments', 'Commodities', 'Classes']);
  const productFields = productObjects.filter({ hasText: /^Products$/ });
  assert.equal(await productFields.locator('.entity-icon path').getAttribute('d'), await products.locator('.entity-icon path').getAttribute('d'));
  await productFields.click();
  const category18 = objects.getByRole('checkbox', { name: 'Product Category 18', exact: true });
  await category18.waitFor();
  assert.equal(await category18.evaluate(input => input.closest('[data-object-group]').dataset.objectGroup), 'product');
  await search.fill('products category 18');
  await objects.getByText('Products', { exact: true }).waitFor();
  await category18.waitFor();
  await search.fill('');
  await products.click();
  const customers = rootGroups.filter({ hasText: /^Customers$/ });
  await customers.click();
  const customerObjects = customers.locator('+ .object-branch > .object-roles > .field-group > button');
  assert.deepEqual(await customerObjects.allTextContents(),
    ['Customers', 'Subcustomers', 'Ship-to Customers', 'Produce Categories', 'Sales Categories', 'Incentive Programs']);
  const produceCategories = objects.getByRole('button', { name: 'Produce Categories', exact: true });
  assert.equal(await produceCategories.locator('.entity-icon path').getAttribute('d'),
    await customers.locator('.entity-icon path').getAttribute('d'));
  await produceCategories.click();
  await objects.getByRole('button', { name: 'Ship-to Produce Categories', exact: true }).click();
  assert.equal(await objects.getByRole('group', {
    name: 'Customers › Produce Categories › Ship-to Produce Categories', exact: true,
  }).getByRole('checkbox').count(), 1);
  const shipTo = customerObjects.filter({ hasText: /^Ship-to Customers$/ });
  await shipTo.click();
  await objects.getByRole('group', { name: 'Customers › Ship-to Customers', exact: true }).getByRole('checkbox').waitFor();
  await shipTo.click();
  await search.fill('customers sales category 1');
  const salesCategoryPath = objects.getByText('Customers › Sales Categories › Sales Category 1', { exact: true });
  await salesCategoryPath.waitFor();
  await facts.click();
  await objects.getByText('No matching fields', { exact: true }).waitFor();
  await dimensions.click();
  await salesCategoryPath.waitFor();
  await search.fill('');
  await customers.click();
  await dates.press('Enter');
  const role = objects.getByRole('button', { name: 'Reporting Date', exact: true });
  await role.click();
  assert.equal(await role.getAttribute('aria-expanded'), 'true');
  assert.equal(await objects.getByRole('checkbox', { name: 'Reporting Date', exact: true }).count(), 0);
  assert.equal(await objects.getByRole('checkbox', { name: 'Date', exact: true }).count(), 1);
  await objects.getByRole('checkbox', { name: 'Month', exact: true }).click();
  await search.fill('actual ship month');
  await objects.getByText('Time › Actual Ship Date', { exact: true }).waitFor();
  const month = objects.getByRole('checkbox', { name: 'Month', exact: true });
  assert.equal(await month.isChecked(), false);
  await month.press('Space');
  assert.ok(await month.isChecked());
  await search.fill('unmatched');
  await objects.getByRole('button', { name: 'Clear search' }).click();
  assert.ok(await search.evaluate(input => input === document.activeElement));
  assert.ok(await objects.getByRole('group', { name: 'Time › Reporting Date' }).getByRole('checkbox', { name: 'Month' }).isChecked());
  await objects.getByRole('button', { name: 'Actual Ship Date', exact: true }).click();
  assert.ok(await objects.getByRole('group', { name: 'Time › Actual Ship Date' }).getByRole('checkbox', { name: 'Month' }).isChecked());

  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const closeFrames = await dates.evaluate(button => {
    button.click();
    const branch = button.nextElementSibling;
    return { inert: branch.inert, heights: branch.getAnimations()[0].effect.getKeyframes().map(frame => parseFloat(frame.height)) };
  });
  assert.ok(closeFrames.inert);
  assert.ok(closeFrames.heights[0] > 0);
  assert.equal(closeFrames.heights[1], 0);
  await objects.locator('.object-roles').waitFor({ state: 'detached' });
  const openFrames = await dates.evaluate(button => {
    button.click();
    return button.nextElementSibling.getAnimations()[0].effect.getKeyframes().map(frame => parseFloat(frame.height));
  });
  assert.equal(openFrames[0], 0);
  assert.ok(openFrames[1] > 0);
});

test('the live Measures picker collapses incompatible facts and follows columns and filters', async t => {
  const page = await openWorkspace(t, 'snapshot');
  const models = [{ id: 'sales', label: 'Sales' }, { id: 'purchasing', label: 'Purchasing' }];
  await page.route(/\/api\/catalog(?:\?|$)/, route => {
    const source = new URL(route.request().url()).searchParams.get('model') || 'sales';
    const label = models.find(model => model.id === source).label;
    const specific = source === 'sales'
      ? { id: 'customer.customer', entity: 'customer', label: 'Customer Number' }
      : { id: 'shipping_vendor.vendorname', entity: 'shipping_vendor', label: 'Vendor Name' };
    return route.fulfill({ json: {
      id: source, label, sourceLabel: 'Live PPRODW', models, revision: source,
      entities: { [source]: label, product: 'Products', measure: 'Measures',
        [specific.entity]: source === 'sales' ? 'Customer' : 'Shipping Vendor' },
      fields: [
        { id: source + '.total', entity: source, label: source === 'sales' ? 'Sales Amount' : 'Ordered Quantity', kind: 'quantity', measure: true },
        { id: 'product.description', entity: 'product', label: 'Product Description', kind: 'text', measure: false },
        { id: 'product.productcategory1', entity: 'product', label: 'Product Category 1 Code', kind: 'text', measure: false },
        ...(source === 'sales' ? [{ id: 'product.salesflag', entity: 'product', label: 'Sales Product Flag', kind: 'text', measure: false }] : []),
        { ...specific, kind: 'text', measure: false, valueSuggestions: false },
      ],
      starter: { version: 3, source, mode: 'summary', fields: [], catalogRevision: source },
    } });
  });
  await page.reload();
  await page.getByRole('button', { name: 'New dataset' }).click();
  const objects = page.getByRole('complementary', { name: 'Objects' });
  const facts = objects.getByRole('button', { name: 'Measures', exact: true });
  const dimensions = objects.getByRole('button', { name: 'Attributes', exact: true });
  const tooltip = page.locator('.object-picker-hint');
  const search = objects.getByRole('searchbox');
  await facts.waitFor();
  const rootGroups = objects.locator('.field-groups > .field-group > button');
  assert.deepEqual(await rootGroups.allTextContents(), ['Purchasing', 'Sales']);
  await dimensions.click();
  await search.fill('sales product flag');
  await objects.locator('.object-result-path').filter({ hasText: /^Products$/ }).hover();
  await tooltip.getByText('Used by Sales, Purchasing', { exact: true }).waitFor();
  const flag = objects.getByRole('checkbox', { name: 'Sales Product Flag', exact: true });
  await flag.locator('..').hover();
  await tooltip.getByText('Used by Sales', { exact: true }).waitFor();
  await search.clear();
  await rootGroups.filter({ hasText: /^Products$/ }).click();
  await objects.locator('[data-object-group="product"] > button').click();
  const product = objects.getByRole('checkbox', { name: 'Product Description' });
  await product.click();
  await objects.getByRole('checkbox', { name: 'Product Category 1 Code', exact: true }).click();
  await facts.click();
  const sales = objects.getByRole('button', { name: 'Sales', exact: true });
  const purchasing = objects.getByRole('button', { name: 'Purchasing', exact: true });
  await sales.hover();
  await tooltip.getByText('Measures from sales lines, including sales, credits, cost, and shipped quantity.', { exact: true }).waitFor();
  assert.equal(await tooltip.getByText(/^Used by /).count(), 0);
  assert.notEqual(await sales.locator('.entity-icon path').getAttribute('d'),
    await purchasing.locator('.entity-icon path').getAttribute('d'));
  await sales.click();
  await purchasing.click();
  const quantity = objects.getByRole('checkbox', { name: 'Ordered Quantity' });
  await quantity.waitFor();
  await quantity.locator('..').hover();
  await tooltip.getByText(/Adds a sum when selected\./).waitFor();
  await dimensions.click();
  await rootGroups.filter({ hasText: /^Customers$/ }).click();
  await objects.locator('[data-object-group="customer"] > button').click();
  const customer = objects.getByRole('checkbox', { name: 'Customer Number', exact: true });
  await customer.click();
  await facts.click();
  assert.ok(await sales.isEnabled());
  assert.ok(await purchasing.isDisabled());
  assert.equal(await purchasing.getAttribute('aria-expanded'), 'false');
  await purchasing.hover();
  await tooltip.getByText('This dataset uses Sales.', { exact: true }).waitFor();
  await quantity.waitFor({ state: 'detached' });
  await search.fill('ordered quantity');
  assert.equal(await quantity.count(), 0);
  await search.fill('');
  await dimensions.click();
  await customer.click();
  await facts.click();
  assert.ok(await purchasing.isEnabled());
  assert.equal(await purchasing.getAttribute('aria-expanded'), 'false');
  await dimensions.click();
  await objects.getByRole('button', { name: 'Vendors', exact: true }).click();
  await objects.getByRole('button', { name: 'Shipping Vendor', exact: true }).click();
  const vendor = objects.getByRole('checkbox', { name: 'Vendor Name', exact: true });
  await vendor.press('Shift+ArrowDown');
  await page.locator('#filter-condition').selectOption('blank');
  await page.getByRole('button', { name: 'Apply filter' }).click();
  await page.getByRole('switch', { name: 'Enable filter 1 on Vendor Name' }).click();
  await facts.click();
  assert.ok(await sales.isDisabled());
  assert.equal(await sales.getAttribute('aria-expanded'), 'false');
  await page.getByRole('button', { name: 'Remove filter 1' }).click();
  await page.getByRole('button', { name: 'Close Filters' }).click();
  assert.ok(await sales.isEnabled());
  await sales.click();
  const amount = objects.getByRole('checkbox', { name: 'Sales Amount' });
  await amount.press('Shift+ArrowDown');
  await page.locator('#filter-condition').selectOption('blank');
  await page.getByRole('button', { name: 'Apply filter' }).click();
  assert.ok(await purchasing.isDisabled());
  await page.getByRole('switch', { name: 'Enable filter 1 on Sales Amount' }).click();
  assert.ok(await purchasing.isDisabled());
  await page.getByRole('button', { name: 'Remove filter 1' }).click();
  assert.ok(await purchasing.isEnabled());
  await page.getByRole('button', { name: 'Close Filters' }).click();
  await purchasing.click();
  await quantity.click();
  assert.ok(await quantity.isChecked());
  assert.ok(await sales.isDisabled());
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.ok(await sales.isEnabled());
  assert.equal(await quantity.isChecked(), false);
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  assert.ok(await sales.isDisabled());
  await dimensions.click();
  assert.ok(await product.isChecked());
  await page.route('**/api/preview', route => route.fulfill({ status: 409, json: { error: 'Preview intercepted' } }));
  const request = page.waitForRequest('**/api/preview');
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  const { definition } = (await request).postDataJSON();
  assert.equal(definition.source, 'purchasing');
  assert.equal(definition.catalogRevision, 'purchasing');
  assert.ok(definition.fields.includes('product.description'));
  assert.ok(definition.fields.includes('product.productcategory1'));
  assert.ok(Object.values(definition.measures).some(measure => measure.left.field === 'purchasing.total'));
});

test('company sales survive drag, undo, redo, click-to-sum, preview, save and reopen', async t => {
  const manifest = JSON.parse(readFileSync(new URL('../../data/bundled-snapshot/manifest.json', import.meta.url), 'utf8'));
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  const expected = Object.entries(manifest.verification.by_company).map(([company, totals]) =>
    [company, currency.format(Number(totals.sales))]).sort();
  assert.deepEqual(expected.map(([company]) => company), ['0001', '0030']);

  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  const preview = page.getByRole('region', { name: 'Preview Dataset', exact: true });
  const previewLabel = page.locator('.editor-header').getByText('Preview Dataset', { exact: true });
  assert.equal(await previewLabel.evaluate(label => label.tabIndex < 0 && !label.closest('button, a, [role="tab"]')), true);
  await (await objectField(page, 'Sales Company')).dragTo(preview);
  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  const companyHeader = preview.getByRole('button', { name: 'Rename column Sales Company', exact: true });
  await companyHeader.waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await companyHeader.waitFor({ state: 'hidden' });
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await companyHeader.waitFor();

  const sales = await objectField(page, 'Sales');
  const checkbox = sales.getByRole('checkbox', { name: 'Sales', exact: true });
  const sumHeader = preview.getByRole('button', { name: 'Rename column Sum of Sales', exact: true });
  await sales.click();
  await sumHeader.waitFor();
  assert.ok(await checkbox.isChecked());
  const objects = page.getByRole('complementary', { name: 'Objects' });
  assert.equal(await objects.getByRole('checkbox', { name: 'Sum of Sales', exact: true }).count(), 0);
  await sales.click();
  await sumHeader.waitFor({ state: 'hidden' });
  assert.equal(await checkbox.isChecked(), false);
  await sales.click();
  await sumHeader.waitFor();
  assert.equal(await objects.getByRole('checkbox', { name: 'Sum of Sales', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  const editSum = page.getByRole('button', { name: 'Edit measure Sum of Sales', exact: true });
  await editSum.click();
  const formula = page.getByRole('form', { name: 'Measure formula' });
  const display = formula.getByRole('group', { name: 'Display as', exact: true });
  assert.deepEqual(await display.getByRole('radio').count(), 3);
  assert.equal(await display.getByRole('combobox').count(), 0);
  const currencyOption = display.getByRole('radio', { name: 'Currency ($)', exact: true });
  assert.ok(await currencyOption.isChecked());
  await currencyOption.press('ArrowRight');
  assert.ok(await display.getByRole('radio', { name: 'Percent (%)', exact: true }).isChecked());
  await formula.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await editSum.click();
  assert.ok(await display.getByRole('radio', { name: 'Percent (%)', exact: true }).isChecked());
  await display.getByText('Currency ($)', { exact: true }).click();
  await formula.getByRole('button', { name: 'Apply changes', exact: true }).click();
  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  await checkCompanySales(preview.getByRole('table'), expected);
  const controls = page.getByRole('group', { name: 'Preview controls' });
  assert.equal(await controls.getByText(/^Last (successful )?run\b/).count(), 0);

  const name = 'Company sales browser check';
  await saveDataset(page, name);
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name, exact: true }).click();
  await checkCompanySales(page.getByRole('region', { name: 'Dataset results' }).getByRole('table'), expected);

  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  await checkCompanySales(preview.getByRole('table'), expected);
});

test('dropping Sales adds one sum and the saved sum restores its source column', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  const preview = page.getByRole('region', { name: 'Preview Dataset', exact: true });
  await (await objectField(page, 'Sales Company')).click();
  const sales = await objectField(page, 'Sales');
  const canvas = await preview.boundingBox();
  await sales.dragTo(preview, { targetPosition: { x: canvas.width - 30, y: 145 } });
  const edit = page.getByRole('button', { name: 'Edit measure Sum of Sales', exact: true });
  await edit.waitFor();
  await sales.dragTo(page.getByRole('button', { name: 'Fields', exact: true }));
  assert.equal(await edit.count(), 1);
  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  const manifest = JSON.parse(readFileSync(new URL('../../data/bundled-snapshot/manifest.json', import.meta.url), 'utf8'));
  const currency = new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' });
  await checkCompanySales(preview.getByRole('table'), Object.entries(manifest.verification.by_company)
    .map(([company, totals]) => [company, currency.format(Number(totals.sales))]).sort());

  await saveDataset(page, 'Sales totals');
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Sales totals', exact: true }).click();
  const pickerRow = await objectField(page, 'Sales');
  assert.ok(await pickerRow.getByRole('checkbox', { name: 'Sales', exact: true }).isChecked());
  assert.equal(await pickerRow.evaluate(row => row.closest('[data-object-group]').dataset.objectGroup), 'sales');
  assert.equal(await page.locator('[data-object-group="measure"]').count(), 0);
  assert.equal(await page.getByRole('checkbox', { name: 'Sum of Sales', exact: true }).count(), 0);
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  await edit.click();
  const form = page.getByRole('form', { name: 'Measure formula' });
  assert.ok(await form.getByRole('radio', { name: 'Sum', exact: true }).isChecked());
  assert.equal(await form.getByLabel('Field', { exact: true }).count(), 0);
  assert.equal(await form.getByText('[Sales].[Sales]', { exact: true }).count(), 1);
  assert.equal(await form.locator('output').count(), 0);
  const nameInput = form.getByRole('textbox', { name: 'Measure name' });
  const { input, heading, label, source } = await nameInput.evaluate(input => {
    const heading = input.previousElementSibling;
    const rect = element => element.getBoundingClientRect().toJSON();
    return { input: rect(input), heading: rect(heading), label: rect(heading.firstElementChild), source: rect(heading.lastElementChild) };
  });
  assert.equal(input.width, heading.width);
  assert.ok(label.right <= source.left && Math.abs(label.top - source.top) < 2);
  await form.getByText('Average', { exact: true }).click();
  assert.equal(await form.getByRole('textbox', { name: 'Measure name' }).inputValue(), 'Average of Sales');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await edit.click();
  const summarize = form.getByRole('switch', { name: 'Summarize', exact: true });
  assert.equal(await summarize.getAttribute('aria-checked'), 'true');
  await summarize.press('Space');
  assert.equal(await summarize.getAttribute('aria-checked'), 'false');
  assert.equal(await form.getByRole('radio').count(), 0);
  await form.getByRole('button', { name: 'Apply changes' }).click();
  const raw = page.getByRole('button', { name: 'Convert Sales to a measure', exact: true });
  await raw.waitFor();
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await edit.waitFor();
  await page.getByRole('button', { name: 'Redo', exact: true }).click();
  await raw.waitFor();
  await raw.click();
  assert.equal(await summarize.getAttribute('aria-checked'), 'false');
  assert.equal(await form.getByRole('radio').count(), 0);
  await summarize.press('Space');
  assert.ok(await form.getByRole('radio', { name: 'Sum', exact: true }).isChecked());
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  await saveDataset(page);
  const library = await api(page, '/api/library');
  const saved = library.reports.find(report => report.name === 'Sales totals');
  const { definition } = await api(page, '/api/reports/' + saved.id);
  assert.deepEqual(definition.fields, ['sales.company', 'sales.sales']);
  assert.ok(definition.groupBy.includes('sales.sales'));
  assert.equal(Object.keys(definition.measures ?? {}).length, 0);
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.getByRole('button', { name: 'Edit Sales totals', exact: true }).click();
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  await raw.click();
  assert.equal(await summarize.getAttribute('aria-checked'), 'false');
});

test('restoring a saved average keeps the source, filters and sort together', async t => {
  const page = await openWorkspace(t, 'snapshot');
  const { starter } = await api(page, '/api/catalog');
  const sales = 'sales.sales', company = 'sales.company', avg = 'measure.average', count = 'measure.companies';
  const name = 'Saved single-field measures';
  const { id } = await api(page, '/api/reports', { name, definition: {
    version: starter.version, source: starter.source, mode: 'summary', fields: [company, sales, avg, count], groupBy: [company, sales],
    measures: {
      [avg]: { name: 'Mean sales', format: 'currency', left: { field: sales, aggregation: 'avg' } },
      [count]: { name: 'Companies', format: 'quantity', left: { field: company, aggregation: 'unique' } },
    },
    filters: [
      { field: sales, scope: 'input', op: 'gt', value: '0', enabled: true },
      { field: avg, scope: 'output', op: 'gte', value: '1', enabled: true },
      { field: count, scope: 'output', op: 'gte', value: '1', enabled: true },
    ],
    order: [{ field: avg, direction: 'desc', priority: 1 }],
  } });
  await page.reload();
  await page.getByRole('button', { name: 'Edit ' + name, exact: true }).click();
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  await page.getByRole('button', { name: 'Edit measure Companies', exact: true }).click();
  const form = page.getByRole('form', { name: 'Measure formula' });
  assert.ok(await form.getByRole('switch', { name: 'Summarize', exact: true }).isDisabled());
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Edit measure Mean sales', exact: true }).click();
  await form.getByRole('switch', { name: 'Summarize', exact: true }).click();
  await form.getByRole('button', { name: 'Apply changes' }).click();
  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  await saveDataset(page);
  const { definition } = await api(page, '/api/reports/' + id);
  assert.deepEqual(definition.fields, [company, sales, count]);
  assert.deepEqual(definition.filters.map(rule => [rule.field, rule.scope]), [[sales, 'input'], [sales, 'output'], [count, 'output']]);
  assert.equal(definition.order[0].field, sales);
  assert.equal(definition.order[0].direction, 'desc');
});

test('Custom Column creates a multi-field aggregate independently of an existing column', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  await (await objectField(page, 'Sales Company')).click();
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  await page.getByRole('button', { name: 'Custom Column', exact: true }).click();
  const form = page.getByRole('form', { name: 'Custom column' });
  await form.getByRole('textbox', { name: 'Field name' }).fill('Sales per case');
  await form.getByRole('combobox', { name: 'Field', exact: true }).selectOption({ label: 'Sales' });
  assert.equal(await form.getByLabel('Operation').count(), 0);
  assert.equal(await form.getByRole('button', { name: 'Write SQL' }).count(), 0);
  await form.getByRole('button', { name: 'Add operation' }).click();
  await form.getByLabel('Operation').selectOption('/');
  await form.getByRole('combobox', { name: 'Second field', exact: true }).selectOption({ label: 'Shipped Case Equivalents' });
  await form.getByRole('button', { name: 'Add field' }).click();
  await page.getByRole('button', { name: 'Edit measure Sales per case', exact: true }).click();
  assert.equal(await form.getByRole('switch', { name: 'Summarize', exact: true }).count(), 0);
  assert.equal(await form.locator('output').count(), 0);
  assert.equal(await form.getByLabel('Operation').inputValue(), '/');
  await form.getByRole('button', { name: 'Cancel' }).click();
  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  const pickerRow = await objectField(page, 'Sales per case');
  assert.equal(await pickerRow.evaluate(row => row.closest('[data-object-group]').dataset.objectGroup), 'measure');
  assert.equal(await pickerRow.evaluate(row => row.closest('[data-object-group]').querySelector('.group-title strong').textContent),
    'Custom Fields');
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  await page.getByRole('table', { name: 'Preview table' }).getByRole('cell', { name: '0001', exact: true }).waitFor();
});

test('preview centers fitting tables and keeps wide tables scrollable', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  await (await objectField(page, 'Sales Company')).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  const preview = page.getByRole('region', { name: 'Preview Dataset', exact: true });
  await preview.getByRole('cell', { name: '0001', exact: true }).first().waitFor();
  const gaps = () => preview.evaluate(canvas => {
    const table = canvas.querySelector('.preview-table-wrap').getBoundingClientRect();
    const bounds = canvas.getBoundingClientRect();
    const left = bounds.left + canvas.clientLeft;
    return { top: table.top - bounds.top, left: table.left - left, right: left + canvas.clientWidth - table.right };
  });
  const initial = await gaps();
  assert.ok(initial.top > 0 && initial.left > 0 && Math.abs(initial.left - initial.right) < 1);
  assert.equal(await page.getByRole('group', { name: 'Table alignment' }).count(), 0);

  const resize = preview.getByRole('separator', { name: 'Resize Sales Company', exact: true });
  for (let i = 0; i < 16; i++) await resize.press('ArrowRight');
  await page.setViewportSize({ width: 390, height: 960 });
  await preview.evaluate(canvas => { canvas.scrollLeft = 0; });
  const start = await gaps();
  assert.ok(Math.abs(start.left) < 1 && start.right < -1, 'The first column starts at the scrollable edge');
  assert.ok(await preview.evaluate(canvas => {
    const overflow = canvas.scrollWidth - canvas.clientWidth;
    canvas.scrollLeft = overflow;
    return overflow > 0 && Math.abs(canvas.scrollLeft - overflow) < 1;
  }));
  const end = await gaps();
  assert.ok(Math.abs(end.right) < 1, 'The last column can be scrolled into view');
  await page.getByRole('button', { name: 'Auto-fit columns' }).click();
  const fitted = await gaps();
  assert.ok(fitted.left > 0 && Math.abs(fitted.left - fitted.right) < 1);
});

test('the dataset title animates inline editing and preserves keyboard and narrow layouts', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.getByRole('button', { name: 'New dataset' }).click();
  const title = page.getByRole('button', { name: 'Rename dataset: Untitled dataset', exact: true });
  assert.equal(await title.locator('span').first().evaluate(label => {
    const text = document.createRange();
    text.selectNodeContents(label);
    return text.getClientRects().length;
  }), 1);
  assert.equal(await title.locator('.rename-title-pencil').evaluate(icon => getComputedStyle(icon).animationName), 'timer-pop-in');
  await title.hover();
  await page.waitForFunction(() => getComputedStyle(document.querySelector('.rename-title')).backgroundColor === 'rgb(255, 255, 255)');
  const header = page.locator('.editor-bar');
  const heading = await header.boundingBox();
  const titleSize = await title.evaluate(button => getComputedStyle(button).fontSize);
  await title.press('Enter');
  const form = page.getByRole('form', { name: 'Edit dataset title' });
  const edit = form.getByRole('textbox', { name: 'Dataset title', exact: true });
  const apply = form.getByRole('button', { name: 'Apply title', exact: true });
  const cancel = form.getByRole('button', { name: 'Cancel', exact: true });
  assert.equal(await form.evaluate(element => getComputedStyle(element).animationName), 'title-arrive');
  assert.equal(await edit.evaluate(input => getComputedStyle(input).fontSize), titleSize);
  assert.equal((await header.boundingBox()).height, heading.height);
  const buttonColors = button => button.evaluate(element => {
    const { color, backgroundColor } = getComputedStyle(element);
    return [color, backgroundColor];
  });
  const buttonSize = button => button.evaluate(element => [element.offsetWidth, element.offsetHeight]);
  const undo = page.getByRole('group', { name: 'Edit history' }).getByRole('button', { name: 'Undo', exact: true });
  const undoSize = await buttonSize(undo);
  for (const button of [apply, cancel]) {
    assert.deepEqual(await buttonSize(button), undoSize);
  }
  assert.deepEqual(await buttonColors(apply), ['rgb(6, 102, 120)', 'rgb(231, 244, 247)']);
  assert.deepEqual(await buttonColors(cancel), ['rgb(163, 43, 46)', 'rgb(255, 255, 255)']);
  await cancel.hover();
  assert.deepEqual(await buttonColors(cancel), ['rgb(163, 43, 46)', 'rgb(255, 240, 239)']);
  const initialWidth = (await form.boundingBox()).width;
  await edit.press('End');
  await edit.evaluate(input => {
    input.dataset.scrollFrames = '0';
    input.dataset.maxTypingScroll = '0';
    input.dataset.maxWidthJump = '0';
    input.addEventListener('input', () => requestAnimationFrame(() => {
      const animatedWidth = parseFloat(getComputedStyle(input).getPropertyValue('--title-input-width'));
      const widthJump = input.getBoundingClientRect().width - animatedWidth;
      input.dataset.scrollFrames = String(Number(input.dataset.scrollFrames) + 1);
      input.dataset.maxTypingScroll = String(Math.max(Number(input.dataset.maxTypingScroll), input.scrollLeft));
      input.dataset.maxWidthJump = String(Math.max(Number(input.dataset.maxWidthJump), widthJump));
    }));
    input.addEventListener('transitionrun', event => {
      if (event.propertyName === '--title-input-width') input.dataset.widthAnimated = 'true';
    }, { once: true });
  });
  const typing = ' by customer region';
  await edit.pressSequentially(typing, { delay: 90 });
  await page.waitForFunction(count => Number(document.querySelector('.title-edit input').dataset.scrollFrames) >= count, typing.length);
  assert.ok(Number(await edit.getAttribute('data-max-width-jump')) < 5);
  const rapidTyping = ' WWWwwww testing';
  await edit.pressSequentially(rapidTyping, { delay: 35 });
  await page.waitForFunction(count => Number(document.querySelector('.title-edit input').dataset.scrollFrames) >= count,
    typing.length + rapidTyping.length);
  assert.equal(await edit.getAttribute('data-max-typing-scroll'), '0');
  await edit.fill('Weekly sales by company, region, and product');
  await page.waitForFunction(width => document.querySelector('.title-edit').getBoundingClientRect().width > width + 120, initialWidth);
  assert.equal(await edit.getAttribute('data-width-animated'), 'true');
  await edit.fill('  ');
  assert.ok(await apply.isDisabled());
  await edit.fill('Weekly sales');
  await page.waitForFunction(width => document.querySelector('.title-edit').getBoundingClientRect().width < width, initialWidth);
  await edit.press('Enter');
  const renamed = page.getByRole('button', { name: 'Rename dataset: Weekly sales', exact: true });
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Rename dataset: Weekly sales');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await renamed.locator('.rename-title-pencil').evaluate(icon => getComputedStyle(icon).animationName), 'none');
  await page.setViewportSize({ width: 360, height: 700 });
  await renamed.click();
  assert.equal(await form.evaluate(element => getComputedStyle(element).animationName), 'none');
  assert.ok(await form.evaluate(element => element.getBoundingClientRect().right <= innerWidth));
  assert.equal((await apply.boundingBox()).y, (await cancel.boundingBox()).y);
  await edit.fill('W'.repeat(80));
  assert.ok(await cancel.evaluate(button => button.getBoundingClientRect().right < innerWidth));
  await cancel.press('Escape');
  await page.waitForFunction(() => document.activeElement?.getAttribute('aria-label') === 'Rename dataset: Weekly sales');
});

test('returning columns to Objects shows feedback only on a completed removal', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  const company = await objectField(page, 'Sales Company');
  await company.click();
  const previewHeader = page.getByRole('button', { name: 'Rename column Sales Company', exact: true });
  const objects = page.getByRole('complementary', { name: 'Objects' });
  const chip = page.locator('.objects-return-chip');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  const [start, target] = await Promise.all([previewHeader.boundingBox(), objects.boundingBox()]);
  await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
  await page.mouse.down();
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 6 });
  await objects.getByText('Drop to remove', { exact: true }).waitFor();
  await page.keyboard.press('Escape');
  await page.mouse.up();
  assert.equal(await chip.count(), 0);
  assert.ok(await previewHeader.isVisible());
  await previewHeader.dragTo(objects);
  await chip.filter({ hasText: /^Sales Company$/ }).waitFor();
  const keyframes = await chip.evaluate(node => node.getAnimations()[0].effect.getKeyframes());
  assert.match(keyframes[0].transform, /scale\(1\)/);
  assert.match(keyframes.at(-1).transform, /translate/);
  await previewHeader.waitFor({ state: 'detached' });
  await chip.waitFor({ state: 'detached' });

  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const rail = page.getByRole('group', { name: 'Builder sidebar' });
  await rail.getByRole('button', { name: 'Collapse Objects', exact: true }).click();
  await rail.getByRole('button', { name: 'Fields', exact: true }).click();
  const fields = page.getByRole('dialog', { name: 'Fields', exact: true });
  await fields.getByRole('button', { name: 'Convert Sales Company to a measure', exact: true })
    .dragTo(rail.getByRole('button', { name: 'Expand Objects', exact: true }));
  await chip.filter({ hasText: /^Removed Sales Company$/ }).waitFor();
  assert.ok(await chip.evaluate(node => node.getAnimations()[0].effect.getKeyframes().every(frame => !frame.transform)));
  await previewHeader.waitFor({ state: 'detached' });
});

test('the preview tab and toolbar share a countdown edge after resizing', async t => {
  const page = await openWorkspace(t, 'snapshot');
  const catalog = await api(page, '/api/catalog');
  await page.route('**/api/catalog?*', route => route.fulfill({ json: { ...catalog, previewTimeoutSeconds: 30 } }));
  let pendingPreview;
  await page.route('**/api/preview', route => { pendingPreview = route; });

  await page.getByRole('button', { name: 'New dataset' }).click();
  const heading = page.locator('#preview-heading');
  assert.equal(await heading.evaluate(el => getComputedStyle(el).boxShadow), 'none');
  await (await objectField(page, 'Sales Company')).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  await page.getByRole('progressbar', { name: 'Preview timeout' }).waitFor();

  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 960 });
    await page.waitForFunction(() => {
      const bar = document.querySelector('.preview-submenu .preview-timeout-track')?.firstElementChild;
      const tab = document.querySelector('#preview-heading .preview-timeout-track')?.firstElementChild;
      if (!bar || !tab || getComputedStyle(tab).animationName !== 'preview-countdown-drain') return false;
      const a = bar.getBoundingClientRect(), b = tab.getBoundingClientRect();
      return a.width > 0 && Math.abs(a.left - b.left) < 1 && Math.abs(a.right - b.right) < 1;
    });
  }
  await page.getByRole('button', { name: 'Cancel preview', exact: true }).click();
  await pendingPreview?.abort().catch(() => {});
  await heading.locator('.preview-timeout-track').waitFor({ state: 'detached' });
});

test('hover-opened panes close on cancel or outside drops and stay open after accepted drops', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  const rail = page.getByRole('group', { name: 'Builder sidebar' });
  async function dropThroughSidebar(column, destination, release = 'inside') {
    const button = rail.getByRole('button', { name: destination, exact: true });
    const pane = page.getByRole('dialog', { name: destination, exact: true });
    const [start, hover] = await Promise.all([column.boundingBox(), button.boundingBox()]);
    await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2);
    await page.mouse.down();
    try {
      await page.mouse.move(hover.x + hover.width / 2, hover.y + hover.height / 2, { steps: 8 });
      await pane.waitFor();
      if (release === 'cancel') await page.keyboard.press('Escape');
      else if (release === 'preview') {
        const preview = await page.locator('#report-preview').boundingBox();
        await page.mouse.move(preview.x + 40, preview.y + 100, { steps: 8 });
      } else {
        const target = await pane.locator('.query-scroll').boundingBox();
        await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 8 });
      }
    } finally {
      await page.mouse.up();
    }
    return pane;
  }
  const company = await objectField(page, 'Sales Company');
  const fields = await dropThroughSidebar(company, 'Fields', 'cancel');
  await fields.waitFor({ state: 'hidden' });
  await dropThroughSidebar(company, 'Fields', 'preview');
  await fields.waitFor({ state: 'hidden' });
  await dropThroughSidebar(await objectField(page, 'Sales'), 'Fields');
  await fields.getByRole('button', { name: 'Edit measure Sum of Sales', exact: true }).waitFor();
  await fields.getByRole('button', { name: 'Convert Sales Company to a measure', exact: true }).waitFor();
  await dropThroughSidebar(await objectField(page, 'Sales'), 'Fields', 'cancel');
  assert.ok(await fields.isVisible());
  await fields.getByRole('button', { name: 'Close Fields', exact: true }).click();
  const header = page.getByRole('button', { name: 'Rename column Sales Company', exact: true });
  const filters = await dropThroughSidebar(header, 'Filters');
  await filters.getByRole('button', { name: 'Apply filter', exact: true }).waitFor();
});

test('a Fields row follows the pointer outside the pane and reorders on drop', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  const names = ['Sales Company', 'Warehouse Code', 'Warehouse Name'];
  for (const name of names) await (await objectField(page, name)).click();
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  const pane = page.getByRole('dialog', { name: 'Fields', exact: true });
  const rows = pane.locator('.field-stack > .field-line');
  const order = () => rows.locator('.field-open > span').allTextContents();
  assert.deepEqual(await order(), names);

  const [first, second, last, panel] = await Promise.all([
    rows.nth(0).boundingBox(), rows.nth(1).boundingBox(), rows.nth(2).boundingBox(), pane.boundingBox(),
  ]);
  const start = { x: first.x + 45, y: first.y + first.height / 2 };
  const inside = { x: start.x + 24, y: last.y + last.height - 5 };
  const outside = { x: panel.x - 60, y: start.y + 15 };
  const image = page.locator('.field-drag-image');
  async function pickUp() {
    await page.mouse.move(start.x, start.y);
    await page.mouse.down();
  }
  async function dragTo(point) {
    await page.mouse.move(point.x, point.y, { steps: 6 });
    const box = await image.boundingBox();
    assert.ok(box && Math.abs(box.x - first.x - point.x + start.x) < 1);
    assert.ok(box && Math.abs(box.y - first.y - point.y + start.y) < 1);
  }

  await pickUp();
  try {
    await dragTo(inside);
    assert.ok((await rows.nth(1).boundingBox()).y < second.y);
    assert.equal(await image.locator('.field-open > span').textContent(), names[0]);
    await dragTo(outside);
    await page.keyboard.press('Escape');
  } finally { await page.mouse.up(); }
  await image.waitFor({ state: 'detached' });
  assert.deepEqual(await order(), names);

  await pickUp();
  try { await dragTo(inside); } finally { await page.mouse.up(); }
  await image.waitFor({ state: 'detached' });
  assert.deepEqual(await order(), [names[1], names[2], names[0]]);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  assert.deepEqual(await order(), names);
});

const postgresOnly = {
  skip: !process.env.REPORT_BUILDER_TEST_POSTGRES_DSN && 'Set REPORT_BUILDER_TEST_POSTGRES_DSN for the disposable PostgreSQL test',
};

test('the snapshot SQL pane explains that the preview does not use SQL', async t => {
  const page = await openWorkspace(t, 'snapshot');
  await page.getByRole('button', { name: 'New dataset' }).click();
  const sql = page.getByRole('button', { name: 'Preview SQL', exact: true });
  assert.equal(await sql.evaluate(button => button.previousElementSibling?.getAttribute('aria-label')), 'Filters');
  await sql.click();
  const pane = page.getByRole('dialog', { name: 'Preview SQL' });
  await pane.getByText('The CSV snapshot preview does not use SQL.', { exact: true }).waitFor();
  const header = pane.locator(':scope > .builder-pane-heading');
  const copy = pane.getByRole('button', { name: 'Copy', exact: true });
  assert.ok(await copy.isDisabled());
  assert.ok(await copy.evaluate(button => button.matches('.field-pane-actions > .primary-btn')));
  await header.getByRole('button', { name: 'Preview SQL Help', exact: true }).click();
  const help = page.getByRole('dialog', { name: 'Preview SQL Help', exact: true });
  await help.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await pane.getByRole('button', { name: 'Close Preview SQL' }).press('Escape');
  await pane.waitFor({ state: 'hidden' });
  assert.equal(await sql.getAttribute('aria-expanded'), 'false');
});

test('PostgreSQL Custom Column creates guided and SQL calculations through one editor', postgresOnly, async t => {
  const page = await openWorkspace(t, 'postgres');
  await page.getByRole('button', { name: 'New dataset' }).click();
  await page.getByRole('button', { name: 'Work hours', exact: true }).click();
  await (await objectField(page, 'Team')).click();
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  const add = page.getByRole('button', { name: 'Custom Column', exact: true });
  await add.click();

  const form = page.getByRole('form', { name: 'Custom column' });
  const name = form.getByRole('textbox', { name: 'Field name', exact: true });
  const expression = form.getByRole('textbox', { name: 'SQL expression' });
  const field = form.getByRole('combobox', { name: 'Field', exact: true });
  const operation = form.getByRole('combobox', { name: 'Operation' });
  assert.equal(await expression.count(), 0);
  assert.equal(await operation.count(), 0);
  await name.fill('Hours less one');
  await field.selectOption('work.hours');
  await form.getByRole('combobox', { name: 'Summarize by', exact: true }).selectOption('sum');
  await form.getByRole('button', { name: 'Add operation' }).click();
  await operation.selectOption('-');
  await form.getByRole('group', { name: 'Value type' }).getByRole('radio', { name: 'Number', exact: true }).press('Space');
  await form.getByRole('textbox', { name: 'Number', exact: true }).fill('1');
  await form.getByRole('button', { name: 'Write SQL' }).click();
  await expression.waitFor();
  assert.equal(await name.inputValue(), 'Hours less one');
  await form.getByRole('button', { name: 'Build formula' }).click();
  assert.equal(await field.inputValue(), 'work.hours');
  assert.equal(await operation.inputValue(), '-');
  assert.equal(await form.getByRole('textbox', { name: 'Number', exact: true }).inputValue(), '1');
  await form.getByRole('button', { name: 'Add field' }).click();

  await page.getByRole('button', { name: 'Edit measure Hours less one', exact: true }).click();
  assert.equal(await operation.inputValue(), '-');
  await form.getByRole('button', { name: 'Cancel', exact: true }).click();
  await add.click();
  await form.getByRole('button', { name: 'Write SQL' }).click();
  await name.fill('Hours from SQL');
  await expression.fill('SUM("work"."hours")');
  await form.getByRole('button', { name: 'Add field' }).click();
  await page.getByRole('button', { name: 'Edit SQL Hours from SQL', exact: true }).waitFor();

  await page.getByRole('button', { name: 'Close Fields', exact: true }).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  const preview = page.getByRole('table', { name: 'Preview table' });
  await preview.getByRole('cell', { name: 'North', exact: true }).waitFor();
  assert.deepEqual(await resultRows(preview), [['North', '9', '10'], ['South', '29', '30']]);
});

test('the SQL pane shows the preview query for an unsaved PostgreSQL draft', postgresOnly, async t => {
  const page = await openWorkspace(t, 'postgres');
  await page.getByRole('button', { name: 'New dataset' }).click();
  await page.getByRole('button', { name: 'Work hours', exact: true }).click();
  const sql = page.getByRole('button', { name: 'Preview SQL', exact: true });
  await sql.click();
  const pane = page.getByRole('dialog', { name: 'Preview SQL' });
  await pane.getByText('Add an output field to see its preview SQL.', { exact: true }).waitFor();
  await (await objectField(page, 'Team')).click();
  const statement = pane.getByLabel('Generated preview SQL', { exact: true });
  await statement.getByText(/LIMIT 51/).waitFor();
  assert.match(await statement.textContent(), /\bteam\b/);
  assert.match(await statement.textContent(), /\n +SELECT/);
  await statement.locator('.sql-token-keyword').filter({ hasText: /^SELECT$/ }).first().waitFor();
  await (await objectField(page, 'Hours')).click();
  await statement.getByText(/sum\(/i).waitFor();
  assert.match(await statement.textContent(), /\bhours\b/);
  const copy = pane.getByRole('button', { name: 'Copy', exact: true });
  assert.ok(await copy.isEnabled());
  await page.setViewportSize({ width: 390, height: 960 });
  const layout = await statement.evaluate(code => ({
    whitespace: getComputedStyle(code).whiteSpace, scrolling: code.scrollWidth > code.clientWidth,
  }));
  assert.deepEqual(layout, { whitespace: 'pre', scrolling: true });
});

test('a chart keeps its columns when an older work-hours dataset is reopened and saved', postgresOnly, async t => {
  const page = await openWorkspace(t, 'postgres');
  const { starter } = await api(page, '/api/catalog?model=work');
  const hours = 'work.hours', team = 'work.team', count = 'measure.legacy_work_hours';
  const name = 'Hours by team';
  const { id, revision } = await api(page, '/api/reports', {
    name, definition: { ...starter, fields: [team, hours, count], groupBy: [team],
      aggregations: { [hours]: 'sum' }, measures: {
        [count]: { name: 'Entries', format: 'quantity', left: { field: hours, aggregation: 'count' } },
      } },
  });
  const route = `/api/reports/${id}`;
  const { aliases } = await api(page, `${route}/sql?revision=${revision}`);
  assert.ok(aliases[hours] && aliases[count] && aliases[hours] !== aliases[count]);

  await page.getByRole('button', { name: 'New dataset' }).click();
  await page.getByRole('button', { name: 'Work hours', exact: true }).click();
  await (await objectField(page, 'Team')).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  const preview = page.getByRole('table', { name: 'Preview table' });
  await preview.getByRole('cell', { name: 'North', exact: true }).waitFor();
  await preview.getByRole('cell', { name: 'South', exact: true }).waitFor();
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();

  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  await preview.getByRole('cell', { name: 'North', exact: true }).waitFor();
  const expected = [['North', '10', '2'], ['South', '30', '1']];
  assert.deepEqual(await resultRows(preview), expected);
  await preview.getByRole('button', { name: 'Rename column Hours', exact: true }).click();
  const rename = preview.getByRole('textbox', { name: 'Column name for Hours', exact: true });
  await rename.fill('Total hours');
  await rename.press('Enter');
  await saveDataset(page);

  const updated = await api(page, route);
  assert.equal(updated.revision, revision + 1);
  const promoted = Object.entries(updated.definition.measures).find(([, m]) => m.name === 'Total hours');
  assert.ok(promoted, 'The edited summary must retain its calculated field');
  const after = await api(page, `${route}/sql?revision=${updated.revision}`);
  assert.deepEqual(after.aliases, { [team]: aliases[team], [promoted[0]]: aliases[hours], [count]: aliases[count] });
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.getByRole('button', { name, exact: true }).click();
  const result = page.getByRole('region', { name: 'Dataset results' }).getByRole('table');
  await result.getByRole('columnheader', { name: 'Total hours', exact: true }).waitFor();
  assert.deepEqual(await resultRows(result), expected);
});

test('a saved custom formula can be repaired after its model column changes', postgresOnly, async t => {
  const page = await openWorkspace(t, 'postgres-repair');
  const name = 'Scheduled hours by team';
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await page.getByRole('heading', { name: 'Review dataset fields' }).waitFor();
  const expression = page.getByRole('textbox', { name: 'Expression', exact: true });
  assert.equal(await expression.inputValue(), 'SUM("work"."former_hours")');
  const proceed = page.getByRole('button', { name: 'Continue to editor' });
  assert.ok(await proceed.isDisabled());
  await expression.fill('SUM("work"."missing_hours")');
  await proceed.click();
  await page.getByRole('alert').waitFor();

  const repaired = 'SUM("work"."hours")';
  await expression.fill(repaired);
  await proceed.click();
  await page.getByRole('button', { name: 'Run preview', exact: true }).click();
  const preview = page.getByRole('table', { name: 'Preview table' });
  await preview.getByRole('cell', { name: 'North', exact: true }).waitFor();
  const expected = [['North', '10'], ['South', '30']];
  assert.deepEqual(await resultRows(preview), expected);

  await saveDataset(page);
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.reload();
  await page.getByRole('button', { name, exact: true }).click();
  const result = page.getByRole('region', { name: 'Dataset results' }).getByRole('table');
  await result.getByRole('cell', { name: 'North', exact: true }).waitFor();
  assert.deepEqual(await resultRows(result), expected);
  await page.getByRole('button', { name: 'Datasets', exact: true }).click();
  await page.getByRole('button', { name: `Edit ${name}`, exact: true }).click();
  await page.getByRole('button', { name: 'Fields', exact: true }).click();
  await page.getByRole('button', { name: 'Edit SQL Scheduled hours', exact: true }).click();
  assert.equal(await page.getByRole('textbox', { name: 'SQL expression' }).inputValue(), repaired);
  const format = page.getByRole('group', { name: 'Display as', exact: true });
  assert.equal(await format.getByRole('radio').count(), 6);
  assert.ok(await format.getByRole('radio', { name: 'Number', exact: true }).isChecked());
});
