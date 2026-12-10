# Sri Sathya Sai Mess – Android WebView App

Native Kotlin Android WebView application for **Sri Sathya Sai Mess** implementing real device-level Android Location activation using **Google Play Services Location API** (`SettingsClient`, `LocationSettingsRequest`, `ResolvableApiException`, `IntentSenderRequest`, and `FusedLocationProviderClient`), with automatic fallback to `Settings.ACTION_LOCATION_SOURCE_SETTINGS`.

## How It Works

1. Opens the live **Sri Sathya Sai Mess** HTTPS website inside a secure `WebView` with DOM storage, geolocation, WhatsApp intents, Razorpay/UPI checkout, and backend/database integration preserved.
2. When a customer taps **ENABLE LOCATION** on the lock screen:
   - `AndroidLocationBridge.openLocationSettings()` checks Android runtime location permission (`ACCESS_FINE_LOCATION` / `ACCESS_COARSE_LOCATION`).
   - Builds a high-accuracy `LocationRequest` (`Priority.PRIORITY_HIGH_ACCURACY`) and `LocationSettingsRequest.Builder().addLocationRequest(...).setAlwaysShow(true)`.
   - Calls `LocationServices.getSettingsClient(this).checkLocationSettings(request)`.
   - When `ResolvableApiException` is returned, launches the genuine Android/Google Play Services Location & Google Location Accuracy resolution dialog (**No, thanks** / **Turn on**) via `ActivityResultContracts.StartIntentSenderForResult()` and `IntentSenderRequest`.
   - If Google Play Services throws `SETTINGS_CHANGE_UNAVAILABLE`, falls back cleanly to `Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)`.
3. After the customer taps **Turn on** (or returns from Settings):
   - Re-checks `checkLocationSettings()` and `LocationManagerCompat.isLocationEnabled(...)`.
   - Requests genuine high-accuracy coordinates via `FusedLocationProviderClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, ...)`, validates non-zero `(latitude, longitude)`, and unlocks the website automatically via `window.__onAndroidNativeCoordinates(...)` (with `navigator.geolocation` fallback if needed).
4. If the customer taps **No, thanks**, denies permission, or keeps Device Location OFF:
   - Keeps the website locked behind the Enable Location screen with **ENABLE LOCATION**, **RETRY**, and clear manual steps.

## Building in Android Studio

1. Open the `android-app` folder in **Android Studio**.
2. Confirm `WEBSITE_URL` in `app/build.gradle.kts` matches your deployed HTTPS URL.
3. Sync Gradle and run on an Android device with Google Play Services, or build an APK/AAB via **Build → Build Bundle(s) / APK(s)**.
