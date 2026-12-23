package com.srisathyasaimess.app

import android.Manifest
import android.annotation.SuppressLint
import android.app.Activity
import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.location.LocationManager
import android.net.Uri
import android.os.Bundle
import android.provider.Settings
import android.view.View
import android.webkit.GeolocationPermissions
import android.webkit.JavascriptInterface
import android.webkit.WebChromeClient
import android.webkit.WebResourceRequest
import android.webkit.WebSettings
import android.webkit.WebView
import android.webkit.WebViewClient
import android.widget.ProgressBar
import androidx.activity.OnBackPressedCallback
import androidx.activity.result.IntentSenderRequest
import androidx.activity.result.contract.ActivityResultContracts
import androidx.appcompat.app.AppCompatActivity
import androidx.core.content.ContextCompat
import androidx.core.location.LocationManagerCompat
import com.google.android.gms.common.api.ApiException
import com.google.android.gms.common.api.ResolvableApiException
import com.google.android.gms.location.FusedLocationProviderClient
import com.google.android.gms.location.LocationRequest
import com.google.android.gms.location.LocationServices
import com.google.android.gms.location.LocationSettingsRequest
import com.google.android.gms.location.LocationSettingsStatusCodes
import com.google.android.gms.location.Priority
import com.google.android.gms.tasks.CancellationTokenSource

class MainActivity : AppCompatActivity() {

    private lateinit var webView: WebView
    private lateinit var loadingSpinner: ProgressBar
    private lateinit var fusedLocationClient: FusedLocationProviderClient

    private var awaitingLocationSettingsReturn = false
    private var resolvePlayServicesAfterPermissionGrant = false
    private var locationCancellationTokenSource: CancellationTokenSource? = null

    private var pendingGeoOrigin: String? = null
    private var pendingGeoCallback: GeolocationPermissions.Callback? = null

    private val trustedHosts: Set<String> by lazy {
        val configuredHost = Uri.parse(BuildConfig.WEBSITE_URL).host
        val vercelHost = BuildConfig.VERCEL_HOST.trim().lowercase()
        buildSet {
            if (!configuredHost.isNullOrBlank()) add(configuredHost.lowercase())
            if (vercelHost.isNotBlank()) add(vercelHost)
            add("srisathyasaimess.com")
            add("www.srisathyasaimess.com")
            add("ais-pre-nhcxom6l5trpu7ab7wdzar-374489365300.asia-northeast1.run.app")
            add("ais-dev-nhcxom6l5trpu7ab7wdzar-374489365300.asia-northeast1.run.app")
        }
    }

    private fun buildHighAccuracyLocationRequest(): LocationRequest {
        return LocationRequest.Builder(Priority.PRIORITY_HIGH_ACCURACY, 5000L)
            .setMinUpdateIntervalMillis(2000L)
            .setMaxUpdateDelayMillis(10000L)
            .build()
    }

    private fun buildLocationSettingsRequest(): LocationSettingsRequest {
        return LocationSettingsRequest.Builder()
            .addLocationRequest(buildHighAccuracyLocationRequest())
            .setAlwaysShow(true)
            .build()
    }

    private val locationPermissionLauncher = registerForActivityResult(
        ActivityResultContracts.RequestMultiplePermissions()
    ) { grants ->
        val granted =
            (grants[Manifest.permission.ACCESS_FINE_LOCATION] == true) ||
                (grants[Manifest.permission.ACCESS_COARSE_LOCATION] == true) ||
                hasLocationPermission()

        // Fulfill any waiting WebChromeClient geolocation prompt
        val geoOrigin = pendingGeoOrigin
        val geoCallback = pendingGeoCallback
        pendingGeoOrigin = null
        pendingGeoCallback = null
        if (geoOrigin != null && geoCallback != null) {
            geoCallback.invoke(geoOrigin, granted && isTrustedOrigin(geoOrigin), false)
        }

        val shouldResolveSettings = resolvePlayServicesAfterPermissionGrant
        resolvePlayServicesAfterPermissionGrant = false

        if (!granted) {
            notifyWebLocationState(
                gpsEnabled = isDeviceLocationEnabled(),
                hasPermission = false,
                reason = "PERMISSION_DENIED"
            )
            return@registerForActivityResult
        }

        if (shouldResolveSettings) {
            checkAndResolveLocationSettings()
        } else {
            notifyWebLocationState(
                gpsEnabled = isDeviceLocationEnabled(),
                hasPermission = true,
                reason = ""
            )
        }
    }

