/**
 * Automated Verification Script for Owner Dashboard Login & Security
 * Tests all 6 requested scenarios:
 * 1. Owner logs in using correct credentials
 * 2. Owner refreshes the page and session is handled correctly (token verification)
 * 3. Owner logs out and must log in again (token invalidation)
 * 4. Incorrect passwords are rejected
 * 5. Unauthorized users cannot access Owner Dashboard APIs
 * 6. Existing restaurant website features continue working (menu, categories, status)
 */

async function runTests() {
  const baseUrl = 'http://localhost:3000';
  console.log('--- STARTING OWNER DASHBOARD AUTHENTICATION TESTS ---');

  // Scenario 4: Incorrect passwords are rejected
  console.log('\n[TEST 4] Testing incorrect password rejection...');
  const badLoginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'ranjithlakkakula2006@gmail.com',
      password: 'IncorrectPassword999!',
    }),
  });
  const badLoginData = await badLoginRes.json();
  if (badLoginRes.status === 401 && badLoginData.error) {
    console.log('✅ TEST 4 PASSED: Incorrect password was correctly rejected with status 401.');
  } else {
    console.error('❌ TEST 4 FAILED: Incorrect password was not rejected properly:', badLoginRes.status, badLoginData);
    process.exit(1);
  }

  // Scenario 5: Unauthorized users cannot access Owner Dashboard APIs
  console.log('\n[TEST 5] Testing unauthorized access prevention...');
  const unauthOrdersRes = await fetch(`${baseUrl}/api/orders`, {
    headers: { 'Content-Type': 'application/json' },
  });
  const unauthSettingsRes = await fetch(`${baseUrl}/api/admin/api-settings`, {
    headers: { 'Content-Type': 'application/json' },
  });
  if (unauthOrdersRes.status === 401 && unauthSettingsRes.status === 401) {
    console.log('✅ TEST 5 PASSED: Protected Owner Dashboard endpoints (/api/orders & /api/admin/api-settings) strictly rejected unauthenticated requests (401).');
  } else {
    console.error('❌ TEST 5 FAILED: Protected endpoint did not reject unauthenticated request:', unauthOrdersRes.status, unauthSettingsRes.status);
    process.exit(1);
  }

  // Scenario 1: Owner logs in using correct credentials
  console.log('\n[TEST 1] Testing owner login with correct credentials...');
  const loginRes = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      email: 'ranjithlakkakula2006@gmail.com',
      password: 'srisaimess@2023',
    }),
  });
  const loginData = await loginRes.json();
  if (loginRes.ok && loginData.token && loginData.user?.role === 'owner') {
    console.log('✅ TEST 1 PASSED: Owner login successful. Valid token and owner role returned.');
  } else {
    console.error('❌ TEST 1 FAILED: Login failed:', loginRes.status, loginData);
    process.exit(1);
  }
  const authToken = loginData.token;

  // Scenario 2: Owner refreshes the page and session is handled correctly
  console.log('\n[TEST 2] Testing session retention across page refresh / reload...');
  const verifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  const verifyData = await verifyRes.json();
  if (verifyRes.ok && verifyData.valid && verifyData.user?.email === 'ranjithlakkakula2006@gmail.com') {
    console.log('✅ TEST 2 PASSED: Authenticated session verified. Session retained without re-entering password.');
  } else {
    console.error('❌ TEST 2 FAILED: Session verification failed on reload:', verifyRes.status, verifyData);
    process.exit(1);
  }

  // Verify owner can access dashboard APIs with token
  const authOrdersRes = await fetch(`${baseUrl}/api/orders`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (authOrdersRes.ok) {
    const ordersData = await authOrdersRes.json();
    console.log(`✅ TEST 2b PASSED: Owner successfully accessed dashboard orders (${ordersData.length} orders retrieved).`);
  } else {
    console.error('❌ TEST 2b FAILED: Owner could not access dashboard with valid token:', authOrdersRes.status);
    process.exit(1);
  }

  // Scenario 3: Owner logs out and must log in again
  console.log('\n[TEST 3] Testing logout and token invalidation...');
  const logoutRes = await fetch(`${baseUrl}/api/auth/logout`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (logoutRes.ok) {
    console.log('✅ Logout request completed.');
  }
  // After logout, token must be rejected
  const postLogoutVerifyRes = await fetch(`${baseUrl}/api/auth/verify`, {
    headers: { Authorization: `Bearer ${authToken}` },
  });
  if (postLogoutVerifyRes.status === 401) {
    console.log('✅ TEST 3 PASSED: Session revoked after logout. User must log in again.');
  } else {
    console.error('❌ TEST 3 FAILED: Session was still valid after logout:', postLogoutVerifyRes.status);
    process.exit(1);
  }

  // Scenario 6: Existing restaurant website features continue working
  console.log('\n[TEST 6] Testing existing restaurant website features...');
  const [menuRes, catRes, statusRes] = await Promise.all([
    fetch(`${baseUrl}/api/menu/items`),
    fetch(`${baseUrl}/api/menu/categories`),
    fetch(`${baseUrl}/api/restaurant/status`),
  ]);

  const menuData = await menuRes.json();
  const catData = await catRes.json();
  const statusData = await statusRes.json();

  if (menuRes.ok && menuData.length > 0 && catRes.ok && catData.length > 0 && statusRes.ok) {
    console.log(`✅ TEST 6 PASSED: Restaurant features intact. Loaded ${menuData.length} menu items across ${catData.length} categories.`);
  } else {
    console.error('❌ TEST 6 FAILED: Existing website features encountered errors.');
    process.exit(1);
  }

  console.log('\n======================================================');
  console.log('🎉 ALL 6 OWNER DASHBOARD AUTHENTICATION TESTS PASSED!');
  console.log('======================================================');
}

runTests().catch((err) => {
  console.error('Unexpected test error:', err);
  process.exit(1);
});
