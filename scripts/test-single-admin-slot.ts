/**
 * Automated Verification Script for Single Admin Registration & Anti-Duplicate Protection
 */

async function testSingleAdminSystem() {
  const baseUrl = 'http://localhost:3000';
  console.log('=== TESTING SINGLE ADMIN REGISTRATION & LOGIN SYSTEM ===\n');

  // Reset slot first to clean state for test
  await fetch(`${baseUrl}/api/auth/reset-admin-slot`, { method: 'POST' });

  // 1. Check initial slot status
  console.log('[TEST 1] Checking initial slot status...');
  const statusRes1 = await fetch(`${baseUrl}/api/auth/admin-slot-status`);
  const status1 = await statusRes1.json();
  if (status1.is_claimed === false) {
    console.log('✅ TEST 1 PASSED: Admin slot is initially unclaimed (available).');
  } else {
    console.error('❌ TEST 1 FAILED:', status1);
    process.exit(1);
  }

  // 2. Test registration with mismatched passwords
  console.log('\n[TEST 2] Testing registration with mismatched passwords...');
  const mismatchRes = await fetch(`${baseUrl}/api/auth/register-single-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner@srisathyasaimess.com',
      password: 'password123',
      confirm_password: 'differentPassword456',
    }),
  });
  const mismatchData = await mismatchRes.json();
  if (mismatchRes.status === 400 && mismatchData.error.includes('match')) {
    console.log('✅ TEST 2 PASSED: Mismatched passwords correctly rejected.');
  } else {
    console.error('❌ TEST 2 FAILED:', mismatchRes.status, mismatchData);
    process.exit(1);
  }

  // 3. Test registration with short password (< 6 chars)
  console.log('\n[TEST 3] Testing registration with short password...');
  const shortRes = await fetch(`${baseUrl}/api/auth/register-single-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'owner@srisathyasaimess.com',
      password: '123',
      confirm_password: '123',
    }),
  });
  const shortData = await shortRes.json();
  if (shortRes.status === 400 && shortData.error.includes('6 characters')) {
    console.log('✅ TEST 3 PASSED: Short password rejected.');
  } else {
    console.error('❌ TEST 3 FAILED:', shortRes.status, shortData);
    process.exit(1);
  }

  // 4. Test claiming the Single Admin Slot
  console.log('\n[TEST 4] Claiming Single Admin Slot & Creating Account...');
  const claimRes = await fetch(`${baseUrl}/api/auth/register-single-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'ranjithlakkakula2006@gmail.com',
      password: 'AdminSecret@2026',
      confirm_password: 'AdminSecret@2026',
    }),
  });
  const claimData = await claimRes.json();
  if (claimRes.status === 201 && claimData.success && claimData.token) {
    console.log('✅ TEST 4 PASSED: Single Admin Slot successfully claimed. Token generated.');
  } else {
    console.error('❌ TEST 4 FAILED:', claimRes.status, claimData);
    process.exit(1);
  }
  const sessionToken = claimData.token;

  // 5. Test strict anti-duplicate protection (Attempting to register a SECOND admin account)
  console.log('\n[TEST 5] Testing anti-duplicate slot protection...');
  const dupRes = await fetch(`${baseUrl}/api/auth/register-single-admin`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'intruder@example.com',
      password: 'intruderPass123',
      confirm_password: 'intruderPass123',
    }),
  });
  const dupData = await dupRes.json();
  if (dupRes.status === 403 && dupData.error.includes('already been claimed')) {
    console.log('✅ TEST 5 PASSED: Second admin registration strictly BLOCKED with 403 Forbidden.');
  } else {
    console.error('❌ TEST 5 FAILED: Duplicate registration was not blocked:', dupRes.status, dupData);
    process.exit(1);
  }

  // 6. Test Login with the registered credentials
  console.log('\n[TEST 6] Testing Admin Login with registered credentials...');
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'ranjithlakkakula2006@gmail.com',
      password: 'AdminSecret@2026',
    }),
  });
  const loginData = await loginRes.json();
  if (loginRes.ok && loginData.token && loginData.user?.role === 'owner') {
    console.log('✅ TEST 6 PASSED: Registered Admin logged in successfully.');
  } else {
    console.error('❌ TEST 6 FAILED:', loginRes.status, loginData);
    process.exit(1);
  }

  // 7. Test Login rejection with incorrect password
  console.log('\n[TEST 7] Testing rejection of incorrect password...');
  const wrongLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'ranjithlakkakula2006@gmail.com',
      password: 'WrongPassword!',
    }),
  });
  if (wrongLoginRes.status === 401) {
    console.log('✅ TEST 7 PASSED: Incorrect password rejected with 401 Unauthorized.');
  } else {
    console.error('❌ TEST 7 FAILED:', wrongLoginRes.status);
    process.exit(1);
  }

  // 8. Test Dashboard API access with authenticated session
  console.log('\n[TEST 8] Accessing protected Owner Dashboard orders API...');
  const ordersRes = await fetch(`${baseUrl}/api/orders`, {
    headers: { Authorization: `Bearer ${sessionToken}` },
  });
  if (ordersRes.ok) {
    const orders = await ordersRes.json();
    console.log(`✅ TEST 8 PASSED: Owner Dashboard accessed successfully (${orders.length} orders retrieved).`);
  } else {
    console.error('❌ TEST 8 FAILED: Could not access orders:', ordersRes.status);
    process.exit(1);
  }

  // 9. Verify Public Website features remain 100% operational
  console.log('\n[TEST 9] Verifying public restaurant storefront features...');
  const [menuRes, statusRes] = await Promise.all([
    fetch(`${baseUrl}/api/menu/items`),
    fetch(`${baseUrl}/api/restaurant/status`),
  ]);
  const menu = await menuRes.json();
  if (menuRes.ok && menu.length === 17 && statusRes.ok) {
    console.log(`✅ TEST 9 PASSED: All 17 authentic menu items and restaurant status intact.`);
  } else {
    console.error('❌ TEST 9 FAILED: Menu items or restaurant status affected.');
    process.exit(1);
  }

  console.log('\n===============================================================');
  console.log('🎉 ALL 9 SINGLE ADMIN SYSTEM & RESTAURANT TESTS PASSED 100%!');
  console.log('===============================================================');
}

testSingleAdminSystem().catch((e) => {
  console.error('Unexpected test error:', e);
  process.exit(1);
});