    /**
     * Handles Google Play Services ResolvableApiException IntentSenderRequest result
     * ("Turn on" vs "No, thanks" in the Android Location / Google Location Accuracy dialog).
     */
    private val locationResolutionLauncher = registerForActivityResult(
        ActivityResultContracts.StartIntentSenderForResult()
    ) { result ->
        if (result.resultCode == Activity.RESULT_OK) {
            // Re-check device location settings after customer tapped "Turn on"
            verifySettingsAndFetchHighAccuracyLocation()
        } else {
            // Customer tapped "No, thanks" or cancelled the system dialog
            notifyWebLocationState(
                gpsEnabled = false,
                hasPermission = hasLocationPermission(),
                reason = "RESOLUTION_CANCELLED"
            )
        }
    }

    /**
     * Handles fallback return from Settings.ACTION_LOCATION_SOURCE_SETTINGS when
     * Google Play Services resolution dialog is unavailable on the device.
     */
    private val locationSettingsLauncher = registerForActivityResult(
        ActivityResultContracts.StartActivityForResult()
    ) {
        if (awaitingLocationSettingsReturn) {
            awaitingLocationSettingsReturn = false
            handleReturnedFromLocationSettings()
        }
    }

    @SuppressLint("SetJavaScriptEnabled")
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        setContentView(R.layout.activity_main)

        webView = findViewById(R.id.webView)
        loadingSpinner = findViewById(R.id.loadingSpinner)
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)

        configureWebView()
        setupBackNavigation()

        if (savedInstanceState == null) {
            webView.loadUrl(BuildConfig.WEBSITE_URL)
        } else {
            webView.restoreState(savedInstanceState)
        }
    }

    override fun onResume() {
        super.onResume()
        if (awaitingLocationSettingsReturn) {
            awaitingLocationSettingsReturn = false
            handleReturnedFromLocationSettings()
        }
    }

    override fun onDestroy() {
        locationCancellationTokenSource?.cancel()
        super.onDestroy()
    }

    override fun onSaveInstanceState(outState: Bundle) {
        super.onSaveInstanceState(outState)
        webView.saveState(outState)
    }

    @SuppressLint("SetJavaScriptEnabled")
    private fun configureWebView() {
        webView.settings.apply {
            javaScriptEnabled = true
            domStorageEnabled = true
            databaseEnabled = true
            setGeolocationEnabled(true)
            loadsImagesAutomatically = true
            mixedContentMode = WebSettings.MIXED_CONTENT_NEVER_ALLOW
            useWideViewPort = true
            loadWithOverviewMode = true
            javaScriptCanOpenWindowsAutomatically = true
            setSupportMultipleWindows(false)
        }

        webView.addJavascriptInterface(AndroidLocationBridge(), "AndroidLocationBridge")

        webView.webViewClient = object : WebViewClient() {
            override fun onPageFinished(view: WebView?, url: String?) {
                super.onPageFinished(view, url)
                loadingSpinner.visibility = View.GONE
            }

            override fun shouldOverrideUrlLoading(
                view: WebView?,
                request: WebResourceRequest?
            ): Boolean {
                val uri = request?.url ?: return false
                return handleUriNavigation(uri)
            }
        }

        webView.webChromeClient = object : WebChromeClient() {
            override fun onGeolocationPermissionsShowPrompt(
                origin: String?,
                callback: GeolocationPermissions.Callback?
            ) {
                if (origin == null || callback == null || !isTrustedOrigin(origin)) {
                    callback?.invoke(origin, false, false)
                    return
                }

                if (hasLocationPermission()) {
                    callback.invoke(origin, true, false)
                } else {
                    pendingGeoOrigin = origin
                    pendingGeoCallback = callback
                    resolvePlayServicesAfterPermissionGrant = false
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                }
            }
        }
    }

    private fun setupBackNavigation() {
        onBackPressedDispatcher.addCallback(
            this,
            object : OnBackPressedCallback(true) {
                override fun handleOnBackPressed() {
                    if (webView.canGoBack()) {
                        webView.goBack()
                    } else {
                        isEnabled = false
                        onBackPressedDispatcher.onBackPressed()
                    }
                }
            }
        )
    }

    private fun handleUriNavigation(uri: Uri): Boolean {
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: ""

        val isExternalAppScheme =
            scheme == "whatsapp" ||
                scheme == "tel" ||
                scheme == "mailto" ||
                scheme == "upi" ||
                scheme == "intent"

        val isWhatsAppWebLink =
            (scheme == "https" || scheme == "http") &&
                (host == "wa.me" || host == "api.whatsapp.com" || host == "whatsapp.com")

        if (isExternalAppScheme || isWhatsAppWebLink) {
            try {
                val intent = if (scheme == "intent") {
                    Intent.parseUri(uri.toString(), Intent.URI_INTENT_SCHEME)
                } else {
                    Intent(Intent.ACTION_VIEW, uri)
                }
                startActivity(intent)
            } catch (_: ActivityNotFoundException) {
                // Target app not installed
            } catch (_: Exception) {
                // Ignore malformed external URI
            }
            return true
        }

        return false
    }

    private fun isTrustedOrigin(urlOrOrigin: String?): Boolean {
        if (urlOrOrigin.isNullOrBlank()) return false
        val uri = Uri.parse(urlOrOrigin)
        val scheme = uri.scheme?.lowercase() ?: return false
        val host = uri.host?.lowercase() ?: return false
        return scheme == "https" && trustedHosts.contains(host)
    }

    private fun hasLocationPermission(): Boolean {
        val fineGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        val coarseGranted = ContextCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
        return fineGranted || coarseGranted
    }

    private fun isDeviceLocationEnabled(): Boolean {
        val locationManager =
            getSystemService(Context.LOCATION_SERVICE) as? LocationManager ?: return false
        return LocationManagerCompat.isLocationEnabled(locationManager)
    }

    /**
     * Uses Google Play Services SettingsClient + LocationSettingsRequest to check
     * high-accuracy location settings and show the native Android Location / Google
     * Location Accuracy resolution dialog (Turn on / No, thanks) wherever supported.
     */
    private fun checkAndResolveLocationSettings() {
        val settingsClient = LocationServices.getSettingsClient(this)
        val settingsRequest = buildLocationSettingsRequest()

        settingsClient.checkLocationSettings(settingsRequest)
            .addOnSuccessListener {
                if (isDeviceLocationEnabled()) {
                    fetchHighAccuracyLocationAndNotify()
                } else {
                    notifyWebLocationState(
                        gpsEnabled = false,
                        hasPermission = hasLocationPermission(),
                        reason = "GPS_DISABLED"
                    )
                }
            }
            .addOnFailureListener { exception ->
                if (exception is ResolvableApiException) {
                    try {
                        val intentSenderRequest =
                            IntentSenderRequest.Builder(exception.resolution).build()
                        locationResolutionLauncher.launch(intentSenderRequest)
                    } catch (_: Exception) {
                        launchFallbackLocationSettings()
                    }
                } else {
                    val statusCode = (exception as? ApiException)?.statusCode
                    if (statusCode == LocationSettingsStatusCodes.SETTINGS_CHANGE_UNAVAILABLE) {
                        notifyWebLocationState(
                            gpsEnabled = isDeviceLocationEnabled(),
                            hasPermission = hasLocationPermission(),
                            reason = "SETTINGS_CHANGE_UNAVAILABLE"
                        )
                    } else if (!isDeviceLocationEnabled()) {
                        launchFallbackLocationSettings()
                    } else {
                        notifyWebLocationState(
                            gpsEnabled = false,
                            hasPermission = hasLocationPermission(),
                            reason = "GPS_DISABLED"
                        )
                    }
                }
            }
    }

    private fun verifySettingsAndFetchHighAccuracyLocation() {
        val settingsClient = LocationServices.getSettingsClient(this)
        settingsClient.checkLocationSettings(buildLocationSettingsRequest())
            .addOnSuccessListener {
                if (isDeviceLocationEnabled()) {
                    fetchHighAccuracyLocationAndNotify()
                } else {
                    notifyWebLocationState(
                        gpsEnabled = false,
                        hasPermission = hasLocationPermission(),
                        reason = "GPS_DISABLED"
                    )
                }
            }
            .addOnFailureListener {
                if (isDeviceLocationEnabled()) {
                    fetchHighAccuracyLocationAndNotify()
                } else {
                    notifyWebLocationState(
                        gpsEnabled = false,
                        hasPermission = hasLocationPermission(),
                        reason = "GPS_DISABLED"
                    )
                }
            }
    }

    @SuppressLint("MissingPermission")
    private fun fetchHighAccuracyLocationAndNotify() {
        if (!hasLocationPermission()) {
            notifyWebLocationState(
                gpsEnabled = isDeviceLocationEnabled(),
                hasPermission = false,
                reason = "PERMISSION_DENIED"
            )
            return
        }

        locationCancellationTokenSource?.cancel()
        val tokenSource = CancellationTokenSource()
        locationCancellationTokenSource = tokenSource

        fusedLocationClient.getCurrentLocation(Priority.PRIORITY_HIGH_ACCURACY, tokenSource.token)
            .addOnSuccessListener { location: Location? ->
                if (isValidRealCoordinate(location)) {
                    notifyWebNativeCoordinates(
                        latitude = location!!.latitude,
                        longitude = location.longitude,
                        accuracy = location.accuracy.toDouble()
                    )
                } else {
                    fetchBalancedOrLastLocationFallback()
                }
            }
            .addOnFailureListener {
                fetchBalancedOrLastLocationFallback()
            }
    }

    @SuppressLint("MissingPermission")
    private fun fetchBalancedOrLastLocationFallback() {
        if (!hasLocationPermission() || !isDeviceLocationEnabled()) {
            notifyWebLocationState(
                gpsEnabled = isDeviceLocationEnabled(),
                hasPermission = hasLocationPermission(),
                reason = if (isDeviceLocationEnabled()) "" else "GPS_DISABLED"
            )
            return
        }

        val fallbackToken = CancellationTokenSource()
        locationCancellationTokenSource = fallbackToken
        fusedLocationClient.getCurrentLocation(
            Priority.PRIORITY_BALANCED_POWER_ACCURACY,
            fallbackToken.token
        )
            .addOnSuccessListener { balancedLoc: Location? ->
                if (isValidRealCoordinate(balancedLoc)) {
                    notifyWebNativeCoordinates(
                        latitude = balancedLoc!!.latitude,
                        longitude = balancedLoc.longitude,
                        accuracy = balancedLoc.accuracy.toDouble()
                    )
                } else {
                    fusedLocationClient.lastLocation
                        .addOnSuccessListener { lastLoc: Location? ->
                            if (isValidRealCoordinate(lastLoc)) {
                                notifyWebNativeCoordinates(
                                    latitude = lastLoc!!.latitude,
                                    longitude = lastLoc.longitude,
                                    accuracy = lastLoc.accuracy.toDouble()
                                )
                            } else {
                                notifyWebLocationState(
                                    gpsEnabled = isDeviceLocationEnabled(),
                                    hasPermission = true,
                                    reason = ""
                                )
                            }
                        }
                        .addOnFailureListener {
                            notifyWebLocationState(
                                gpsEnabled = isDeviceLocationEnabled(),
                                hasPermission = true,
                                reason = ""
                            )
                        }
                }
            }
            .addOnFailureListener {
                fusedLocationClient.lastLocation
                    .addOnSuccessListener { lastLoc: Location? ->
                        if (isValidRealCoordinate(lastLoc)) {
                            notifyWebNativeCoordinates(
                                latitude = lastLoc!!.latitude,
                                longitude = lastLoc.longitude,
                                accuracy = lastLoc.accuracy.toDouble()
                            )
                        } else {
                            notifyWebLocationState(
                                gpsEnabled = isDeviceLocationEnabled(),
                                hasPermission = true,
                                reason = ""
                            )
                        }
                    }
                    .addOnFailureListener {
                        notifyWebLocationState(
                            gpsEnabled = isDeviceLocationEnabled(),
                            hasPermission = true,
                            reason = ""
                        )
                    }
            }
    }

    private fun isValidRealCoordinate(location: Location?): Boolean {
        if (location == null) return false
        val lat = location.latitude
        val lon = location.longitude
        if (!lat.isFinite() || !lon.isFinite()) return false
        if (kotlin.math.abs(lat) > 90.0 || kotlin.math.abs(lon) > 180.0) return false
        if (lat == 0.0 && lon == 0.0) return false
        return true
    }

    private fun launchFallbackLocationSettings() {
        awaitingLocationSettingsReturn = true
        val intent = Intent(Settings.ACTION_LOCATION_SOURCE_SETTINGS)
        locationSettingsLauncher.launch(intent)
    }

    private fun handleReturnedFromLocationSettings() {
        if (isDeviceLocationEnabled() && hasLocationPermission()) {
            fetchHighAccuracyLocationAndNotify()
        } else {
            notifyWebLocationState(
                gpsEnabled = isDeviceLocationEnabled(),
                hasPermission = hasLocationPermission(),
                reason = if (isDeviceLocationEnabled()) "" else "GPS_DISABLED"
            )
        }
    }

    private fun notifyWebNativeCoordinates(latitude: Double, longitude: Double, accuracy: Double) {
        val script =
            "window.__onAndroidNativeCoordinates && " +
                "window.__onAndroidNativeCoordinates($latitude, $longitude, $accuracy);"
        runOnUiThread {
            webView.evaluateJavascript(script, null)
        }
    }

    private fun notifyWebLocationState(
        gpsEnabled: Boolean,
        hasPermission: Boolean,
        reason: String
    ) {
        val safeReason = reason.replace("'", "")
        val script =
            "window.__onAndroidLocationSettingsReturned && " +
                "window.__onAndroidLocationSettingsReturned($gpsEnabled, $hasPermission, '$safeReason');"
        runOnUiThread {
            webView.evaluateJavascript(script, null)
        }
    }

    inner class AndroidLocationBridge {

        @JavascriptInterface
        fun isLocationEnabled(): Boolean {
            return isDeviceLocationEnabled()
        }

        @JavascriptInterface
        fun hasLocationPermission(): Boolean {
            return this@MainActivity.hasLocationPermission()
        }

        @JavascriptInterface
        fun requestLocationSettings() {
            openLocationSettings()
        }

        @JavascriptInterface
        fun openSystemLocationSettings() {
            runOnUiThread {
                if (!isTrustedOrigin(webView.url)) {
                    return@runOnUiThread
                }
                launchFallbackLocationSettings()
            }
        }

        @JavascriptInterface
        fun openLocationSettings() {
            runOnUiThread {
                if (!isTrustedOrigin(webView.url)) {
                    return@runOnUiThread
                }

                if (!this@MainActivity.hasLocationPermission()) {
                    resolvePlayServicesAfterPermissionGrant = true
                    locationPermissionLauncher.launch(
                        arrayOf(
                            Manifest.permission.ACCESS_FINE_LOCATION,
                            Manifest.permission.ACCESS_COARSE_LOCATION
                        )
                    )
                    return@runOnUiThread
                }

                checkAndResolveLocationSettings()
            }
        }
    }
}
